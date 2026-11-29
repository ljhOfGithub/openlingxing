/**
 * 采购模块：供应商 / 合同 / 供货价 / 采购单（审批·收货·1688 下单）/ 采购计划 / 请款付款 / 采购退换货 / 委外加工 / 采购报表.
 * Mounted at /api/purchase.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, conflict, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../lib/http.ts';
import type { AppContext, AppEnv } from '../../lib/http.ts';
import type { Db } from '../../db/db.ts';
import { exportData, readUpload, sheetToRecords, uploadedRecords } from '../../core/transfer.ts';
import { maybeJson } from '../../lib/json.ts';
import { nextNo } from '../../db/seed.ts';
import { latestForDoc, onApprovalFinal, submitApproval } from '../../lib/approvals.ts';
import { postMovement, postMovements,getStock } from '../inventory/stock.ts';
import { parseXlsx } from '../../lib/xlsx.ts';
import { registerDocType } from '../system/routes/approvals.ts';

// extra approvable document types (the generic approval library resolves them by table name)
registerDocType('stock_in_order', '其他入库单', 'stock_in_orders');
registerDocType('stock_out_order', '其他出库单', 'stock_out_orders');
registerDocType('purchase_return', '采购退换货单', 'purchase_returns');
registerDocType('processing_order', '委外加工单', 'processing_orders');

const routes = new Hono<AppEnv>();

// ── suppliers ────────────────────────────────────────────────────────────

const SUPPLIER_SELECT = `SELECT s.*,
  (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id = s.id) AS po_count,
  (SELECT COALESCE(SUM(total_amount), 0) FROM purchase_orders po WHERE po.supplier_id = s.id AND po.status NOT IN ('draft','cancelled')) AS total_amount,
  (SELECT COALESCE(SUM(paid_amount), 0) FROM purchase_orders po WHERE po.supplier_id = s.id) AS paid_amount,
  (SELECT COUNT(DISTINCT sku_id) FROM supplier_prices sp WHERE sp.supplier_id = s.id) AS sku_count
  FROM suppliers s`;

routes.get('/suppliers', requirePerm('supply:supplier:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), type: z.string().optional(), status: z.string().optional(), settlement_type: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(s.name LIKE ? OR s.code LIKE ? OR s.contact LIKE ? OR s.alibaba_shop LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.type) parts.push('s.type = ?'), params.push(q.type);
  if (q.status) parts.push('s.status = ?'), params.push(q.status);
  if (q.settlement_type) parts.push('s.settlement_type = ?'), params.push(q.settlement_type);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const allowed = new Set(['id', 'name', 'code', 'rating', 'status', 'type']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `s.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM suppliers s${where}`, ...params)!.n;
  const items = db.all(`${SUPPLIER_SELECT}${where} ORDER BY ${order.length ? order.join(', ') : 's.id'} LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  return paged(c, { items, total, page, pageSize }, { summary: { total: db.count('suppliers'), active: db.count('suppliers', { status: 'active' }), payable: db.get<{ v: number }>("SELECT COALESCE(SUM(total_amount - paid_amount), 0) AS v FROM purchase_orders WHERE status NOT IN ('draft','cancelled','pending_approval')")?.v ?? 0 } });
});

routes.get('/suppliers/options', (c) => ok(c, c.get('db').all("SELECT id, code, name, type, rating, settlement_type, payment_terms_days FROM suppliers WHERE status = 'active' ORDER BY name")));

routes.get('/suppliers/:id', requirePerm('supply:supplier:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.get(`${SUPPLIER_SELECT} WHERE s.id = ?`, id);
  if (!row) throw notFound('供应商不存在');
  const orders = db.all('SELECT po.*, w.name AS warehouse_name FROM purchase_orders po JOIN warehouses w ON w.id = po.warehouse_id WHERE po.supplier_id = ? ORDER BY po.id DESC LIMIT 20', id);
  const prices = db.all('SELECT sp.*, k.sku, k.name AS sku_name FROM supplier_prices sp JOIN skus k ON k.id = sp.sku_id WHERE sp.supplier_id = ? ORDER BY sp.date DESC, sp.id DESC LIMIT 100', id);
  const contracts = db.all('SELECT * FROM supplier_contracts WHERE supplier_id = ? ORDER BY id DESC', id);
  const payments = db.all('SELECT p.*, pr.pr_no FROM payments p JOIN payment_requests pr ON pr.id = p.request_id WHERE p.supplier_id = ? ORDER BY p.paid_at DESC LIMIT 20', id);
  const onTime = db.get<{ on_time: number; total: number }>("SELECT SUM(CASE WHEN received_at IS NOT NULL AND substr(received_at,1,10) <= expected_date THEN 1 ELSE 0 END) AS on_time, SUM(CASE WHEN received_at IS NOT NULL THEN 1 ELSE 0 END) AS total FROM purchase_orders WHERE supplier_id = ?", id);
  const quality = db.get<{ q: number; t: number }>('SELECT SUM(i.qualified_qty) AS q, SUM(i.received_qty) AS t FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.po_id WHERE po.supplier_id = ?', id);
  return ok(c, { ...row, orders, prices, contracts, payments, on_time_rate: onTime?.total ? Math.round((onTime.on_time / onTime.total) * 1000) / 10 : null, quality_rate: quality?.t ? Math.round((quality.q / quality.t) * 1000) / 10 : null });
});

const supplierBody = z.object({
  code: z.string().min(1).max(20),
  name: z.string().min(1),
  type: z.enum(['factory', 'trader', '1688', 'individual']).default('factory'),
  contact: z.string().optional(),
  phone: z.string().optional(),
  wechat: z.string().optional(),
  email: z.string().optional(),
  address: z.string().optional(),
  currency: z.string().default('CNY'),
  settlement_type: z.enum(['cash', 'monthly']).default('monthly'),
  payment_terms_days: z.number().int().min(0).default(30),
  rating: z.number().min(0).max(5).default(4),
  status: z.enum(['active', 'inactive', 'blacklisted']).optional(),
  portal_enabled: z.boolean().optional(),
  alibaba_shop: z.string().optional(),
  notes: z.string().optional(),
});

routes.post('/suppliers', requirePerm('supply:supplier:write'), async (c) => ok(c, c.get('db').insert('suppliers', { ...(await parseBody(c, supplierBody)), status: 'active', portal_enabled: false }), 201));
routes.put('/suppliers/:id', requirePerm('supply:supplier:write'), async (c) => ok(c, c.get('db').update('suppliers', idParam(c), await parseBody(c, supplierBody.partial()))));
routes.delete('/suppliers/:id', requirePerm('supply:supplier:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (db.count('purchase_orders', { supplier_id: id })) throw conflict('该供应商已有采购单，请改为停用');
  db.run('DELETE FROM supplier_contracts WHERE supplier_id = ?', id);
  db.run('UPDATE skus SET supplier_id = NULL WHERE supplier_id = ?', id);
  db.delete('suppliers', id);
  return ok(c, null);
});

// contracts
routes.get('/contracts', requirePerm('supply:contract:read'), (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ supplier_id: z.coerce.number().optional(), keyword: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.supplier_id) parts.push('c.supplier_id = ?'), params.push(q.supplier_id);
  if (q.keyword) parts.push('c.name LIKE ?'), params.push(`%${q.keyword}%`);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const items = db.all(`SELECT c.*, s.name AS supplier_name FROM supplier_contracts c JOIN suppliers s ON s.id = c.supplier_id${where} ORDER BY c.id DESC`, ...params);
  return ok(c, items);
});
routes.post('/contracts', requirePerm('supply:contract:write'), async (c) => ok(c, c.get('db').insert('supplier_contracts', await parseBody(c, z.object({ supplier_id: z.number(), name: z.string().min(1), body: z.string().min(1), effective_from: z.string().optional(), effective_to: z.string().optional(), status: z.string().optional(), notes: z.string().optional() }))), 201));
routes.put('/contracts/:id', requirePerm('supply:contract:write'), async (c) => ok(c, c.get('db').update('supplier_contracts', idParam(c), await parseBody(c, z.object({ name: z.string().optional(), body: z.string().optional(), effective_from: z.string().optional(), effective_to: z.string().optional(), status: z.string().optional(), notes: z.string().optional() })))));
routes.delete('/contracts/:id', requirePerm('supply:contract:write'), (c) => ok(c, c.get('db').delete('supplier_contracts', idParam(c)), 200));

// supplier prices
routes.get('/prices', requirePerm('supply:supplier:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-date'] });
  const q = parseQuery(c, z.object({ supplier_id: z.coerce.number().optional(), sku_id: z.coerce.number().optional(), keyword: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.supplier_id) parts.push('sp.supplier_id = ?'), params.push(q.supplier_id);
  if (q.sku_id) parts.push('sp.sku_id = ?'), params.push(q.sku_id);
  if (q.keyword) parts.push('(k.sku LIKE ? OR k.name LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM supplier_prices sp JOIN skus k ON k.id = sp.sku_id${where}`, ...params)!.n;
  const items = db.all(`SELECT sp.*, k.sku, k.name AS sku_name, k.unit_cost AS sku_cost, s.name AS supplier_name FROM supplier_prices sp JOIN skus k ON k.id = sp.sku_id JOIN suppliers s ON s.id = sp.supplier_id${where} ORDER BY sp.${sort[0]?.replace(/^-/, '') ?? 'date'} ${sort[0]?.startsWith('-') ? 'DESC' : 'ASC'}, sp.id DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  return paged(c, { items, total, page, pageSize });
});
routes.post('/prices', requirePerm('supply:supplier:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ supplier_id: z.number(), sku_id: z.number(), price: z.number().positive(), moq: z.number().int().min(1).default(1), date: z.string().default(new Date().toISOString().slice(0, 10)), source: z.string().default('manual'), external_url: z.string().optional(), update_sku_cost: z.boolean().default(true) }));
  const row = db.insert('supplier_prices', body);
  if (body.update_sku_cost) db.run('UPDATE skus SET unit_cost = ?, supplier_id = ? WHERE id = ?', body.price, body.supplier_id, body.sku_id);
  return ok(c, row, 201);
});

// ── purchase orders ──────────────────────────────────────────────────────

const PO_SELECT = `SELECT po.*, s.name AS supplier_name, s.code AS supplier_code, s.settlement_type, w.name AS warehouse_name, w.code AS warehouse_code, u.name AS buyer_name,
  (SELECT COUNT(*) FROM purchase_order_items i WHERE i.po_id = po.id) AS item_lines,
  (SELECT COALESCE(SUM(received_qty), 0) FROM purchase_order_items i WHERE i.po_id = po.id) AS received_qty_total,
  (SELECT GROUP_CONCAT(k.sku, ', ') FROM (SELECT kk.sku FROM purchase_order_items ii JOIN skus kk ON kk.id = ii.sku_id WHERE ii.po_id = po.id ORDER BY ii.id LIMIT 4) k) AS skus_summary
  FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id JOIN warehouses w ON w.id = po.warehouse_id LEFT JOIN users u ON u.id = po.buyer_id`;

interface PoItem {
  id: number;
  po_id: number;
  sku_id: number;
  qty: number;
  price: number;
  received_qty: number;
  qualified_qty: number;
  defective_qty: number;
  remark: string | null;
  sku?: string;
  sku_name?: string;
  available?: number;
}

const poItems = (db: Db, poId: number): PoItem[] =>
  db.all<PoItem>('SELECT i.*, k.sku, k.name AS sku_name FROM purchase_order_items i JOIN skus k ON k.id = i.sku_id WHERE i.po_id = ? ORDER BY i.id', poId).map((it) => {
    const wh = db.get<{ warehouse_id: number }>('SELECT warehouse_id FROM purchase_orders WHERE id = ?', poId);
    return { ...it, available: wh ? db.get<{ available: number }>('SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = ?', it.sku_id, wh.warehouse_id)?.available ?? 0 : 0 };
  });

export const PO_STATUS: Record<string, string> = { draft: '草稿', pending_approval: '审批中', approved: '已审批', partially_received: '部分收货', received: '已收货', closed: '已关闭', cancelled: '已取消', rejected: '已驳回' };

const poQuery = z.object({ keyword: z.string().optional(), status: z.string().optional(), supplier_id: z.coerce.number().optional(), warehouse_id: z.coerce.number().optional(), source: z.string().optional(), buyer_id: z.coerce.number().optional(), from: z.string().optional(), to: z.string().optional(), overdue: z.string().optional(), sku_id: z.coerce.number().optional() });

function poWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, poQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(po.po_no LIKE ? OR s.name LIKE ? OR po.external_no LIKE ? OR EXISTS (SELECT 1 FROM purchase_order_items i JOIN skus k ON k.id = i.sku_id WHERE i.po_id = po.id AND (k.sku LIKE ? OR k.name LIKE ?)))'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.status === 'in_progress') parts.push("po.status IN ('approved','partially_received')");
  else if (q.status) parts.push('po.status = ?'), params.push(q.status);
  if (q.supplier_id) parts.push('po.supplier_id = ?'), params.push(q.supplier_id);
  if (q.warehouse_id) parts.push('po.warehouse_id = ?'), params.push(q.warehouse_id);
  if (q.source) parts.push('po.source = ?'), params.push(q.source);
  if (q.buyer_id) parts.push('po.buyer_id = ?'), params.push(q.buyer_id);
  if (q.sku_id) parts.push('EXISTS (SELECT 1 FROM purchase_order_items i WHERE i.po_id = po.id AND i.sku_id = ?)'), params.push(q.sku_id);
  if (q.from) parts.push('po.created_at >= ?'), params.push(`${q.from}T00:00:00`);
  if (q.to) parts.push('po.created_at <= ?'), params.push(`${q.to}T23:59:59`);
  if (q.overdue === '1') parts.push("po.status IN ('approved','partially_received') AND po.expected_date < date('now')");
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

routes.get('/orders', requirePerm('supply:purchase_order:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const where = poWhere(c);
  const allowed = new Set(['id', 'po_no', 'status', 'total_amount', 'expected_date', 'created_at']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `po.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  if (c.req.query('export')) {
    const rows = db.all(`${PO_SELECT}${where.sql} ORDER BY po.id DESC`, ...where.params).flatMap((po) => poItems(db, po.id).map((it) => ({ po_no: po.po_no, status: po.status, supplier_name: po.supplier_name, warehouse_name: po.warehouse_name, created_at: po.created_at, expected_date: po.expected_date, sku: it.sku, sku_name: it.sku_name, qty: it.qty, price: it.price, received_qty: it.received_qty, qualified_qty: it.qualified_qty, defective_qty: it.defective_qty, amount: it.qty * it.price, paid_amount: po.paid_amount, total_amount: po.total_amount, source: po.source, buyer_name: po.buyer_name })));
    return exportData(c, { filename: 'purchase-orders', columns: ['po_no', 'status', 'supplier_name', 'warehouse_name', 'created_at', 'expected_date', 'sku', 'sku_name', 'qty', 'price', 'received_qty', 'qualified_qty', 'defective_qty', 'amount', 'total_amount', 'paid_amount', 'source', 'buyer_name'], labels: ['采购单号', '状态', '供应商', '收货仓', '创建时间', '预计到货', 'SKU', '名称', '采购数量', '单价', '已收货', '合格', '不合格', '行金额', '单据总额', '已付款', '来源', '采购员'], rows });
  }
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id JOIN warehouses w ON w.id = po.warehouse_id${where.sql}`, ...where.params)!.n;
  const items = db.all(`${PO_SELECT}${where.sql} ORDER BY ${order.length ? order.join(', ') : 'po.id DESC'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize);
  const counts = db.all<{ status: string; n: number; amount: number }>("SELECT status, COUNT(*) AS n, SUM(total_amount) AS amount FROM purchase_orders WHERE status <> 'cancelled' GROUP BY status");
  const overdue = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM purchase_orders WHERE status IN ('approved','partially_received') AND expected_date < date('now')")!.n;
  const payable = db.get<{ v: number }>("SELECT COALESCE(SUM(total_amount - paid_amount), 0) AS v FROM purchase_orders WHERE status NOT IN ('draft','cancelled','pending_approval','rejected')")!.v;
  return paged(c, { items, total, page, pageSize }, { summary: { by_status: Object.fromEntries(counts.map((r) => [r.status, r.n])), amount_by_status: Object.fromEntries(counts.map((r) => [r.status, r.amount])), overdue, payable } });
});

routes.get('/orders/:id', requirePerm('supply:purchase_order:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.get<Record<string, unknown>>(`${PO_SELECT} WHERE po.id = ?`, id);
  if (!row) throw notFound('采购单不存在');
  const items = poItems(db, id);
  const receipts = db.all('SELECT m.*, u.name AS operator_name FROM stock_movements m LEFT JOIN users u ON u.id = m.created_by WHERE m.ref_type = ? AND m.ref_id = ? ORDER BY m.occurred_at', 'purchase_orders', String(id));
  const payments = db.all('SELECT p.*, pr.pr_no FROM payments p JOIN payment_requests pr ON pr.id = p.request_id WHERE p.po_id = ? ORDER BY p.paid_at DESC', id);
  const requests = db.all('SELECT * FROM payment_requests WHERE po_id = ? ORDER BY id DESC', id);
  const history = db.all('SELECT e.*, u.name AS user_name FROM po_events e LEFT JOIN users u ON u.id = e.created_by WHERE e.po_id = ? ORDER BY e.id', id);
  return ok(c, { ...row, items, receipts, payments, requests, approval: latestForDoc(db, 'purchase_orders', id), history });
});

const itemInput = z.object({ sku_id: z.number(), qty: z.number().positive(), price: z.number().min(0), tax_rate: z.number().min(0).max(1).default(0), remark: z.string().optional(), plan_id: z.number().optional() });
const poBody = z.object({ supplier_id: z.number(), warehouse_id: z.number(), expected_date: z.string().optional(), buyer_id: z.number().nullable().optional(), source: z.string().optional(), remarks: z.string().optional(), items: z.array(itemInput).min(1) });

function recalc(db: Db, poId: number): void {
  const agg = db.get<{ qty: number; amount: number; received: number }>('SELECT SUM(qty) AS qty, SUM(qty * price * (1 + tax_rate)) AS amount, SUM(received_qty) AS received FROM purchase_order_items WHERE po_id = ?', poId)!;
  db.update('purchase_orders', poId, { total_qty: agg.qty ?? 0, total_amount: Math.round((agg.amount ?? 0) * 100) / 100 });
  if ((agg.received ?? 0) >= (agg.qty ?? 0) && agg.qty > 0) db.run("UPDATE purchase_orders SET status = 'received', received_at = COALESCE(received_at, ?) WHERE id = ? AND status IN ('approved','partially_received')", new Date().toISOString(), poId);
  else if ((agg.received ?? 0) > 0) db.run("UPDATE purchase_orders SET status = 'partially_received' WHERE id = ? AND status IN ('approved')", poId);
}

function logEvent(db: Db, poId: number, action: string, detail: string, userId: number): void {
  db.insert('po_events', { po_id: poId, action, detail, created_by: userId });
}

routes.post('/orders', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, poBody);
  if (!db.findById('suppliers', body.supplier_id)) throw badRequest('供应商不存在');
  if (!db.findById('warehouses', body.warehouse_id)) throw badRequest('仓库不存在');
  for (const it of body.items) if (!db.findById('skus', it.sku_id)) throw badRequest(`SKU#${it.sku_id} 不存在`);
  const po = db.insert<{ id: number }>('purchase_orders', { po_no: nextNo(db, 'purchase_order', 'PO'), supplier_id: body.supplier_id, warehouse_id: body.warehouse_id, status: 'draft', expected_date: body.expected_date ?? null, buyer_id: body.buyer_id ?? user.id, source: body.source ?? 'manual', remarks: body.remarks ?? null, created_by: user.id } as Record<string, unknown>);
  db.insertMany('purchase_order_items', body.items.map((it) => ({ po_id: po.id, ...it })));
  recalc(db, po.id);
  logEvent(db, po.id, 'create', '创建采购单', user.id);
  return ok(c, db.get(`${PO_SELECT} WHERE po.id = ?`, po.id), 201);
});

routes.put('/orders/:id', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const po = db.findById<{ id: number; status: string }>('purchase_orders', id);
  if (!po) throw notFound('采购单不存在');
  if (!['draft', 'rejected'].includes(po.status)) throw badRequest('只有草稿 / 已驳回的采购单可以修改');
  const body = await parseBody(c, poBody.partial());
  if (body.items) {
    if (body.items.some((it) => !db.findById('skus', it.sku_id))) throw badRequest('SKU 不存在');
    db.run('DELETE FROM purchase_order_items WHERE po_id = ?', id);
    db.insertMany('purchase_order_items', body.items.map((it) => ({ po_id: id, ...it })));
  }
  db.update('purchase_orders', id, { ...Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'items')), status: 'draft' });
  recalc(db, id);
  return ok(c, db.get(`${PO_SELECT} WHERE po.id = ?`, id));
});

routes.delete('/orders/:id', requirePerm('supply:purchase_order:delete'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const po = db.findById<{ id: number; status: string }>('purchase_orders', id);
  if (!po) throw notFound('采购单不存在');
  if (!['draft', 'cancelled', 'rejected'].includes(po.status)) throw badRequest('只有草稿 / 已取消 / 已驳回的采购单可以删除');
  db.run('DELETE FROM purchase_order_items WHERE po_id = ?', id);
  db.delete('purchase_orders', id);
  return ok(c, null);
});

/** 提交审批（审批流 purchase_order：采购主管 → 财务）；没有审批流时直接通过 */
routes.post('/orders/:id/submit', requirePerm('supply:purchase_order:write'), (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const po = db.get<{ po_no: string; status: string; total_amount: number; supplier_name: string }>(`${PO_SELECT} WHERE po.id = ?`, id);
  if (!po) throw notFound('采购单不存在');
  if (!['draft', 'rejected'].includes(po.status)) throw badRequest('只有草稿 / 已驳回的采购单可以提交');
  const items = poItems(db, id);
  const instanceId = submitApproval(db, user, { docType: 'purchase_order', docTable: 'purchase_orders', docId: id, docNo: po.po_no, title: `采购单 ${po.po_no} · ${po.supplier_name} · ¥${po.total_amount.toLocaleString('zh-CN')}`, summary: { supplier: po.supplier_name, amount: po.total_amount, items: items.map((it) => ({ sku: it.sku, qty: it.qty, price: it.price })) }, deptId: user.dept_id });
  if (instanceId) {
    db.update('purchase_orders', id, { status: 'pending_approval', approval_id: instanceId });
    logEvent(db, id, 'submit', `提交审批 #${instanceId}`, user.id);
    return ok(c, { status: 'pending_approval', approval_id: instanceId });
  }
  db.update('purchase_orders', id, { status: 'approved', approved_at: new Date().toISOString() });
  logEvent(db, id, 'approve', '无审批流，自动通过', user.id);
  return ok(c, { status: 'approved' });
});

onApprovalFinal('purchase_order', ({ db, instance, approved }) => {
  if (!instance.doc_id) return;
  if (approved) {
    db.update('purchase_orders', instance.doc_id, { status: 'approved', approved_at: new Date().toISOString() });
    logEvent(db, instance.doc_id, 'approve', `审批通过 #${instance.id}`, instance.initiator_id ?? 0);
  } else {
    db.update('purchase_orders', instance.doc_id, { status: 'rejected' });
    logEvent(db, instance.doc_id, 'reject', `审批驳回 #${instance.id}`, instance.initiator_id ?? 0);
  }
});

routes.post('/orders/:id/cancel', requirePerm('supply:purchase_order:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const po = db.findById<{ id: number; status: string; approval_id: number | null }>('purchase_orders', id);
  if (!po) throw notFound('采购单不存在');
  if (!['draft', 'pending_approval', 'approved', 'rejected'].includes(po.status)) throw badRequest(`状态为 ${po.status} 的采购单不能取消（已收货请使用关闭）`);
  if (po.approval_id) db.run("UPDATE approval_instances SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'pending'", new Date().toISOString(), po.approval_id);
  db.update('purchase_orders', id, { status: 'cancelled' });
  logEvent(db, id, 'cancel', '取消采购单', c.get('user').id);
  return ok(c, { status: 'cancelled' });
});

routes.post('/orders/:id/close', requirePerm('supply:purchase_order:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const po = db.findById<{ id: number; status: string }>('purchase_orders', id);
  if (!po) throw notFound('采购单不存在');
  if (!['approved', 'partially_received', 'received'].includes(po.status)) throw badRequest('只有审批后的采购单可以关闭');
  db.update('purchase_orders', id, { status: 'closed', closed_at: new Date().toISOString() });
  logEvent(db, id, 'close', '关闭采购单（未到货部分不再收货）', c.get('user').id);
  return ok(c, { status: 'closed' });
});

/** 收货：逐条入库（quality 决定入 available / locked / damaged 桶），同步采购单收货量与状态 */
routes.post('/orders/:id/receive', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const po = db.findById<{ id: number; status: string; warehouse_id: number; po_no: string }>('purchase_orders', id);
  if (!po) throw notFound('采购单不存在');
  if (!['approved', 'partially_received'].includes(po.status)) throw badRequest('只有已审批（或部分收货）的采购单可以收货');
  const body = await parseBody(c, z.object({ items: z.array(z.object({ item_id: z.number(), qty: z.number().positive(), unit_cost: z.number().min(0).optional(), lot_no: z.string().optional(), quality: z.enum(['passed', 'pending', 'failed']).default('passed') })).min(1), remark: z.string().optional() }));
  const at = new Date().toISOString();
  const result = db.tx(() => {
    const movements: Array<Parameters<typeof postMovement>[1]> = [];
    for (const r of body.items) {
      const item = db.findById<PoItem>('purchase_order_items', r.item_id);
      if (!item || item.po_id !== id) throw badRequest(`明细 #${r.item_id} 不属于该采购单`);
      const remaining = item.qty - item.received_qty;
      if (r.qty > remaining) throw badRequest(`${item.sku ?? item.sku_id} 收货 ${r.qty} 超过未收数量 ${remaining}`);
      movements.push({ sku_id: item.sku_id, warehouse_id: po.warehouse_id, qty: r.qty, type: 'purchase_in', ref_type: 'purchase_orders', ref_id: id, unit_cost: r.unit_cost ?? item.price, lot_no: r.lot_no ?? `${po.po_no}-${item.id}`, bucket: r.quality === 'pending' ? 'locked' : r.quality === 'failed' ? 'damaged' : 'available', occurred_at: at, created_by: user.id, remark: `采购收货 ${po.po_no}${body.remark ? `：${body.remark}` : ''}` });
      db.run('UPDATE purchase_order_items SET received_qty = received_qty + ?, qualified_qty = qualified_qty + ?, defective_qty = defective_qty + ? WHERE id = ?', r.qty, r.quality === 'passed' ? r.qty : 0, r.quality === 'failed' ? r.qty : 0, item.id);
    }
    postMovements(db, movements);
    if(db.has('quality_checks')) for(const r of body.items) if(r.quality==='pending'){
      const item=db.findById<PoItem>('purchase_order_items',r.item_id)!;
      db.insert('quality_checks',{qc_no:nextNo(db,'quality_check','QC'),warehouse_id:po.warehouse_id,sku_id:item.sku_id,qty:r.qty,status:'pending',source_type:'purchase_order_item',source_id:item.id,notes:`采购收货 ${po.po_no} 待检`});
    }
    recalc(db, id);
    return movements.length;
  });
  logEvent(db, id, 'receive', `收货 ${body.items.reduce((a, r) => a + r.qty, 0)} 件（${result} 行）`, user.id);
  return ok(c, db.get(`${PO_SELECT} WHERE po.id = ?`, id));
});

/** 1688 在线下单（演示连接器）：生成外部单号与包裹状态 */
routes.post('/orders/:id/alibaba', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const po = db.findById<{ id: number; status: string; source: string }>('purchase_orders', id);
  if (!po) throw notFound('采购单不存在');
  if (!['draft', 'approved'].includes(po.status)) throw badRequest('草稿或已审批的采购单可以下 1688 单');
  const externalNo = `1688${String(Date.now()).slice(-12)}`;
  db.update('purchase_orders', id, { source: '1688', external_no: externalNo, external_status: 'placed', ...(po.status === 'draft' ? { status: 'approved', approved_at: new Date().toISOString() } : {}) });
  logEvent(db, id, 'alibaba', `1688 下单成功，外部单号 ${externalNo}`, user.id);
  return ok(c, { external_no: externalNo, external_status: 'placed', message: '已通过 1688 演示连接器下单，包裹状态将自动同步' });
});

/** 1688 包裹状态同步（演示） */
routes.post('/orders/:id/alibaba/sync', requirePerm('supply:purchase_order:write'), (c) => {
  const db = c.get('db');
  const po = db.findById<{ id: number; external_no: string | null; external_status: string | null; status: string }>('purchase_orders', idParam(c));
  if (!po?.external_no) throw badRequest('该采购单不是 1688 订单');
  const flow = ['placed', 'paid', 'shipped', 'delivered'];
  const next = flow[Math.min(flow.indexOf(po.external_status ?? 'placed') + 1, flow.length - 1)]!;
  db.update('purchase_orders', po.id, { external_status: next });
  return ok(c, { external_status: next });
});

routes.post('/orders/import', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const upload = await readUpload(c);
  const records = /\.(xlsx|xls)$/i.test(upload.filename) || upload.mime.includes('sheet') ? sheetToRecords(parseXlsx(upload.bytes)) : uploadedRecords(upload);
  const errors: string[] = [];
  let success = 0;
  db.tx(() => {
    records.forEach((r, i) => {
      const line = i + 2;
      const pick = (...keys: string[]) => keys.map((k) => r[k]).find((v) => v !== undefined && v !== '') ?? '';
      const supplierName = pick('供应商', 'supplier', 'supplier_name');
      const skuCode = pick('SKU', 'sku');
      const supplier = supplierName ? db.get<{ id: number }>('SELECT id FROM suppliers WHERE name = ?', supplierName) : undefined;
      const sku = skuCode ? db.get<{ id: number }>('SELECT id FROM skus WHERE sku = ?', skuCode) : undefined;
      const whCode = pick('仓库编码', 'warehouse_code') || 'SZ-QH';
      const wh = db.get<{ id: number }>('SELECT id FROM warehouses WHERE code = ?', whCode);
      if (!supplier || !sku || !wh) return errors.push(`第 ${line} 行：供应商 / SKU / 仓库不存在`);
      const qty = Number(pick('数量', 'qty') || 0);
      const price = Number(pick('单价', 'price') || 0);
      if (qty <= 0) return errors.push(`第 ${line} 行：数量必须大于 0`);
      const po = db.insert<{ id: number }>('purchase_orders', { po_no: nextNo(db, 'purchase_order', 'PO'), supplier_id: supplier.id, warehouse_id: wh.id, status: 'draft', source: 'import', expected_date: pick('预计到货', 'expected_date') || null, buyer_id: c.get('user').id, created_by: c.get('user').id, remarks: pick('备注', 'remarks') || null });
      db.insert('purchase_order_items', { po_id: po.id, sku_id: sku.id, qty, price });
      recalc(db, po.id);
      success++;
    });
  });
  db.insert('import_jobs', { type: 'purchase_orders', filename: upload.filename, status: 'done', total: records.length, success, failed: errors.length, errors, created_by: c.get('user').id, finished_at: new Date().toISOString() });
  return ok(c, { total: records.length, success, failed: errors.length, errors: errors.slice(0, 50) });
});

// ── payment requests ────────────────────────────────────────────────────

const PR_SELECT = `SELECT pr.*, s.name AS supplier_name, po.po_no, u.name AS creator_name FROM payment_requests pr JOIN suppliers s ON s.id = pr.supplier_id LEFT JOIN purchase_orders po ON po.id = pr.po_id LEFT JOIN users u ON u.id = pr.created_by`;

export const PR_STATUS: Record<string, string> = { draft: '草稿', pending_approval: '审批中', approved: '待付款', paid: '已付款', rejected: '已驳回', cancelled: '已取消' };

routes.get('/payment-requests', requirePerm('supply:payment_request:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), supplier_id: z.coerce.number().optional(), po_id: z.coerce.number().optional(), type: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(pr.pr_no LIKE ? OR s.name LIKE ? OR po.po_no LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.status) parts.push('pr.status = ?'), params.push(q.status);
  if (q.supplier_id) parts.push('pr.supplier_id = ?'), params.push(q.supplier_id);
  if (q.po_id) parts.push('pr.po_id = ?'), params.push(q.po_id);
  if (q.type) parts.push('pr.type = ?'), params.push(q.type);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM payment_requests pr JOIN suppliers s ON s.id = pr.supplier_id LEFT JOIN purchase_orders po ON po.id = pr.po_id${where}`, ...params)!.n;
  const items = db.all(`${PR_SELECT}${where} ORDER BY pr.${sort[0]?.replace(/^-/, '') ?? 'id'} ${sort[0]?.startsWith('-') ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  const counts = db.all<{ status: string; n: number; amount: number }>('SELECT status, COUNT(*) AS n, SUM(amount) AS amount FROM payment_requests GROUP BY status');
  return paged(c, { items, total, page, pageSize }, { summary: Object.fromEntries(counts.map((r) => [r.status, { count: r.n, amount: r.amount }])) });
});

routes.get('/payments', requirePerm('supply:payment_request:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-paid_at'] });
  const q = parseQuery(c, z.object({ supplier_id: z.coerce.number().optional(), from: z.string().optional(), to: z.string().optional(), method: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.supplier_id) parts.push('p.supplier_id = ?'), params.push(q.supplier_id);
  if (q.method) parts.push('p.method = ?'), params.push(q.method);
  if (q.from) parts.push('p.paid_at >= ?'), params.push(`${q.from}T00:00:00`);
  if (q.to) parts.push('p.paid_at <= ?'), params.push(`${q.to}T23:59:59`);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM payments p${where}`, ...params)!.n;
  const items = db.all(`SELECT p.*, s.name AS supplier_name, pr.pr_no, po.po_no, u.name AS creator_name FROM payments p JOIN suppliers s ON s.id = p.supplier_id JOIN payment_requests pr ON pr.id = p.request_id LEFT JOIN purchase_orders po ON po.id = p.po_id LEFT JOIN users u ON u.id = p.created_by${where} ORDER BY p.paid_at DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  const sum = db.get<{ v: number }>(`SELECT COALESCE(SUM(amount), 0) AS v FROM payments p${where}`, ...params)!.v;
  return paged(c, { items, total, page, pageSize }, { summary: { total_amount: sum } });
});

routes.post('/payment-requests', requirePerm('supply:payment_request:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ po_id: z.number().nullable().optional(), supplier_id: z.number(), amount: z.number().positive(), type: z.enum(['deposit', 'balance', 'full']).default('full'), due_date: z.string().optional(), remarks: z.string().optional() }));
  if (!db.findById('suppliers', body.supplier_id)) throw badRequest('供应商不存在');
  if (body.po_id) {
    const po = db.findById<{ supplier_id: number; total_amount: number; paid_amount: number }>('purchase_orders', body.po_id);
    if (!po) throw badRequest('采购单不存在');
    if (po.supplier_id !== body.supplier_id) throw badRequest('采购单与请款供应商不一致');
    if (body.amount > po.total_amount - po.paid_amount + 0.005) throw badRequest(`请款金额超过未付金额 ${Math.round((po.total_amount - po.paid_amount) * 100) / 100}`);
  }
  const row = db.insert<{ id: number }>('payment_requests', { pr_no: nextNo(db, 'payment_request', 'QK'), ...body, po_id: body.po_id ?? null, status: 'draft', due_date: body.due_date ?? null, remarks: body.remarks ?? null, created_by: c.get('user').id });
  return ok(c, db.get(`${PR_SELECT} WHERE pr.id = ?`, row.id), 201);
});

routes.put('/payment-requests/:id', requirePerm('supply:payment_request:write'), async (c) => {
  const db = c.get('db');
  const pr = db.findById<{ id: number; status: string }>('payment_requests', idParam(c));
  if (!pr) throw notFound('请款单不存在');
  if (pr.status !== 'draft') throw badRequest('只有草稿可以修改');
  return ok(c, db.update('payment_requests', idParam(c), await parseBody(c, z.object({ amount: z.number().positive().optional(), type: z.string().optional(), due_date: z.string().optional(), remarks: z.string().optional() }))));
});

routes.delete('/payment-requests/:id', requirePerm('supply:payment_request:write'), (c) => {
  const db = c.get('db');
  const pr = db.findById<{ id: number; status: string }>('payment_requests', idParam(c));
  if (!pr) throw notFound('请款单不存在');
  if (pr.status !== 'draft') throw badRequest('只有草稿可以删除');
  db.delete('payment_requests', pr.id);
  return ok(c, null);
});

routes.post('/payment-requests/:id/submit', requirePerm('supply:payment_request:write'), (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const pr = db.get<{ id: number; pr_no: string; status: string; amount: number; supplier_name: string }>(`${PR_SELECT} WHERE pr.id = ?`, idParam(c));
  if (!pr) throw notFound('请款单不存在');
  if (pr.status !== 'draft') throw badRequest('只有草稿可以提交');
  const instanceId = submitApproval(db, user, { docType: 'payment_request', docTable: 'payment_requests', docId: pr.id, docNo: pr.pr_no, title: `请款单 ${pr.pr_no} · ${pr.supplier_name} · ¥${pr.amount.toLocaleString('zh-CN')}`, summary: { supplier: pr.supplier_name, amount: pr.amount }, deptId: user.dept_id });
  if (instanceId) {
    db.update('payment_requests', pr.id, { status: 'pending_approval', approval_id: instanceId });
    return ok(c, { status: 'pending_approval' });
  }
  db.update('payment_requests', pr.id, { status: 'approved' });
  return ok(c, { status: 'approved' });
});

onApprovalFinal('payment_request', ({ db, instance, approved }) => {
  if (!instance.doc_id) return;
  db.update('payment_requests', instance.doc_id, { status: approved ? 'approved' : 'rejected' });
});

/** 付款：写付款单、累计采购单已付金额、请款单置为已付款 */
routes.post('/payment-requests/:id/pay', requirePerm('supply:payment_request:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const pr = db.findById<{ id: number; status: string; po_id: number | null; supplier_id: number; amount: number }>('payment_requests', idParam(c));
  if (!pr) throw notFound('请款单不存在');
  if (pr.status !== 'approved') throw badRequest('只有审批通过的请款单可以付款');
  const body = await parseBody(c, z.object({ amount: z.number().positive().optional(), method: z.enum(['bank', 'alipay', 'wechat', '1688', 'other']).default('bank'), paid_at: z.string().optional(), voucher_no: z.string().optional(), remarks: z.string().optional() }));
  const amount = body.amount ?? pr.amount;
  if (Math.abs(amount - pr.amount) > 0.005) throw badRequest('付款金额必须与已审批请款金额一致；需要调整时请重新提交请款');
  db.tx(() => {
    if (pr.po_id) {
      const po = db.findById<{total_amount:number;paid_amount:number;status:string}>('purchase_orders',pr.po_id);
      if (!po || po.status === 'cancelled') throw badRequest('关联采购单不存在或已取消');
      if (amount > po.total_amount - po.paid_amount + 0.005) throw badRequest('付款金额超过采购单当前未付余额');
    }
    db.insert('payments', { request_id: pr.id, po_id: pr.po_id, supplier_id: pr.supplier_id, amount, method: body.method, paid_at: body.paid_at ? `${body.paid_at}T00:00:00Z` : new Date().toISOString(), voucher_no: body.voucher_no ?? null, created_by: user.id, remarks: body.remarks ?? null });
    db.update('payment_requests', pr.id, { status: 'paid', paid_at: new Date().toISOString(), method: body.method });
    if (pr.po_id) db.run('UPDATE purchase_orders SET paid_amount = paid_amount + ? WHERE id = ?', amount, pr.po_id);
    if (pr.po_id) logEvent(db, pr.po_id, 'pay', `付款 ¥${amount}（${body.method}）`, user.id);
  });
  return ok(c, db.get(`${PR_SELECT} WHERE pr.id = ?`, pr.id));
});

routes.post('/payment-requests/:id/cancel', requirePerm('supply:payment_request:write'), (c) => {
  const db = c.get('db');
  const pr = db.findById<{ id: number; status: string; approval_id: number | null }>('payment_requests', idParam(c));
  if (!pr) throw notFound('请款单不存在');
  if (!['draft', 'pending_approval', 'approved', 'rejected'].includes(pr.status)) throw badRequest('该请款单不能取消');
  if (pr.approval_id) db.run("UPDATE approval_instances SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'pending'", new Date().toISOString(), pr.approval_id);
  db.update('payment_requests', pr.id, { status: 'cancelled' });
  return ok(c, { status: 'cancelled' });
});

// ── purchase returns ─────────────────────────────────────────────────────

const RETURN_SELECT = `SELECT r.*, s.name AS supplier_name, po.po_no, w.name AS warehouse_name FROM purchase_returns r JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN purchase_orders po ON po.id = r.po_id JOIN warehouses w ON w.id = r.warehouse_id`;
const RETURN_FLOW: Record<string, string[]> = { requested: ['approved', 'cancelled'], approved: ['shipped', 'cancelled'], shipped: ['completed', 'closed'], completed: [], closed: [], cancelled: [] };

routes.get('/returns', requirePerm('supply:purchase_return:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), supplier_id: z.coerce.number().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(r.pr_no LIKE ? OR po.po_no LIKE ? OR r.reason LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.status) parts.push('r.status = ?'), params.push(q.status);
  if (q.supplier_id) parts.push('r.supplier_id = ?'), params.push(q.supplier_id);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const decorate = (r: Record<string, unknown>) => ({ ...r, items: maybeJson<Array<{ sku_id: number; qty: number; reason?: string }>>(r.items, []).map((it) => ({ ...it, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', it.sku_id)?.name })) });
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM purchase_returns r JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN purchase_orders po ON po.id = r.po_id JOIN warehouses w ON w.id = r.warehouse_id${where}`, ...params)!.n;
  const items = db.all(`${RETURN_SELECT}${where} ORDER BY r.${sort[0]?.replace(/^-/, '') ?? 'id'} ${sort[0]?.startsWith('-') ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize).map(decorate);
  return paged(c, { items, total, page, pageSize });
});

routes.post('/returns', requirePerm('supply:purchase_return:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ po_id: z.number().nullable().optional(), supplier_id: z.number(), warehouse_id: z.number(), items: z.array(z.object({ sku_id: z.number(), qty: z.number().positive(), reason: z.string().optional() })), reason: z.string().optional(), refund_amount: z.number().default(0), remarks: z.string().optional() }));
  for (const it of body.items) {
    const s = db.get<{ available: number; damaged: number }>('SELECT available, damaged FROM stock WHERE sku_id = ? AND warehouse_id = ?', it.sku_id, body.warehouse_id);
    if (!s || s.available + s.damaged < it.qty) throw badRequest(`SKU#${it.sku_id} 库存不足，无法退回 ${it.qty}`);
  }
  const row = db.insert<{ id: number }>('purchase_returns', { pr_no: nextNo(db, 'purchase_return', 'PT'), ...body, po_id: body.po_id ?? null, status: 'requested', reason: body.reason ?? null, remarks: body.remarks ?? null });
  return ok(c, db.get(`${RETURN_SELECT} WHERE r.id = ?`, row.id), 201);
});

routes.put('/returns/:id/status', requirePerm('supply:purchase_return:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const row = db.findById<{ id: number; status: string; warehouse_id: number; items: unknown }>('purchase_returns', id);
  if (!row) throw notFound('退换货单不存在');
  const body = await parseBody(c, z.object({ status: z.string() }));
  if (!RETURN_FLOW[row.status]?.includes(body.status)) throw badRequest(`状态不能从 ${row.status} 变为 ${body.status}`);
  if (body.status === 'shipped') {
    const items = maybeJson<Array<{ sku_id: number; qty: number }>>(row.items, []);
    db.tx(()=>{
      for(const it of items){
        const stock=getStock(db,it.sku_id,row.warehouse_id);
        const damaged=Math.min(stock.damaged,it.qty);
        const available=it.qty-damaged;
        if(available>stock.available-stock.reserved) throw badRequest(`SKU#${it.sku_id} 可退库存不足`);
        for(const [bucket,qty] of [['damaged',damaged],['available',available]] as const) if(qty>0) postMovement(db,{sku_id:it.sku_id,warehouse_id:row.warehouse_id,qty:-qty,type:'other_out',bucket,ref_type:'purchase_returns',ref_id:id,created_by:user.id,remark:'退供应商'});
      }
    });
  }
  db.update('purchase_returns', id, { status: body.status, shipped_at: body.status === 'shipped' || body.status === 'completed' ? new Date().toISOString() : undefined, completed_at: body.status === 'completed' ? new Date().toISOString() : undefined } as Record<string, unknown>);
  return ok(c, db.get(`${RETURN_SELECT} WHERE r.id = ?`, id));
});

// ── processing (委外加工 / 组装) ─────────────────────────────────────────

const PROC_SELECT = `SELECT p.*, k.sku AS target_sku, k.name AS target_sku_name, k.is_combo, fw.name AS source_warehouse_name, tw.name AS target_warehouse_name, s.name AS supplier_name, u.name AS creator_name FROM processing_orders p JOIN skus k ON k.id = p.target_sku_id JOIN warehouses fw ON fw.id = p.source_warehouse_id JOIN warehouses tw ON tw.id = p.target_warehouse_id LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN users u ON u.id = p.created_by`;

export const PROC_STATUS: Record<string, string> = { draft: '草稿', pending_approval: '审批中', approved: '已审批', in_progress: '加工中', completed: '已完成', cancelled: '已取消', rejected: '已驳回' };

const procItems = (db: Db, row: Record<string, unknown>) => ({ ...row, bom: maybeJson<Array<{ sku_id: number; qty: number }>>(row.bom, []).map((b) => ({ ...b, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', b.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', b.sku_id)?.name, unit_cost: db.get<{ unit_cost: number }>('SELECT unit_cost FROM skus WHERE id = ?', b.sku_id)?.unit_cost ?? 0, available: db.get<{ available: number }>('SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = ?', b.sku_id, row.source_warehouse_id)?.available ?? 0 })) });

routes.get('/processing-orders', requirePerm('supply:processing:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), type: z.string().optional(), supplier_id: z.coerce.number().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(p.po_no LIKE ? OR k.sku LIKE ? OR k.name LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.status) parts.push('p.status = ?'), params.push(q.status);
  if (q.type) parts.push('p.type = ?'), params.push(q.type);
  if (q.supplier_id) parts.push('p.supplier_id = ?'), params.push(q.supplier_id);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM processing_orders p JOIN skus k ON k.id = p.target_sku_id${where}`, ...params)!.n;
  const items = db.all(`${PROC_SELECT}${where} ORDER BY p.${sort[0]?.replace(/^-/, '') ?? 'id'} ${sort[0]?.startsWith('-') ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize).map((r) => procItems(db, r));
  return paged(c, { items, total, page, pageSize }, { summary: Object.fromEntries(db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM processing_orders GROUP BY status').map((r) => [r.status, r.n])) });
});

routes.get('/processing-orders/:id', requirePerm('supply:processing:read'), (c) => {
  const db = c.get('db');
  const row = db.get(`${PROC_SELECT} WHERE p.id = ?`, idParam(c));
  if (!row) throw notFound('加工单不存在');
  const movements = db.all('SELECT m.*, k.sku, u.name AS operator_name FROM stock_movements m JOIN skus k ON k.id = m.sku_id LEFT JOIN users u ON u.id = m.created_by WHERE m.ref_type = ? AND m.ref_id = ? ORDER BY m.id', 'processing_orders', String(row.id));
  return ok(c, { ...procItems(db, row), movements, approval: latestForDoc(db, 'processing_orders', row.id as number) });
});

/** 根据 SKU 的 BOM（组合装 combo_items 或本表 bom）计算物料成本 */
function bomFor(db: Db, skuId: number, qty: number, bom?: Array<{ sku_id: number; qty: number }>): Array<{ sku_id: number; qty: number }> {
  if (bom?.length) return bom.map((b) => ({ sku_id: b.sku_id, qty: b.qty * qty }));
  const sku = db.findById<{ is_combo: boolean | number; combo_items: unknown }>('skus', skuId);
  const combo = maybeJson<Array<{ sku_id: number; qty: number }>>(sku?.combo_items, []);
  return (sku?.is_combo ? combo : []).map((b) => ({ sku_id: b.sku_id, qty: b.qty * qty }));
}

routes.post('/processing-orders', requirePerm('supply:processing:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ type: z.enum(['processing', 'outsourcing']).default('processing'), target_sku_id: z.number(), qty: z.number().positive(), bom: z.array(z.object({ sku_id: z.number(), qty: z.number().positive() })).optional(), labor_cost: z.number().min(0).default(0), source_warehouse_id: z.number(), target_warehouse_id: z.number(), supplier_id: z.number().nullable().optional(), planned_date: z.string().optional(), remarks: z.string().optional() }));
  if (!db.findById('skus', body.target_sku_id)) throw badRequest('目标 SKU 不存在');
  const bom = bomFor(db, body.target_sku_id, body.qty, body.bom);
  if (!bom.length) throw badRequest('未找到 BOM：该 SKU 不是组合装，请手动物料明细');
  const material = bom.reduce((a, b) => a + b.qty * (db.get<{ unit_cost: number }>('SELECT unit_cost FROM skus WHERE id = ?', b.sku_id)?.unit_cost ?? 0), 0);
  const row = db.insert<{ id: number }>('processing_orders', { po_no: nextNo(db, 'processing', 'JG'), ...body, bom, supplier_id: body.supplier_id ?? null, planned_date: body.planned_date ?? null, remarks: body.remarks ?? null, status: 'draft', material_cost: Math.round(material * 100) / 100, created_by: c.get('user').id });
  return ok(c, procItems(db, db.get(`${PROC_SELECT} WHERE p.id = ?`, row.id)!), 201);
});

routes.post('/processing-orders/:id/submit', requirePerm('supply:processing:write'), (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const row = db.get<{ status: string; po_no: string }>(`${PROC_SELECT} WHERE p.id = ?`, id);
  if (!row) throw notFound('加工单不存在');
  if (!['draft', 'rejected'].includes(row.status)) throw badRequest('只有草稿可以提交');
  const instanceId = submitApproval(db, user, { docType: 'processing_order', docTable: 'processing_orders', docId: id, docNo: row.po_no, title: `加工单 ${row.po_no}`, summary: {} });
  db.update('processing_orders', id, { status: instanceId ? 'pending_approval' : 'approved', approval_id: instanceId ?? null });
  return ok(c, { status: instanceId ? 'pending_approval' : 'approved' });
});

onApprovalFinal('processing_order', ({ db, instance, approved }) => {
  if (instance.doc_id) db.update('processing_orders', instance.doc_id, { status: approved ? 'approved' : 'rejected' });
});

/** 开始加工：领料（processing_out 源仓）并记录实际物料成本 */
routes.post('/processing-orders/:id/start', requirePerm('supply:processing:write'), (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const row = db.get<Record<string, unknown>>(`${PROC_SELECT} WHERE p.id = ?`, id);
  if (!row) throw notFound('加工单不存在');
  if (row.status !== 'approved') throw badRequest('只有已审批的加工单可以开始加工');
  // the stored BOM is already scaled to the order quantity at creation time
  const bom = maybeJson<Array<{ sku_id: number; qty: number }>>(row.bom, []);
  if (!bom.length) throw badRequest('加工单缺少 BOM');
  const cost = db.tx(() => {
    const res = postMovements(db, bom.map((b) => ({ sku_id: b.sku_id, warehouse_id: row.source_warehouse_id as number, qty: -b.qty, type: 'processing_out', ref_type: 'processing_orders', ref_id: id, occurred_at: new Date().toISOString(), created_by: user.id, remark: `加工单 ${row.po_no} 领料` })));
    return res.reduce((a, r) => a + r.cost, 0);
  });
  db.update('processing_orders', id, { status: 'in_progress', started_at: new Date().toISOString(), material_cost: Math.round(cost * 100) / 100 });
  return ok(c, db.get(`${PROC_SELECT} WHERE p.id = ?`, id));
});

/** 完工：成品入库（processing_in 目标仓，单位成本 = (物料 + 加工费) / 数量） */
routes.post('/processing-orders/:id/finish', requirePerm('supply:processing:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const row = db.get<Record<string, unknown>>(`${PROC_SELECT} WHERE p.id = ?`, id);
  if (!row) throw notFound('加工单不存在');
  if (row.status !== 'in_progress') throw badRequest('只有加工中的单据可以完工');
  const body = await parseBody(c, z.object({ finished_qty: z.number().positive().optional(), labor_cost: z.number().min(0).optional() }).optional());
  const qty = body?.finished_qty ?? (row.qty as number);
  const labor = body?.labor_cost ?? (row.labor_cost as number);
  const unit = ((row.material_cost as number) + labor) / qty;
  postMovement(db, { sku_id: row.target_sku_id as number, warehouse_id: row.target_warehouse_id as number, qty, type: 'processing_in', ref_type: 'processing_orders', ref_id: id, unit_cost: Math.round(unit * 10000) / 10000, lot_no: `${row.po_no}`, occurred_at: new Date().toISOString(), created_by: user.id, remark: `加工单 ${row.po_no} 完工入库` });
  db.update('processing_orders', id, { status: 'completed', labor_cost: labor, finished_at: new Date().toISOString() });
  return ok(c, db.get(`${PROC_SELECT} WHERE p.id = ?`, id));
});

routes.post('/processing-orders/:id/cancel', requirePerm('supply:processing:write'), (c) => {
  const db = c.get('db');
  const row = db.findById<{ id: number; status: string; approval_id: number | null }>('processing_orders', idParam(c));
  if (!row) throw notFound('加工单不存在');
  if (!['draft', 'pending_approval', 'approved', 'rejected'].includes(row.status)) throw badRequest(`状态为 ${row.status} 的加工单不能取消`);
  if (row.approval_id) db.run("UPDATE approval_instances SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'pending'", new Date().toISOString(), row.approval_id);
  db.update('processing_orders', row.id, { status: 'cancelled' });
  return ok(c, { status: 'cancelled' });
});

// ── purchase plans ───────────────────────────────────────────────────────

routes.get('/plans', requirePerm('supply:purchase_order:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(p.plan_no LIKE ? OR p.name LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`);
  if (q.status) parts.push('p.status = ?'), params.push(q.status);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const decorate = (p: Record<string, unknown>) => {
    const items = maybeJson<Array<{ sku_id: number; qty: number; suggest_qty?: number; reason?: string }>>(p.items, []);
    return { ...p, items: items.map((it) => ({ ...it, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', it.sku_id)?.name, supplier_id: db.get<{ supplier_id: number | null }>('SELECT supplier_id FROM skus WHERE id = ?', it.sku_id)?.supplier_id ?? null })), total_qty: items.reduce((a, it) => a + it.qty, 0), total_amount: items.reduce((a, it) => a + it.qty * (db.get<{ unit_cost: number }>('SELECT unit_cost FROM skus WHERE id = ?', it.sku_id)?.unit_cost ?? 0), 0) };
  };
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM purchase_plans p${where}`, ...params)!.n;
  const items = db.all(`SELECT * FROM purchase_plans p${where} ORDER BY p.${sort[0]?.replace(/^-/, '') ?? 'id'} ${sort[0]?.startsWith('-') ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize).map(decorate);
  return paged(c, { items, total, page, pageSize }, { summary: Object.fromEntries(db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM purchase_plans GROUP BY status').map((r) => [r.status, r.n])) });
});

routes.get('/plans/:id', requirePerm('supply:purchase_order:read'), (c) => {
  const db = c.get('db');
  const row = db.findById('purchase_plans', idParam(c));
  if (!row) throw notFound('采购计划不存在');
  const items = maybeJson<Array<{ sku_id: number; qty: number }>>(row.items, []).map((it) => ({ ...it, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', it.sku_id)?.name }));
  return ok(c, { ...row, items, pos: db.all('SELECT po.id, po.po_no, po.status, po.total_amount FROM purchase_orders po WHERE EXISTS (SELECT 1 FROM purchase_order_items i WHERE i.po_id = po.id AND i.plan_id = ?) GROUP BY po.id', row.id) });
});

routes.post('/plans', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ name: z.string().min(1), items: z.array(z.object({ sku_id: z.number(), qty: z.number().positive(), suggest_qty: z.number().optional(), reason: z.string().optional() })), source: z.string().default('manual'), notes: z.string().optional() }));
  for (const it of body.items) if (!db.findById('skus', it.sku_id)) throw badRequest(`SKU#${it.sku_id} 不存在`);
  const row = db.insert('purchase_plans', { plan_no: nextNo(db, 'purchase_plan', 'PJ'), name: body.name, items: body.items, source: body.source, status: 'draft', notes: body.notes ?? null, created_by: c.get('user').id });
  return ok(c, row, 201);
});

routes.put('/plans/:id', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const plan = db.findById<{ id: number; status: string }>('purchase_plans', idParam(c));
  if (!plan) throw notFound('采购计划不存在');
  if (plan.status !== 'draft') throw badRequest('只有草稿计划可以修改');
  return ok(c, db.update('purchase_plans', plan.id, await parseBody(c, z.object({ name: z.string().optional(), items: z.array(z.object({ sku_id: z.number(), qty: z.number().positive(), reason: z.string().optional() })).optional(), notes: z.string().optional() }))));
});

routes.delete('/plans/:id', requirePerm('supply:purchase_order:write'), (c) => {
  const db = c.get('db');
  const plan = db.findById<{ id: number; status: string }>('purchase_plans', idParam(c));
  if (!plan) throw notFound('采购计划不存在');
  if (plan.status !== 'draft') throw badRequest('只有草稿计划可以删除');
  db.delete('purchase_plans', plan.id);
  return ok(c, null);
});

/** 从补货建议生成计划：按 SKU 近 30 天日均销量 × 目标备货天数 − 本地仓可用 − 在途采购（简化版建议） */
routes.post('/plans/generate', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ name: z.string().optional(), warehouse_id: z.number().optional(), cover_days: z.number().optional(), min_shortage: z.number().optional(), notes: z.string().optional() }).optional());
  const wh = body?.warehouse_id ?? db.get<{ id: number }>("SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1")?.id;
  const cover = body?.cover_days ?? 45;
  const minShortage = body?.min_shortage ?? 10;
  const rows = db.all<{ sku_id: number; sku: string; name: string; units30: number; available: number; inbound: number; on_order: number; lead: number; supplier_id: number | null }>(
    `SELECT k.id AS sku_id, k.sku, k.name, COALESCE((SELECT SUM(d.units_ordered) FROM listing_daily_stats d JOIN listings l ON l.id = d.listing_id WHERE l.sku_id = k.id AND d.date >= date('now','-29 day')), 0) AS units30,
            COALESCE((SELECT SUM(available) FROM stock s WHERE s.sku_id = k.id ${wh ? 'AND s.warehouse_id = ?' : ''}), 0) AS available,
            COALESCE((SELECT SUM(in_transit) FROM stock s WHERE s.sku_id = k.id ${wh ? 'AND s.warehouse_id = ?' : ''}), 0) AS inbound,
            COALESCE((SELECT SUM(i.qty - i.received_qty) FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.po_id WHERE i.sku_id = k.id AND po.status IN ('approved','partially_received')), 0) AS on_order,
            k.lead_time_days AS lead, k.supplier_id
     FROM skus k JOIN products p ON p.id = k.product_id WHERE p.status <> 'archived' AND k.status = 'active'`,
    ...(wh ? [wh, wh] : []),
  );
  const items = rows.map((r) => {
    const daily = r.units30 / 30;
    const target = daily * (cover + r.lead / 2);
    const suggest = Math.max(0, Math.ceil(target - r.available - r.inbound - r.on_order));
    return { sku_id: r.sku_id, qty: suggest, suggest_qty: suggest, reason: `日均 ${daily.toFixed(1)}，可用 ${r.available}，在途 ${r.inbound + r.on_order}，目标 ${Math.round(target)}` };
  }).filter((it) => it.qty >= minShortage);
  if (!items.length) return ok(c, { items: [], message: '当前没有需要补货的 SKU' });
  const plan = db.insert('purchase_plans', { plan_no: nextNo(db, 'purchase_plan', 'PJ'), name: body?.name ?? '', items, source: 'replenishment', status: 'draft', notes: body?.notes ?? null, created_by: c.get('user').id });
  return ok(c, db.findById('purchase_plans', plan.id), 201);
});

/** 计划转采购单：按供应商拆分生成草稿采购单 */
routes.post('/plans/:id/to-orders', requirePerm('supply:purchase_order:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const plan = db.findById<{ id: number; status: string; items: unknown }>('purchase_plans', idParam(c));
  if (!plan) throw notFound('采购计划不存在');
  if (plan.status !== 'draft') throw badRequest('该计划已转单');
  const body = await parseBody(c, z.object({ warehouse_id: z.number().optional(), expected_date: z.string().optional(), skip_no_supplier: z.boolean().default(true) }).optional());
  const wh = body?.warehouse_id ?? db.get<{ id: number }>("SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1")!.id;
  const defaultSupplier = db.get<{ id: number }>("SELECT id FROM suppliers WHERE status = 'active' ORDER BY id LIMIT 1")!.id;
  const items = maybeJson<Array<{ sku_id: number; qty: number }>>(plan.items, []);
  const bySupplier = new Map<number, Array<{ sku_id: number; qty: number; plan_id: number }>>();
  const skipped: number[] = [];
  for (const it of items) {
    const sku = db.findById<{ supplier_id: number | null }>('skus', it.sku_id);
    const supplier = sku?.supplier_id ?? (db.get<{ supplier_id: number | null }>('SELECT supplier_id FROM supplier_links WHERE sku_id = ? AND is_primary = 1', it.sku_id)?.supplier_id ?? null);
    if (!supplier) {
      if (body?.skip_no_supplier) {
        skipped.push(it.sku_id);
        continue;
      }
      bySupplier.set(defaultSupplier, [...(bySupplier.get(defaultSupplier) ?? []), { sku_id: it.sku_id, qty: it.qty, plan_id: plan.id }]);
      continue;
    }
    bySupplier.set(supplier, [...(bySupplier.get(supplier) ?? []), { sku_id: it.sku_id, qty: it.qty, plan_id: plan.id }]);
  }
  const created: Array<{ po_id: number; po_no: string; supplier_id: number; items: number }> = [];
  db.tx(() => {
    for (const [supplierId, list] of bySupplier) {
      const po = db.insert<{ id: number }>('purchase_orders', { po_no: nextNo(db, 'purchase_order', 'PO'), supplier_id: supplierId, warehouse_id: wh, status: 'draft', source: 'replenishment', expected_date: body?.expected_date ?? null, buyer_id: user.id, created_by: user.id, remarks: `由采购计划 ${plan.id} 生成` });
      db.insertMany('purchase_order_items', list.map((it) => ({ po_id: po.id, sku_id: it.sku_id, qty: it.qty, price: db.get<{ unit_cost: number }>('SELECT unit_cost FROM skus WHERE id = ?', it.sku_id)?.unit_cost ?? 0, plan_id: it.plan_id })));
      recalc(db, po.id);
      created.push({ po_id: po.id, po_no: db.findById<{ po_no: string }>('purchase_orders', po.id)!.po_no, supplier_id: supplierId, items: list.length });
    }
    db.update('purchase_plans', plan.id, { status: 'ordered', converted_at: new Date().toISOString() });
  });
  return ok(c, { created, skipped_no_supplier: skipped });
});

// ── report ───────────────────────────────────────────────────────────────

routes.get('/report', requirePerm('stats:purchase_report:read'), (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ from: z.string().optional(), to: z.string().optional(), group_by: z.enum(['supplier', 'sku', 'month', 'buyer']).default('supplier'), supplier_id: z.coerce.number().optional(), keyword: z.string().optional() }));
  const to = q.to ?? new Date().toISOString().slice(0, 10);
  const from = q.from ?? to.slice(0, 8) + '01';
  const params: unknown[] = [`${from}T00:00:00`, `${to}T23:59:59`];
  const sf = q.supplier_id ? 'AND po.supplier_id = ?' : '';
  if (q.supplier_id) params.push(q.supplier_id);
  const base = `FROM purchase_orders po JOIN purchase_order_items i ON i.po_id = po.id JOIN suppliers s ON s.id = po.supplier_id JOIN skus k ON k.id = i.sku_id LEFT JOIN users u ON u.id = po.buyer_id WHERE po.status NOT IN ('draft','cancelled','rejected') AND po.created_at BETWEEN ? AND ? ${sf}`;
  const groupExpr = { supplier: 's.id', sku: 'k.id', month: "substr(po.created_at, 1, 7)", buyer: 'po.buyer_id' }[q.group_by];
  const labelExpr = { supplier: 's.name', sku: 'k.sku', month: "substr(po.created_at, 1, 7)", buyer: "COALESCE(u.name, '未分配')" }[q.group_by];
  const rows = db.all<{ key: string | number; label: string; qty: number; received: number; qualified: number; amount: number; orders: number; on_time: number; received_orders: number; avg_price: number }>(
    `SELECT ${groupExpr} AS key, ${labelExpr} AS label, SUM(i.qty) AS qty, SUM(i.received_qty) AS received, SUM(i.qualified_qty) AS qualified, SUM(i.qty * i.price) AS amount, COUNT(DISTINCT po.id) AS orders,
            SUM(CASE WHEN po.received_at IS NOT NULL AND substr(po.received_at,1,10) <= po.expected_date THEN 1 ELSE 0 END) AS on_time, SUM(CASE WHEN po.received_at IS NOT NULL THEN 1 ELSE 0 END) AS received_orders,
            SUM(i.qty * i.price) / NULLIF(SUM(i.qty), 0) AS avg_price
     ${base} ${q.keyword ? `AND (s.name LIKE '%${q.keyword.replace(/'/g, "''")}%' OR k.sku LIKE '%${q.keyword.replace(/'/g, "''")}%')` : ''}
     GROUP BY ${groupExpr} ORDER BY amount DESC`,
    ...params,
  ).map((r) => ({ ...r, fulfillment_rate: r.qty ? Math.round((r.received / r.qty) * 1000) / 10 : 0, quality_rate: r.received ? Math.round((r.qualified / r.received) * 1000) / 10 : null, on_time_rate: r.received_orders ? Math.round((r.on_time / r.received_orders) * 1000) / 10 : null }));
  const months = db.all<{ month: string; amount: number; qty: number }>(`SELECT substr(po.created_at, 1, 7) AS month, SUM(po.total_amount) AS amount, SUM(po.total_qty) AS qty FROM purchase_orders po WHERE po.status NOT IN ('draft','cancelled','rejected') AND po.created_at BETWEEN ? AND ? ${sf} GROUP BY month ORDER BY month`, ...params);
  const totals = { amount: rows.reduce((a, r) => a + r.amount, 0), qty: rows.reduce((a, r) => a + r.qty, 0), orders: db.get<{ n: number }>(`SELECT COUNT(DISTINCT po.id) AS n ${base}`, ...params)!.n, suppliers: new Set(rows.map((r) => r.key)).size, payable: db.get<{ v: number }>("SELECT COALESCE(SUM(total_amount - paid_amount), 0) AS v FROM purchase_orders WHERE status NOT IN ('draft','cancelled','pending_approval','rejected')")!.v, overdue: db.get<{ n: number }>("SELECT COUNT(*) AS n FROM purchase_orders WHERE status IN ('approved','partially_received') AND expected_date < date('now')")!.n };
  if (c.req.query('export')) return exportData(c, { filename: 'purchase-report', columns: ['label', 'orders', 'qty', 'received', 'fulfillment_rate', 'quality_rate', 'on_time_rate', 'amount', 'avg_price'], labels: [{ supplier: '供应商', sku: 'SKU', month: '月份', buyer: '采购员' }[q.group_by] ?? '', '采购单数', '采购数量', '到货数量', '到货率(%)', '合格率(%)', '按时到货率(%)', '采购金额(CNY)', '均价'], rows });
  return ok(c, { from, to, group_by: q.group_by, rows, months, totals });
});

export default routes;
export const label = '采购';
export const description = '供应商、采购单、请款付款、退换货、委外加工与采购报表';
