import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, type AppHandle } from '../server/src/app.ts';

let h: AppHandle;
let dir: string;
let cookie = '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (r: Response): Promise<any> => r.json();
const req = (method: string, url: string, body?: unknown) => h.app.request(url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
const loginAs = async (username: string, password = 'demo123') => {
  const res = await h.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  return res.headers.get('set-cookie')!.split(';')[0]!;
};
const stock = (skuId: number, wh: number) => h.db.get<{ available: number }>('SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = ?', skuId, wh)?.available ?? 0;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'olx-purchase-'));
  h = await createApp({ dbPath: path.join(dir, 't.sqlite'), modules: ['system', 'catalog', 'sales', 'inventory', 'purchase'], seedDemo: true });
  cookie = await loginAs('admin', 'admin123');
});
afterAll(() => {
  h.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('purchase', () => {
  it('seeds suppliers and links them to every sku', async () => {
    const res = await json(await req('GET', '/api/purchase/suppliers?pageSize=50'));
    expect(res.data.total).toBe(12);
    expect(res.data.items.every((s: { status: string }) => s.status === 'active')).toBe(true);
    expect(h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM skus WHERE supplier_id IS NULL')!.n).toBe(0);
    const options = await json(await req('GET', '/api/purchase/suppliers/options'));
    expect(options.data.length).toBe(12);
    const busiest = res.data.items.reduce((a: { po_count: number }, b: { po_count: number }) => (b.po_count > a.po_count ? b : a), res.data.items[0]);
    const detail = await json(await req('GET', `/api/purchase/suppliers/${busiest.id}`));
    expect(detail.data.orders.length).toBeGreaterThan(0);
    expect(typeof detail.data.on_time_rate).toBe('number');
  });

  it('lists purchase orders with status summary and exports', async () => {
    const res = await json(await req('GET', '/api/purchase/orders?pageSize=5'));
    expect(res.data.total).toBeGreaterThan(30);
    expect(res.data.summary.by_status.received).toBeGreaterThan(10);
    expect(res.data.summary.payable).toBeGreaterThan(0);
    const inProgress = await json(await req('GET', '/api/purchase/orders?status=in_progress&pageSize=5'));
    expect(inProgress.data.items.every((o: { status: string }) => ['approved', 'partially_received'].includes(o.status))).toBe(true);
    const csv = await req('GET', '/api/purchase/orders?export=1');
    expect(csv.headers.get('content-type')).toContain('text/csv');
  });

  it('purchase order lifecycle: create → submit → approve → receive → stock increases', async () => {
    const supplier = h.db.get<{ id: number }>("SELECT id FROM suppliers WHERE code = 'SUP003'")!;
    const wh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'SZ-QH'")!;
    const sku = h.db.get<{ id: number; unit_cost: number }>('SELECT id, unit_cost FROM skus WHERE supplier_id = ? ORDER BY id LIMIT 1', supplier.id) ?? h.db.get<{ id: number; unit_cost: number }>('SELECT id, unit_cost FROM skus ORDER BY id LIMIT 1')!;
    const before = stock(sku.id, wh.id);
    const created = await json(await req('POST', '/api/purchase/orders', { supplier_id: supplier.id, warehouse_id: wh.id, expected_date: '2026-12-15', items: [{ sku_id: sku.id, qty: 100, price: sku.unit_cost }] }));
    expect(created.ok).toBe(true);
    expect(created.data.status).toBe('draft');
    expect(created.data.total_amount).toBeCloseTo(sku.unit_cost * 100, 2);
    const receiveTooEarly = await req('POST', `/api/purchase/orders/${created.data.id}/receive`, { items: [{ item_id: 1, qty: 1 }] });
    expect(receiveTooEarly.status).toBe(400);
    const submitted = await json(await req('POST', `/api/purchase/orders/${created.data.id}/submit`, {}));
    expect(submitted.data.status).toBe('pending_approval');
    // level 1: liuyang (purchasing dept manager) → level 2: zhoumin (finance)
    const liuyang = await loginAs('liuyang');
    const p1 = await json(await h.app.request('/api/system/approvals/my/pending', { headers: { Cookie: liuyang } }));
    const t1 = p1.data.find((t: { doc_id: number; doc_type: string }) => t.doc_id === created.data.id && t.doc_type === 'purchase_order');
    expect(t1).toBeTruthy();
    await h.app.request(`/api/system/approvals/tasks/${t1.task_id}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: liuyang }, body: JSON.stringify({ decision: 'approved' }) });
    expect(h.db.findById<{ status: string }>('purchase_orders', created.data.id)!.status).toBe('pending_approval');
    const zhoumin = await loginAs('zhoumin');
    const p2 = await json(await h.app.request('/api/system/approvals/my/pending', { headers: { Cookie: zhoumin } }));
    const t2 = p2.data.find((t: { doc_id: number; doc_type: string }) => t.doc_id === created.data.id && t.doc_type === 'purchase_order');
    expect(t2).toBeTruthy();
    await h.app.request(`/api/system/approvals/tasks/${t2.task_id}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: zhoumin }, body: JSON.stringify({ decision: 'approved', comment: '同意' }) });
    const approved = h.db.findById<{ status: string; approved_at: string | null }>('purchase_orders', created.data.id)!;
    expect(approved.status).toBe('approved');
    expect(approved.approved_at).toBeTruthy();
    const detail = await json(await req('GET', `/api/purchase/orders/${created.data.id}`));
    expect(detail.data.approval.status).toBe('approved');
    expect(detail.data.history.map((e: { action: string }) => e.action)).toContain('approve');
    const over = await req('POST', `/api/purchase/orders/${created.data.id}/receive`, { items: [{ item_id: detail.data.items[0].id, qty: 101 }] });
    expect(over.status).toBe(400);
    const received = await json(await req('POST', `/api/purchase/orders/${created.data.id}/receive`, { items: [{ item_id: detail.data.items[0].id, qty: 60, quality: 'passed' }, { item_id: detail.data.items[0].id, qty: 20, quality: 'pending' }, { item_id: detail.data.items[0].id, qty: 10, quality: 'failed' }] }));
    expect(received.data.status).toBe('partially_received');
    expect(stock(sku.id, wh.id)).toBe(before + 60);
    const item = h.db.get<{ received_qty: number; qualified_qty: number; defective_qty: number }>('SELECT received_qty, qualified_qty, defective_qty FROM purchase_order_items WHERE po_id = ?', created.data.id)!;
    expect(item.received_qty).toBe(90);
    expect(item.qualified_qty).toBe(60);
    expect(item.defective_qty).toBe(10);
    const final = await json(await req('POST', `/api/purchase/orders/${created.data.id}/receive`, { items: [{ item_id: detail.data.items[0].id, qty: 10 }] }));
    expect(final.data.status).toBe('received');
    expect(final.data.received_at).toBeTruthy();
    const cancelled = await req('POST', `/api/purchase/orders/${created.data.id}/cancel`, {});
    expect(cancelled.status).toBe(400);
    const closed = await json(await req('POST', `/api/purchase/orders/${created.data.id}/close`, {}));
    expect(closed.data.status).toBe('closed');
  });

  it('1688 demo connector places and syncs an order', async () => {
    const draft = h.db.get<{ id: number }>("SELECT id FROM purchase_orders WHERE status = 'draft' LIMIT 1")!;
    const placed = await json(await req('POST', `/api/purchase/orders/${draft.id}/alibaba`, {}));
    expect(placed.data.external_no).toMatch(/^1688/);
    expect(h.db.findById<{ source: string; external_status: string }>('purchase_orders', draft.id)!.source).toBe('1688');
    const synced = await json(await req('POST', `/api/purchase/orders/${draft.id}/alibaba/sync`, {}));
    expect(synced.data.external_status).toBe('paid');
  });

  it('payment requests: create against po, approve, pay updates po.paid_amount', async () => {
    const po = h.db.get<{ id: number; supplier_id: number; total_amount: number; paid_amount: number }>("SELECT * FROM purchase_orders WHERE status IN ('received','closed','partially_received') AND total_amount - paid_amount > 100 ORDER BY id LIMIT 1")!;
    const tooMuch = await req('POST', '/api/purchase/payment-requests', { po_id: po.id, supplier_id: po.supplier_id, amount: po.total_amount + 100, type: 'full' });
    expect(tooMuch.status).toBe(400);
    const created = await json(await req('POST', '/api/purchase/payment-requests', { po_id: po.id, supplier_id: po.supplier_id, amount: Math.round(po.total_amount * 0.3 * 100) / 100, type: 'deposit' }));
    expect(created.data.status).toBe('draft');
    const submitted = await json(await req('POST', `/api/purchase/payment-requests/${created.data.id}/submit`, {}));
    expect(submitted.data.status).toBe('pending_approval');
    const chenjie = await loginAs('chenjie');
    const p1 = await json(await h.app.request('/api/system/approvals/my/pending', { headers: { Cookie: chenjie } }));
    const t1 = p1.data.find((t: { doc_id: number; doc_type: string }) => t.doc_id === created.data.id && t.doc_type === 'payment_request');
    expect(t1).toBeTruthy();
    await h.app.request(`/api/system/approvals/tasks/${t1.task_id}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: chenjie }, body: JSON.stringify({ decision: 'approved' }) });
    const zhoumin = await loginAs('zhoumin');
    const p2 = await json(await h.app.request('/api/system/approvals/my/pending', { headers: { Cookie: zhoumin } }));
    const t2 = p2.data.find((t: { doc_id: number; doc_type: string }) => t.doc_id === created.data.id && t.doc_type === 'payment_request');
    expect(t2).toBeTruthy();
    await h.app.request(`/api/system/approvals/tasks/${t2.task_id}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: zhoumin }, body: JSON.stringify({ decision: 'approved' }) });
    expect(h.db.findById<{ status: string }>('payment_requests', created.data.id)!.status).toBe('approved');
    const paid = await json(await req('POST', `/api/purchase/payment-requests/${created.data.id}/pay`, { method: 'bank', voucher_no: 'V-TEST-1' }));
    expect(paid.data.status).toBe('paid');
    expect(h.db.findById<{ paid_amount: number }>('purchase_orders', po.id)!.paid_amount).toBeCloseTo(po.paid_amount + Math.round(po.total_amount * 0.3 * 100) / 100, 2);
    const payments = await json(await req('GET', `/api/purchase/payments?supplier_id=${po.supplier_id}`));
    expect(payments.data.items.some((p: { voucher_no: string | null }) => p.voucher_no === 'V-TEST-1')).toBe(true);
  });

  it('purchase return ships stock out of the warehouse', async () => {
    const po = h.db.get<{ id: number; supplier_id: number; warehouse_id: number }>("SELECT * FROM purchase_orders WHERE status IN ('received','closed') ORDER BY id LIMIT 1")!;
    const item = h.db.get<{ sku_id: number }>('SELECT sku_id FROM purchase_order_items WHERE po_id = ? LIMIT 1', po.id)!;
    const before = stock(item.sku_id, po.warehouse_id);
    const created = await json(await req('POST', '/api/purchase/returns', { po_id: po.id, supplier_id: po.supplier_id, warehouse_id: po.warehouse_id, items: [{ sku_id: item.sku_id, qty: 2, reason: '质量瑕疵' }], reason: '质量瑕疵', refund_amount: 50 }));
    expect(created.ok).toBe(true);
    const invalid = await req('PUT', `/api/purchase/returns/${created.data.id}/status`, { status: 'shipped' });
    expect(invalid.status).toBe(400);
    await req('PUT', `/api/purchase/returns/${created.data.id}/status`, { status: 'approved' });
    const shipped = await json(await req('PUT', `/api/purchase/returns/${created.data.id}/status`, { status: 'shipped' }));
    expect(shipped.data.status).toBe('shipped');
    expect(stock(item.sku_id, po.warehouse_id)).toBe(before - 2);
    const done = await json(await req('PUT', `/api/purchase/returns/${created.data.id}/status`, { status: 'completed' }));
    expect(done.data.status).toBe('completed');
  });

  it('processing order consumes components and books finished goods at computed cost', async () => {
    const combo = h.db.get<{ id: number; sku: string }>("SELECT id, sku FROM skus WHERE is_combo = 1")!;
    const wh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'SZ-QH'")!;
    // make sure every component is available in the warehouse (receive 20 units each via the scan API)
    for (const c of h.db.all<{ sku: string }>("SELECT c.sku FROM skus k, json_each(k.combo_items) b JOIN skus c ON c.id = json_extract(b.value, '$.sku_id') WHERE k.id = ?", combo.id)) {
      await req('POST', '/api/inventory/receive/scan', { warehouse_id: wh.id, code: c.sku, qty: 60 });
    }
    const components = h.db.all<{ sku_id: number; qty: number; unit_cost: number }>("SELECT json_extract(b.value, '$.sku_id') AS sku_id, json_extract(b.value, '$.qty') AS qty, (SELECT unit_cost FROM skus c WHERE c.id = json_extract(b.value, '$.sku_id')) AS unit_cost FROM skus k, json_each(k.combo_items) b WHERE k.id = ?", combo.id);
    const beforeCombo = stock(combo.id, wh.id);
    const beforeComponents = components.map((c) => stock(c.sku_id, wh.id));
    const created = await json(await req('POST', '/api/purchase/processing-orders', { type: 'processing', target_sku_id: combo.id, qty: 5, source_warehouse_id: wh.id, target_warehouse_id: wh.id, labor_cost: 7.5 }));
    expect(created.ok).toBe(true);
    expect(created.data.bom.length).toBe(components.length);
    expect(created.data.material_cost).toBeCloseTo(components.reduce((a, c) => a + c.qty * 5 * c.unit_cost, 0), 2);
    const nonCombo = h.db.get<{ id: number }>('SELECT id FROM skus WHERE is_combo = 0 LIMIT 1')!;
    const badBom = await req('POST', '/api/purchase/processing-orders', { type: 'processing', target_sku_id: nonCombo.id, qty: 1, source_warehouse_id: wh.id, target_warehouse_id: wh.id });
    expect(badBom.status).toBe(400);
    await req('POST', `/api/purchase/processing-orders/${created.data.id}/submit`, {});
    const started = await json(await req('POST', `/api/purchase/processing-orders/${created.data.id}/start`, {}));
    expect(started.data.status).toBe('in_progress');
    components.forEach((c, i) => expect(stock(c.sku_id, wh.id)).toBeCloseTo(beforeComponents[i]! - c.qty * 5, 4));
    const finished = await json(await req('POST', `/api/purchase/processing-orders/${created.data.id}/finish`, { finished_qty: 5, labor_cost: 7.5 }));
    expect(finished.data.status).toBe('completed');
    expect(stock(combo.id, wh.id)).toBe(beforeCombo + 5);
    const lot = h.db.get<{ unit_cost: number }>('SELECT unit_cost FROM stock_lots WHERE sku_id = ? ORDER BY id DESC LIMIT 1', combo.id)!;
    // the finished-goods lot uses the actual FIFO cost of the consumed component lots
    expect(lot.unit_cost).toBeCloseTo((started.data.material_cost + 7.5) / 5, 4);
  });

  it('plans: generate from suggestions and convert to purchase orders by supplier', async () => {
    const generated = await json(await req('POST', '/api/purchase/plans/generate', { name: '测试计划', cover_days: 120, min_shortage: 1 }));
    expect(generated.ok).toBe(true);
    expect(generated.data.items.length).toBeGreaterThan(0);
    const posBefore = h.db.count('purchase_orders');
    const converted = await json(await req('POST', `/api/purchase/plans/${generated.data.id}/to-orders`, {}));
    expect(converted.data.created.length).toBeGreaterThan(0);
    expect(h.db.count('purchase_orders')).toBe(posBefore + converted.data.created.length);
    expect(h.db.findById<{ status: string }>('purchase_plans', generated.data.id)!.status).toBe('ordered');
    const again = await req('POST', `/api/purchase/plans/${generated.data.id}/to-orders`, {});
    expect(again.status).toBe(400);
    const detail = await json(await req('GET', `/api/purchase/plans/${generated.data.id}`));
    expect(detail.data.pos.length).toBe(converted.data.created.length);
  });

  it('imports purchase orders from csv and reports', async () => {
    const csv = '供应商,SKU,数量,单价,仓库编码\n义乌市优品家居用品厂,SH-CK01-BL,50,7,SZ-QH\n不存在的供应商,SH-CK01-PK,10,7,SZ-QH\n';
    const fd = new FormData();
    fd.append('file', new Blob([csv], { type: 'text/csv' }), 'po.csv');
    const res = await json(await h.app.request('/api/purchase/orders/import', { method: 'POST', headers: { Cookie: cookie }, body: fd }));
    expect(res.data.success).toBe(1);
    expect(res.data.failed).toBe(1);
    const report = await json(await req('GET', '/api/purchase/report?group_by=supplier&from=2026-07-01&to=2026-12-31'));
    expect(report.data.rows.length).toBeGreaterThan(0);
    expect(report.data.totals.amount).toBeGreaterThan(0);
    expect(report.data.rows[0].fulfillment_rate).toBeGreaterThanOrEqual(0);
    const bySku = await json(await req('GET', '/api/purchase/report?group_by=sku&from=2026-07-01&to=2026-12-31'));
    expect(bySku.data.rows[0].label).toMatch(/^(SH|TN)-/);
  });

  it('supplier contracts and prices CRUD', async () => {
    const supplier = h.db.get<{ id: number }>("SELECT id FROM suppliers WHERE code = 'SUP002'")!;
    const sku = h.db.get<{ id: number; unit_cost: number }>('SELECT id, unit_cost FROM skus ORDER BY id LIMIT 1')!;
    const contract = await json(await req('POST', '/api/purchase/contracts', { supplier_id: supplier.id, name: '测试合同', body: '甲方 {{supplier}}', effective_from: '2026-01-01' }));
    expect(contract.ok).toBe(true);
    const price = await json(await req('POST', '/api/purchase/prices', { supplier_id: supplier.id, sku_id: sku.id, price: 9.99, moq: 100 }));
    expect(price.ok).toBe(true);
    expect(h.db.findById<{ unit_cost: number }>('skus', sku.id)!.unit_cost).toBe(9.99);
    const prices = await json(await req('GET', `/api/purchase/prices?sku_id=${sku.id}`));
    expect(prices.data.total).toBeGreaterThanOrEqual(4);
  });
});
