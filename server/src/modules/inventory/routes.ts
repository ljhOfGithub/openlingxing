/**
 * 库存模块：仓库 / 库位 / 库存查询 / 流水 / 批次 / 出入库·调拨·盘点·调整单据 / 质检 / 扫码收货 / AWD / 库存报表.
 * Mounted at /api/inventory.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../lib/http.ts';
import type { AppContext, AppEnv } from '../../lib/http.ts';
import type { AuthUser } from '../../lib/http.ts';
import type { CondList } from '../../db/db.ts';
import { exportData } from '../../core/transfer.ts';
import { maybeJson } from '../../lib/json.ts';
import { nextNo } from '../../db/seed.ts';
import { onApprovalFinal, submitApproval, latestForDoc } from '../../lib/approvals.ts';
import { ageBuckets, getLots, getStock, postMovement, postMovements, valuation, warehouseOf } from './stock.ts';

const routes = new Hono<AppEnv>();

// ── warehouses & locations ───────────────────────────────────────────────

routes.get('/warehouses', requirePerm('supply:warehouse:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), type: z.string().optional(), status: z.string().optional() }));
  const where: CondList = [];
  if (q.keyword) where.push({ or: [{ field: 'name', op: 'like', value: `%${q.keyword}%` }, { field: 'code', op: 'like', value: `%${q.keyword}%` }] });
  if (q.type) where.push({ field: 'type', value: q.type });
  if (q.status) where.push({ field: 'status', value: q.status });
  const result = db.paginate('warehouses', page, pageSize, { where, orderBy: sort });
  const items = result.items.map((w) => ({
    ...w,
    sku_count: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM stock WHERE warehouse_id = ? AND available + locked + damaged > 0', w.id)!.n,
    qty: db.get<{ v: number }>('SELECT SUM(available + locked + damaged) AS v FROM stock WHERE warehouse_id = ?', w.id)?.v ?? 0,
    location_count: db.count('locations', { warehouse_id: w.id }),
    value_fifo: valuation(db, 'fifo', { warehouseIds: [w.id] }).reduce((a, r) => a + r.value, 0),
  }));
  return paged(c, { ...result, items }, { summary: warehouseSummary(db) });
});

function warehouseSummary(db: AppEnv['Variables']['db']) {
  const rows = db.all<{ type: string; qty: number; value: number }>(
    `SELECT w.type, SUM(s.available + s.locked + s.damaged) AS qty, 0 AS value FROM stock s JOIN warehouses w ON w.id = s.warehouse_id GROUP BY w.type`,
  );
  const values = valuation(db, 'fifo');
  const byType: Record<string, number> = {};
  for (const v of values) {
    const t = db.get<{ type: string }>('SELECT type FROM warehouses WHERE id = ?', v.warehouse_id)?.type ?? 'other';
    byType[t] = (byType[t] ?? 0) + v.value;
  }
  return { total: db.count('warehouses'), by_type: rows.map((r) => ({ type: r.type, qty: r.qty, value: byType[r.type] ?? 0 })) };
}

routes.get('/warehouses/options', (c) =>
  ok(
    c,
    c.get('db').all("SELECT id, code, name, type, country, currency, is_default FROM warehouses WHERE status = 'active' ORDER BY is_default DESC, id").map((w) => ({ ...w, is_default: !!w.is_default })),
  ),
);

const warehouseBody = z.object({
  code: z.string().min(1).max(20),
  name: z.string().min(1),
  type: z.enum(['local', 'overseas', 'fba', 'awd', 'platform', 'third_party', 'virtual']).default('local'),
  provider: z.string().optional(),
  country: z.string().optional(),
  currency: z.string().default('CNY'),
  address: z.string().optional(),
  contact: z.string().optional(),
  phone: z.string().optional(),
  is_default: z.boolean().optional(),
  capacity: z.number().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  notes: z.string().optional(),
});

routes.post('/warehouses', requirePerm('supply:warehouse:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, warehouseBody);
  if (body.is_default) db.run('UPDATE warehouses SET is_default = 0');
  return ok(c, db.insert('warehouses', { ...body, is_default: body.is_default ?? false, status: body.status ?? 'active' }), 201);
});

routes.put('/warehouses/:id', requirePerm('supply:warehouse:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, warehouseBody.partial());
  if (body.is_default) db.run('UPDATE warehouses SET is_default = 0');
  return ok(c, db.update('warehouses', idParam(c), body));
});

routes.delete('/warehouses/:id', requirePerm('supply:warehouse:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (db.get('SELECT 1 FROM stock WHERE warehouse_id = ? AND available + locked + damaged > 0 LIMIT 1', id)) throw badRequest('该仓库仍有库存，不能删除');
  db.run('DELETE FROM locations WHERE warehouse_id = ?', id);
  db.delete('warehouses', id);
  return ok(c, null);
});

routes.get('/locations', requirePerm('supply:location:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['warehouse_id', 'code'] });
  const q = parseQuery(c, z.object({ warehouse_id: z.coerce.number().optional(), zone: z.string().optional(), keyword: z.string().optional(), all: z.string().optional() }));
  const where: CondList = [];
  if (q.warehouse_id) where.push({ field: 'warehouse_id', value: q.warehouse_id });
  if (q.zone) where.push({ field: 'zone', value: q.zone });
  if (q.keyword) where.push({ field: 'code', op: 'like', value: `%${q.keyword}%` });
  const result = db.paginate('locations', page, pageSize, { where, orderBy: sort });
  const items = result.items.map((l) => ({ ...l, warehouse_name: db.get<{ name: string }>('SELECT name FROM warehouses WHERE id = ?', l.warehouse_id)?.name }));
  if (q.all === '1') return ok(c, db.find('locations', { where, orderBy: ['warehouse_id', 'code'] }).map((l) => ({ ...l, warehouse_name: db.get<{ name: string }>('SELECT name FROM warehouses WHERE id = ?', l.warehouse_id)?.name })));
  return paged(c, { ...result, items });
});

const locationBody = z.object({ warehouse_id: z.number(), code: z.string().min(1), zone: z.string().optional(), capacity: z.number().default(0), status: z.enum(['active', 'inactive']).default('active') });

routes.post('/locations', requirePerm('supply:location:write'), async (c) => ok(c, c.get('db').insert('locations', await parseBody(c, locationBody)), 201));
routes.put('/locations/:id', requirePerm('supply:location:write'), async (c) => ok(c, c.get('db').update('locations', idParam(c), await parseBody(c, locationBody.partial()))));
routes.delete('/locations/:id', requirePerm('supply:location:write'), (c) => ok(c, c.get('db').delete('locations', idParam(c)), 200));

/** 批量生成库位：{ warehouse_id, zones: ['A','B'], aisles: 2, levels: 3 } → A-01-01 … */
routes.post('/locations/generate', requirePerm('supply:location:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ warehouse_id: z.number(), zones: z.array(z.string()).min(1), aisles: z.number().int().min(1).max(20), levels: z.number().int().min(1).max(10), capacity: z.number().default(200) }));
  const rows: Record<string, unknown>[] = [];
  for (const zone of body.zones) for (let a = 1; a <= body.aisles; a++) for (let l = 1; l <= body.levels; l++) rows.push({ warehouse_id: body.warehouse_id, code: `${zone}-${String(a).padStart(2, '0')}-${String(l).padStart(2, '0')}`, zone: `${zone} 区`, capacity: body.capacity, status: 'active' });
  let created = 0;
  db.tx(() => {
    for (const r of rows) if (!db.get('SELECT 1 FROM locations WHERE warehouse_id = ? AND code = ?', r.warehouse_id, r.code)) {
      db.insert('locations', r);
      created++;
    }
  });
  return ok(c, { created, total: rows.length });
});

// ── stock queries ────────────────────────────────────────────────────────

const STOCK_SELECT = `SELECT s.*, k.sku, k.name AS sku_name, k.unit_cost, k.weight_g, p.name AS product_name, p.spu, c.name AS category_name, w.name AS warehouse_name, w.code AS warehouse_code, w.type AS warehouse_type, w.country AS warehouse_country
  FROM stock s JOIN skus k ON k.id = s.sku_id JOIN products p ON p.id = k.product_id LEFT JOIN categories c ON c.id = p.category_id JOIN warehouses w ON w.id = s.warehouse_id`;

const stockQuery = z.object({ keyword: z.string().optional(), warehouse_id: z.coerce.number().optional(), warehouse_type: z.string().optional(), category_id: z.coerce.number().optional(), only_stock: z.string().optional(), low: z.string().optional(), cost_method: z.enum(['fifo', 'moving_avg', 'month_avg']).optional() });

function stockWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, stockQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(k.sku LIKE ? OR k.name LIKE ? OR p.spu LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.warehouse_id) parts.push('s.warehouse_id = ?'), params.push(q.warehouse_id);
  if (q.warehouse_type) parts.push('w.type = ?'), params.push(q.warehouse_type);
  if (q.category_id) parts.push('p.category_id = ?'), params.push(q.category_id);
  if (q.only_stock !== '0') parts.push('(s.available + s.locked + s.damaged) > 0');
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

/** 近 30 天销量（按 SKU，来自各站点 listing 日度销量） */
function demandMap(db: AppEnv['Variables']['db']): Map<number, number> {
  const rows = db.all<{ sku_id: number; units: number }>("SELECT l.sku_id, SUM(d.units_ordered) AS units FROM listing_daily_stats d JOIN listings l ON l.id = d.listing_id WHERE d.date >= date('now','-29 day') GROUP BY l.sku_id");
  return new Map(rows.map((r) => [r.sku_id, Number(r.units) / 30]));
}

routes.get('/stock', requirePerm('supply:stock:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-available'] });
  const q = parseQuery(c, stockQuery);
  const where = stockWhere(c);
  const method = q.cost_method ?? 'fifo';
  const values = new Map(valuation(db, method).map((v) => [`${v.sku_id}|${v.warehouse_id}`, v]));
  const demand = demandMap(db);
  const decorate = (r: Record<string, unknown>) => {
    const v = values.get(`${r.sku_id}|${r.warehouse_id}`);
    const daily = demand.get(r.sku_id as number) ?? 0;
    const available = Number(r.available);
    return { ...r, value: v?.value ?? 0, unit_cost_valued: v?.unit_cost ?? Number(r.unit_cost), age_days: v?.age_days ?? null, daily_sales: Math.round(daily * 100) / 100, days_of_cover: daily > 0 ? Math.round(available / daily) : null };
  };
  if (c.req.query('export')) {
    const rows = db.all(`${STOCK_SELECT}${where.sql} ORDER BY s.warehouse_id, s.sku_id`, ...where.params).map(decorate);
    return exportData(c, { filename: 'stock', columns: ['warehouse_name', 'sku', 'sku_name', 'category_name', 'available', 'reserved', 'locked', 'damaged', 'unit_cost_valued', 'value', 'age_days', 'daily_sales', 'days_of_cover'], labels: ['仓库', 'SKU', '名称', '分类', '可用', '占用', '质检中', '残次', '单位成本(CNY)', '货值(CNY)', '库龄(天)', '日均销量', '可售天数'], rows });
  }
  const sortMap: Record<string, string> = { value: 's.available', unit_cost_valued: 's.available', age_days: 's.available', days_of_cover: 's.available', sku: 'k.sku', warehouse_name: 'w.name', product_name: 'p.name' };
  const order = sort.filter((s) => !sortMap[s.replace(/^-/, '')] || sortMap[s.replace(/^-/, '')] !== 's.available').map((s) => `${sortMap[s.replace(/^-/, '')] ?? `s.${s.replace(/^-/, '')}`} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM stock s JOIN skus k ON k.id = s.sku_id JOIN products p ON p.id = k.product_id JOIN warehouses w ON w.id = s.warehouse_id${where.sql}`, ...where.params)!.n;
  const items = db.all(`${STOCK_SELECT}${where.sql} ORDER BY ${order.length ? order.join(', ') : 's.available DESC'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize).map(decorate);
  const all = db.all(`${STOCK_SELECT}${where.sql}`, ...where.params);
  const summary = {
    sku_warehouse_rows: all.length,
    qty: all.reduce((a, r) => a + Number(r.available), 0),
    locked: all.reduce((a, r) => a + Number(r.locked), 0),
    damaged: all.reduce((a, r) => a + Number(r.damaged), 0),
    value: all.reduce((a, r) => a + (values.get(`${r.sku_id}|${r.warehouse_id}`)?.value ?? 0), 0),
    low: all.filter((r) => { const d = demand.get(r.sku_id as number) ?? 0; return d > 0 && Number(r.available) / d < 15; }).length,
  };
  return paged(c, { items, total, page, pageSize }, { summary, cost_method: method });
});

/** FBA 库存视图：按 Listing 最新日度库存汇总到 SKU。 */
routes.get('/stock/fba', requirePerm('supply:stock:read'), (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), store_id: z.coerce.number().optional(), only_stock: z.string().optional() }));
  const parts: string[] = ["d.date = (SELECT MAX(date) FROM listing_daily_stats)"];
  const params: unknown[] = [];
  if (q.store_id) parts.push('l.store_id = ?'), params.push(q.store_id);
  if (q.keyword) parts.push('(l.msku LIKE ? OR l.title LIKE ? OR l.asin LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.only_stock !== '0') parts.push('(d.fba_available + d.fba_inbound) > 0');
  const rows: Array<Record<string, unknown> & { daily_sales: number; days_of_cover: number | null }> = db.all<Record<string, unknown>>(
    `SELECT l.id AS listing_id, l.store_id, st.name AS store_name, st.marketplace, l.msku, l.asin, l.title, l.sku_id, k.name AS sku_name, d.fba_available, d.fba_inbound, d.units_ordered,
       (SELECT SUM(x.units_ordered) FROM listing_daily_stats x WHERE x.listing_id = l.id AND x.date >= date('now','-29 day')) / 30.0 AS daily_sales
     FROM listing_daily_stats d JOIN listings l ON l.id = d.listing_id JOIN stores st ON st.id = l.store_id JOIN skus k ON k.id = l.sku_id WHERE ${parts.join(' AND ')} ORDER BY d.fba_available`,
    ...params,
  ).map((r) => ({ ...r, daily_sales: Math.round(Number(r.daily_sales) * 100) / 100, days_of_cover: Number(r.daily_sales) > 0 ? Math.round(Number(r.fba_available) / Number(r.daily_sales)) : null }));
  return ok(c, { items: rows, total: rows.length, summary: { listings: rows.length, available: rows.reduce((a, r) => a + Number(r.fba_available), 0), inbound: rows.reduce((a, r) => a + Number(r.fba_inbound), 0), low: rows.filter((r) => r.days_of_cover !== null && r.days_of_cover < 15).length, out: rows.filter((r) => Number(r.fba_available) <= 0).length } });
});

routes.get('/movements', requirePerm('supply:stock:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-occurred_at'] });
  const q = parseQuery(c, z.object({ sku_id: z.coerce.number().optional(), warehouse_id: z.coerce.number().optional(), type: z.string().optional(), from: z.string().optional(), to: z.string().optional(), keyword: z.string().optional() }));
  const where: CondList = [];
  if (q.sku_id) where.push({ field: 'sku_id', value: q.sku_id });
  if (q.warehouse_id) where.push({ field: 'warehouse_id', value: q.warehouse_id });
  if (q.type) where.push({ field: 'type', value: q.type });
  if (q.from) where.push({ field: 'occurred_at', op: 'gte', value: `${q.from}T00:00:00` });
  if (q.to) where.push({ field: 'occurred_at', op: 'lte', value: `${q.to}T23:59:59` });
  if (q.keyword) where.push({ or: [{ field: 'ref_id', op: 'like', value: `%${q.keyword}%` }, { field: 'remark', op: 'like', value: `%${q.keyword}%` }, { field: 'lot_id', op: 'like', value: `%${q.keyword}%` }] });
  const decorate = (m: Record<string, unknown>) => ({ ...m, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', m.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', m.sku_id)?.name, warehouse_name: db.get<{ name: string }>('SELECT name FROM warehouses WHERE id = ?', m.warehouse_id)?.name, operator: db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', m.created_by)?.name });
  if (c.req.query('export')) return exportData(c, { filename: 'stock-movements', columns: ['occurred_at', 'sku', 'sku_name', 'warehouse_name', 'type', 'qty', 'balance_after', 'unit_cost', 'ref_type', 'ref_id', 'operator', 'remark'], labels: ['时间', 'SKU', '名称', '仓库', '类型', '数量', '结存', '单位成本', '单据类型', '单据号', '操作人', '备注'], rows: db.all(`SELECT * FROM stock_movements${where.length ? ` WHERE ${db.buildWhere('stock_movements', where, [])}` : ''} ORDER BY occurred_at DESC LIMIT 50000`).map(decorate) });
  const result = db.paginate('stock_movements', page, pageSize, { where, orderBy: sort });
  return paged(c, { ...result, items: result.items.map(decorate) });
});

routes.get('/lots', requirePerm('supply:stock:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-received_at'] });
  const q = parseQuery(c, z.object({ sku_id: z.coerce.number().optional(), warehouse_id: z.coerce.number().optional(), only_active: z.string().optional(), keyword: z.string().optional() }));
  const where: CondList = [];
  if (q.sku_id) where.push({ field: 'sku_id', value: q.sku_id });
  if (q.warehouse_id) where.push({ field: 'warehouse_id', value: q.warehouse_id });
  if (q.only_active !== '0') where.push({ field: 'qty', op: 'gt', value: 0 });
  if (q.keyword) where.push({ field: 'lot_no', op: 'like', value: `%${q.keyword}%` });
  const result = db.paginate('stock_lots', page, pageSize, { where, orderBy: sort });
  const items = result.items.map((l) => ({ ...l, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', l.sku_id)?.sku, warehouse_name: db.get<{ name: string }>('SELECT name FROM warehouses WHERE id = ?', l.warehouse_id)?.name, age_days: Math.floor((Date.now() - new Date(l.received_at).getTime()) / 86400000) }));
  return paged(c, { ...result, items });
});

routes.get('/stock/:skuId/:warehouseId', requirePerm('supply:stock:read'), (c) => {
  const db = c.get('db');
  const skuId = idParam(c, 'skuId');
  const warehouseId = idParam(c, 'warehouseId');
  return ok(c, {
    stock: getStock(db, skuId, warehouseId),
    lots: getLots(db, skuId, warehouseId),
    ages: ageBuckets(db, skuId, warehouseId),
    movements: db.all('SELECT * FROM stock_movements WHERE sku_id = ? AND warehouse_id = ? ORDER BY occurred_at DESC LIMIT 50', skuId, warehouseId),
  });
});

// ── stock documents ──────────────────────────────────────────────────────

interface Item {
  sku_id: number;
  qty: number;
  unit_cost?: number;
  lot_no?: string;
  system_qty?: number;
  counted_qty?: number;
  reason?: string;
}

interface DocDef {
  table: string;
  noKey: string;
  prefix: string;
  approval: string | null;
  /** movements executed when the document is posted */
  post: (db: AppEnv['Variables']['db'], doc: Record<string, unknown>, user: AuthUser) => void;
}

const itemSchema = z.object({ sku_id: z.number(), qty: z.number(), unit_cost: z.number().min(0).optional(), lot_no: z.string().optional(), system_qty: z.number().optional(), counted_qty: z.number().optional(), reason: z.string().optional() });

type DocItem = Item & Record<string, unknown>;
const itemsOf = (doc: Record<string, unknown>): DocItem[] => maybeJson<DocItem[]>(doc.items, []);

const DOCS: Record<string, DocDef> = {
  'stock-in': {
    table: 'stock_in_orders',
    noKey: 'stock_in',
    prefix: 'RK',
    approval: 'stock_in_order',
    post: (db, doc, user) => {
      const at = new Date().toISOString();
      postMovements(db, itemsOf(doc).map((it) => ({ sku_id: it.sku_id, warehouse_id: doc.warehouse_id as number, qty: it.qty, type: 'other_in', ref_type: 'stock_in_order', ref_id: doc.id as number, unit_cost: it.unit_cost, lot_no: it.lot_no, occurred_at: at, created_by: user.id, remark: `入库单 ${doc.doc_no}` })));
    },
  },
  'stock-out': {
    table: 'stock_out_orders',
    noKey: 'stock_out',
    prefix: 'CK',
    approval: 'stock_out_order',
    post: (db, doc, user) => {
      const at = new Date().toISOString();
      postMovements(db, itemsOf(doc).map((it) => ({ sku_id: it.sku_id, warehouse_id: doc.warehouse_id as number, qty: -it.qty, type: 'other_out', ref_type: 'stock_out_order', ref_id: doc.id as number, occurred_at: at, created_by: user.id, remark: `出库单 ${doc.doc_no}` })));
    },
  },
  adjustment: {
    table: 'adjustment_orders',
    noKey: 'adjustment',
    prefix: 'TZ',
    approval: 'adjustment_order',
    post: (db, doc, user) => {
      const at = new Date().toISOString();
      postMovements(db, itemsOf(doc).map((it) => ({ sku_id: it.sku_id, warehouse_id: doc.warehouse_id as number, qty: it.qty, type: 'adjust', ref_type: 'adjustment_order', ref_id: doc.id as number, occurred_at: at, created_by: user.id, remark: `调整单 ${doc.doc_no}${it.reason ? `：${it.reason}` : ''}` })));
    },
  },
  transfer: {
    table: 'transfer_orders',
    noKey: 'transfer',
    prefix: 'DB',
    approval: 'transfer_order',
    post: () => undefined,
  },
};

for (const key of ['stock-in', 'stock-out', 'adjustment'] as const) {
  const def = DOCS[key]!;
  if (def.approval) {
    onApprovalFinal(def.approval, ({ db, instance, approved }) => {
      if (!approved || !instance.doc_id) return;
      const doc = db.findById<Record<string, unknown>>(def.table, instance.doc_id);
      if (!doc) return;
      def.post(db, doc, { id: instance.initiator_id ?? 0 } as AuthUser);
      db.update(def.table, instance.doc_id, { status: 'posted', posted_at: new Date().toISOString() });
    });
  }
}

onApprovalFinal('transfer_order', ({ db, instance, approved }) => {
  if (!instance.doc_id) return;
  db.update('transfer_orders', instance.doc_id, { status: approved ? 'approved' : 'rejected' });
});

const DOC_SELECT: Record<string, string> = {
  'stock_in_orders': `SELECT d.*, w.name AS warehouse_name, u.name AS creator_name FROM stock_in_orders d JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN users u ON u.id = d.created_by`,
  'stock_out_orders': `SELECT d.*, w.name AS warehouse_name, u.name AS creator_name FROM stock_out_orders d JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN users u ON u.id = d.created_by`,
  adjustment_orders: `SELECT d.*, w.name AS warehouse_name, u.name AS creator_name FROM adjustment_orders d JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN users u ON u.id = d.created_by`,
  transfer_orders: `SELECT d.*, f.name AS warehouse_name, t.name AS to_warehouse_name, u.name AS creator_name FROM transfer_orders d JOIN warehouses f ON f.id = d.from_warehouse_id JOIN warehouses t ON t.id = d.to_warehouse_id LEFT JOIN users u ON u.id = d.created_by`,
};

function docList(c: AppContext, key: 'stock-in' | 'stock-out' | 'adjustment' | 'transfer') {
  const db = c.get('db');
  const def = DOCS[key]!;
  const { page, pageSize } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), warehouse_id: z.coerce.number().optional(), from: z.string().optional(), to: z.string().optional(), category: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(d.doc_no LIKE ? OR d.reason LIKE ? OR d.notes LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.status) parts.push('d.status = ?'), params.push(q.status);
  if (q.category) parts.push('d.category = ?'), params.push(q.category);
  if (q.warehouse_id) parts.push(key === 'transfer' ? '(d.from_warehouse_id = ? OR d.to_warehouse_id = ?)' : 'd.warehouse_id = ?'), params.push(q.warehouse_id, ...(key === 'transfer' ? [q.warehouse_id] : []));
  if (q.from) parts.push('d.created_at >= ?'), params.push(`${q.from}T00:00:00`);
  if (q.to) parts.push('d.created_at <= ?'), params.push(`${q.to}T23:59:59`);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const decorate = (d: Record<string, unknown>) => {
    const items = itemsOf(d).map((it) => ({ ...it, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', it.sku_id)?.name }));
    return { ...d, items, total_qty: items.reduce((a, i) => a + Math.abs(Number(i.qty ?? i.counted_qty ?? 0)), 0), total_cost: items.reduce((a, i) => a + Math.abs(Number(i.qty ?? 0)) * Number(i.unit_cost ?? db.get<{ unit_cost: number }>('SELECT unit_cost FROM skus WHERE id = ?', i.sku_id)?.unit_cost ?? 0), 0) };
  };
  if (c.req.query('export')) {
    const flat = db.all(`${DOC_SELECT[def.table]}${where} ORDER BY d.id DESC`, ...params).flatMap((d) => itemsOf(decorate(d)).map((it) => ({ doc_no: d.doc_no, status: d.status, warehouse_name: d.warehouse_name, to_warehouse_name: d.to_warehouse_name, category: d.category, sku: it.sku, sku_name: it.sku_name, qty: it.qty, unit_cost: it.unit_cost, reason: it.reason ?? d.reason, created_at: d.created_at, notes: d.notes })));
    return exportData(c, { filename: def.table, columns: ['doc_no', 'status', 'warehouse_name', 'to_warehouse_name', 'category', 'sku', 'sku_name', 'qty', 'unit_cost', 'reason', 'created_at', 'notes'], labels: ['单号', '状态', '仓库', '调入仓', '类别', 'SKU', '名称', '数量', '单位成本', '原因', '创建时间', '备注'], rows: flat });
  }
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${def.table} d${where}`, ...params)!.n;
  const items = db.all(`${DOC_SELECT[def.table]}${where} ORDER BY d.id DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize).map(decorate);
  const counts = db.all<{ status: string; n: number }>(`SELECT status, COUNT(*) AS n FROM ${def.table} GROUP BY status`);
  return paged(c, { items, total, page, pageSize }, { summary: Object.fromEntries(counts.map((r) => [r.status, r.n])) });
}

for (const [key, path] of [['stock-in', 'stock-in-orders'], ['stock-out', 'stock-out-orders'], ['adjustment', 'adjustment-orders'], ['transfer', 'transfer-orders']] as const) {
  const perm = key === 'transfer' || key === 'adjustment' ? 'supply:stock_doc' : 'supply:stock_doc';
  routes.get(`/${path}`, requirePerm(`${perm}:read`), (c) => docList(c, key));
  routes.get(`/${path}/:id`, requirePerm(`${perm}:read`), (c) => {
    const db = c.get('db');
    const def = DOCS[key]!;
    const row = db.get<Record<string, unknown>>(`${DOC_SELECT[def.table]} WHERE d.id = ?`, idParam(c));
    if (!row) throw notFound('单据不存在');
    const items = itemsOf(row).map((it) => ({ ...it, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', it.sku_id)?.name, available: db.get<{ available: number }>('SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = ?', it.sku_id, key === 'transfer' ? row.from_warehouse_id : row.warehouse_id)?.available ?? 0 }));
    const approval = latestForDoc(db, def.table, row.id as number);
    const movements = db.all("SELECT m.*, w.name AS warehouse_name FROM stock_movements m JOIN warehouses w ON w.id = m.warehouse_id WHERE m.ref_type = ? AND m.ref_id = ? ORDER BY m.id", def.table, String(row.id));
    return ok(c, { ...row, items, approval, movements });
  });
}

const docBody = z.object({
  warehouse_id: z.number().optional(),
  from_warehouse_id: z.number().optional(),
  to_warehouse_id: z.number().optional(),
  category: z.string().optional(),
  reason: z.string().optional(),
  notes: z.string().optional(),
  items: z.array(itemSchema).min(1),
});

function validateItems(db: AppEnv['Variables']['db'], doc: Record<string, unknown>, key: string): void {
  const ids=itemsOf(doc).map(it=>it.sku_id);
  if(!ids.length||new Set(ids).size!==ids.length) throw badRequest('商品明细不能为空或包含重复 SKU');
  if(key==='transfer'){
    if(doc.from_warehouse_id===doc.to_warehouse_id) throw badRequest('调出仓与调入仓不能相同');
    warehouseOf(db,doc.from_warehouse_id as number);
    warehouseOf(db,doc.to_warehouse_id as number);
  } else warehouseOf(db,doc.warehouse_id as number);
  for (const it of itemsOf(doc)) {
    if (!db.findById('skus', it.sku_id)) throw badRequest(`SKU#${it.sku_id} 不存在`);
    if (key !== 'adjustment' && key !== 'stocktaking' && (!it.qty || it.qty <= 0)) throw badRequest('数量必须大于 0');
    if (key === 'adjustment' && !it.qty) throw badRequest('调整数量不能为 0');
    if ((key === 'stock-out' || key === 'transfer') && (it.qty ?? 0) > 0) {
      const wh = key === 'transfer' ? doc.from_warehouse_id : doc.warehouse_id;
      const s = getStock(db, it.sku_id, wh as number);
      if (s.available - s.reserved < it.qty!) throw badRequest(`库存不足：${db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)?.sku} 可用 ${s.available - s.reserved}，需要 ${it.qty}`);
    }
  }
}

for (const [key, path] of [['stock-in', 'stock-in-orders'], ['stock-out', 'stock-out-orders'], ['adjustment', 'adjustment-orders'], ['transfer', 'transfer-orders']] as const) {
  const perm = 'supply:stock_doc';
  const def = DOCS[key]!;
  routes.post(`/${path}`, requirePerm(`${perm}:write`), async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const body = await parseBody(c, docBody);
    const docNo = nextNo(db, def.noKey, def.prefix);
    const payload: Record<string, unknown> = { doc_no: docNo, status: 'draft', category: body.category ?? 'other', reason: body.reason ?? null, notes: body.notes ?? null, items: body.items, created_by: user.id };
    if (key === 'transfer') payload.from_warehouse_id = body.from_warehouse_id, payload.to_warehouse_id = body.to_warehouse_id;
    else payload.warehouse_id = body.warehouse_id;
    if ((key === 'transfer' ? !body.to_warehouse_id || !body.from_warehouse_id : !body.warehouse_id)) throw badRequest('请选择仓库');
    if (key === 'transfer' && body.from_warehouse_id === body.to_warehouse_id) throw badRequest('调出仓与调入仓不能相同');
    validateItems(db, payload, key);
    const row = db.insert<{ id: number }>(def.table, payload);
    return ok(c, db.get(`${DOC_SELECT[def.table]} WHERE d.id = ?`, row.id), 201);
  });

  routes.put(`/${path}/:id`, requirePerm(`${perm}:write`), async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const doc = db.findById<Record<string, unknown>>(def.table, id);
    if (!doc) throw notFound('单据不存在');
    if (!['draft', 'rejected'].includes(String(doc.status))) throw badRequest('只有草稿 / 已驳回的单据可以修改');
    const body = await parseBody(c, docBody.partial());
    validateItems(db,{...doc,...body},key);
    db.update(def.table, id, { ...body, status: 'draft' });
    return ok(c, db.get(`${DOC_SELECT[def.table]} WHERE d.id = ?`, id));
  });

  routes.delete(`/${path}/:id`, requirePerm(`${perm}:write`), (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const doc = db.findById<{ status: string }>(def.table, id);
    if (!doc) throw notFound('单据不存在');
    if (!['draft', 'cancelled', 'rejected'].includes(doc.status)) throw badRequest('只有草稿 / 已取消的单据可以删除');
    db.delete(def.table, id);
    return ok(c, null);
  });

  /** 提交：有审批流 → pending_approval；否则直接过账（调拨：approved 待发货） */
  routes.post(`/${path}/:id/submit`, requirePerm(`${perm}:write`), (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = idParam(c);
    const doc = db.findById<Record<string, unknown>>(def.table, id);
    if (!doc) throw notFound('单据不存在');
    if (!['draft', 'rejected'].includes(String(doc.status))) throw badRequest('只有草稿 / 已驳回的单据可以提交');
    validateItems(db, doc, key);
    const instanceId = submitApproval(db, user, { docType: def.approval!, docTable: def.table, docId: id, docNo: String(doc.doc_no), title: `${docName(key)} ${doc.doc_no}`, summary: { warehouse: doc.warehouse_name ?? doc.from_warehouse_id, items: itemsOf(doc).length, qty: itemsOf(doc).reduce((a, i) => a + Math.abs(Number(i.qty ?? 0)), 0) } });
    if (instanceId) {
      db.update(def.table, id, { status: 'pending_approval', approval_id: instanceId });
      return ok(c, { status: 'pending_approval', approval_id: instanceId });
    }
    if (key === 'transfer') {
      db.update(def.table, id, { status: 'approved', approved_at: new Date().toISOString() });
      return ok(c, { status: 'approved' });
    }
    def.post(db, { ...doc, id }, user);
    db.update(def.table, id, { status: 'posted', posted_at: new Date().toISOString() });
    return ok(c, { status: 'posted' });
  });

  routes.post(`/${path}/:id/cancel`, requirePerm(`${perm}:write`), (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const doc = db.findById<Record<string, unknown>>(def.table, id);
    if (!doc) throw notFound('单据不存在');
    if (!['draft', 'pending_approval', 'approved', 'rejected'].includes(String(doc.status))) throw badRequest(`状态为 ${doc.status} 的单据不能取消`);
    if (doc.approval_id) db.run("UPDATE approval_instances SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'pending'", new Date().toISOString(), doc.approval_id);
    db.update(def.table, id, { status: 'cancelled' });
    return ok(c, { status: 'cancelled' });
  });
}

function docName(key: string): string {
  return { 'stock-in': '其他入库单', 'stock-out': '其他出库单', adjustment: '库存调整单', transfer: '调拨单' }[key] ?? '单据';
}

/** 调拨发货：调出仓 transfer_out（同时占用调入仓在途） */
routes.post('/transfer-orders/:id/ship', requirePerm('supply:stock_doc:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const doc = db.findById<Record<string, unknown>>('transfer_orders', id);
  if (!doc) throw notFound('调拨单不存在');
  if (doc.status !== 'approved') throw badRequest('只有已审批的调拨单可以发货');
  validateItems(db, doc, 'transfer');
  const body = await parseBody(c, z.object({ tracking_no: z.string().optional() }).optional());
  const at = new Date().toISOString();
  return db.tx(()=>{
  const items=itemsOf(doc);
  const costs=postMovements(db, items.flatMap((it) => [
    { sku_id: it.sku_id, warehouse_id: doc.from_warehouse_id as number, qty: -it.qty, type: 'transfer_out', ref_type: 'transfer_orders', ref_id: id, occurred_at: at, created_by: user.id, remark: `调拨单 ${doc.doc_no}` },
  ]));
  for (const it of items) db.run('INSERT INTO stock (sku_id,warehouse_id,in_transit) VALUES (?,?,?) ON CONFLICT(sku_id,warehouse_id) DO UPDATE SET in_transit=in_transit+excluded.in_transit',it.sku_id,doc.to_warehouse_id,it.qty);
  db.update('transfer_orders', id, { status: 'in_transit', shipped_at: at, tracking_no: body?.tracking_no ?? null,items:items.map((it,i)=>({...it,unit_cost:costs[i]!.cost/it.qty,received_qty:0})) });
  return ok(c, { status: 'in_transit' });
  });
});

/** 调拨签收：调入仓 transfer_in */
routes.post('/transfer-orders/:id/receive', requirePerm('supply:stock_doc:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const doc = db.findById<Record<string, unknown>>('transfer_orders', id);
  if (!doc) throw notFound('调拨单不存在');
  if (doc.status !== 'in_transit') throw badRequest('只有运输中的调拨单可以签收');
  const body = await parseBody(c, z.object({ received: z.array(z.object({ sku_id: z.number(), qty: z.number().positive() })).optional() }).optional());
  const items=itemsOf(doc) as Array<DocItem & {received_qty?:number}>;
  const lines=body?.received ?? items.map(it=>({sku_id:it.sku_id,qty:it.qty-(it.received_qty??0)})).filter(it=>it.qty>0);
  if(!lines.length || new Set(lines.map(it=>it.sku_id)).size!==lines.length) throw badRequest('收货明细不能为空或包含重复 SKU');
  for(const line of lines){
    const it=items.find(it=>it.sku_id===line.sku_id);
    if(!it || line.qty>it.qty-(it.received_qty??0)) throw badRequest('收货明细含无关 SKU 或超过剩余在途数量');
  }
  const received = new Map(lines.map(r=>[r.sku_id,r.qty]));
  const at = new Date().toISOString();
  return db.tx(()=>{
  postMovements(db, items.filter(it=>received.has(it.sku_id)).map((it) => ({ sku_id: it.sku_id, warehouse_id: doc.to_warehouse_id as number, qty: received.get(it.sku_id)!, type: 'transfer_in', ref_type: 'transfer_orders', ref_id: id, unit_cost: it.unit_cost, occurred_at: at, created_by: user.id, remark: `调拨单 ${doc.doc_no}` })));
  for (const line of lines) db.run('UPDATE stock SET in_transit = MAX(0, in_transit - ?) WHERE sku_id = ? AND warehouse_id = ?', line.qty, line.sku_id, doc.to_warehouse_id);
  const updated=items.map(it=>({...it,received_qty:(it.received_qty??0)+(received.get(it.sku_id)??0)}));
  const status=updated.every(it=>it.received_qty>=it.qty)?'received':'in_transit';
  db.update('transfer_orders', id, { status, received_at: status==='received'?at:null,items:updated });
  return ok(c, { status });
  });
});

// ── stocktaking ──────────────────────────────────────────────────────────

const STOCKTAKE_SELECT = `SELECT t.*, w.name AS warehouse_name, u.name AS counter_name FROM stocktaking_orders t JOIN warehouses w ON w.id = t.warehouse_id LEFT JOIN users u ON u.id = t.counted_by`;

/** decode items and attach sku labels */
function takeOut(db: AppEnv['Variables']['db'], row: Record<string, unknown>): Record<string, unknown> {
  const items = maybeJson<DocItem[]>(row.items, []);
  return { ...row, items: items.map((it) => ({ ...it, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', it.sku_id)?.name })) };
}

routes.get('/stocktaking-orders', requirePerm('supply:stock_doc:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), warehouse_id: z.coerce.number().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('t.doc_no LIKE ?'), params.push(`%${q.keyword}%`);
  if (q.status) parts.push('t.status = ?'), params.push(q.status);
  if (q.warehouse_id) parts.push('t.warehouse_id = ?'), params.push(q.warehouse_id);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM stocktaking_orders t${where}`, ...params)!.n;
  const items = db.all(`${STOCKTAKE_SELECT}${where} ORDER BY t.id DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize).map((t) => takeOut(db, t));
  const counts = db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM stocktaking_orders GROUP BY status');
  return paged(c, { items, total, page, pageSize }, { summary: Object.fromEntries(counts.map((r) => [r.status, r.n])) });
});

/** 创建盘点单：锁定系统数量；scope = all（仓库全部有库存 SKU）或指定 SKU */
routes.post('/stocktaking-orders', requirePerm('supply:stock_doc:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, z.object({ warehouse_id: z.number(), sku_ids: z.array(z.number()).optional(), notes: z.string().optional() }));
  type StockLine = { sku_id: number; available: number; locked: number; damaged: number };
  const stocks: StockLine[] = body.sku_ids?.length
    ? body.sku_ids.flatMap((id) => db.get<StockLine>('SELECT sku_id, available, locked, damaged FROM stock WHERE sku_id = ? AND warehouse_id = ?', id, body.warehouse_id) ?? [])
    : db.all<StockLine>('SELECT sku_id, available, locked, damaged FROM stock WHERE warehouse_id = ? AND available + locked + damaged > 0', body.warehouse_id);
  if (!stocks.length) throw badRequest('该仓库没有可盘点的库存');
  const items = stocks.map((s) => ({ sku_id: s.sku_id, system_qty: s.available + s.locked + s.damaged, counted_qty: null, snapshot_movement_id: db.get<{id:number}>('SELECT COALESCE(MAX(id),0) AS id FROM stock_movements WHERE sku_id = ? AND warehouse_id = ?',s.sku_id,body.warehouse_id)!.id }));
  const row = db.insert<{ id: number }>('stocktaking_orders', { doc_no: nextNo(db, 'stocktaking', 'PD'), warehouse_id: body.warehouse_id, status: 'pending', items, notes: body.notes ?? null, total_items: items.length });
  return ok(c, takeOut(db, db.get<Record<string, unknown>>(`${STOCKTAKE_SELECT} WHERE t.id = ?`, row.id)!), 201);
});

routes.put('/stocktaking-orders/:id', requirePerm('supply:stock_doc:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const doc = db.findById<Record<string, unknown>>('stocktaking_orders', id);
  if (!doc) throw notFound('盘点单不存在');
  if (!['pending','counting'].includes(String(doc.status))) throw badRequest('已完成或已取消的盘点单不能修改');
  const body = await parseBody(c, z.object({ counted: z.array(z.object({ sku_id: z.number(), counted_qty: z.number().min(0) })), notes: z.string().optional() }));
  const known = new Set(itemsOf(doc).map(it => it.sku_id));
  if (new Set(body.counted.map(it => it.sku_id)).size !== body.counted.length || body.counted.some(it=>!known.has(it.sku_id))) throw badRequest('盘点商品重复或不属于该盘点单');
  const counted = new Map(body.counted.map((x) => [x.sku_id, x.counted_qty]));
  const items = itemsOf(doc).map((it) => ({ ...it, counted_qty: counted.has(it.sku_id) ? counted.get(it.sku_id)! : it.counted_qty }));
  const diffs = items.filter((it) => it.counted_qty !== null && it.counted_qty !== it.system_qty);
  db.update('stocktaking_orders', id, { items, status: 'counting', started_at: new Date().toISOString(), counted_by: c.get('user').id, diff_items: diffs.length, diff_rate: items.length ? diffs.length / items.length : 0, notes: body.notes ?? doc.notes });
  return ok(c, takeOut(db, db.get<Record<string, unknown>>(`${STOCKTAKE_SELECT} WHERE t.id = ?`, id)!));
});

/** 完成盘点：按差异过账 count_gain / count_loss */
routes.post('/stocktaking-orders/:id/complete', requirePerm('supply:stock_doc:write'), (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const doc = db.findById<Record<string, unknown>>('stocktaking_orders', id);
  if (!doc) throw notFound('盘点单不存在');
  if (!['pending', 'counting'].includes(String(doc.status))) throw badRequest('该盘点单已完成或已取消');
  const items = itemsOf(doc);
  if (items.some((it) => it.counted_qty === null || it.counted_qty === undefined)) throw badRequest('仍有商品未录入实盘数量');
  return db.tx(() => {
    for (const it of items) {
      const current = getStock(db,it.sku_id,doc.warehouse_id as number);
      const latest = db.get<{id:number}>('SELECT COALESCE(MAX(id),0) AS id FROM stock_movements WHERE sku_id = ? AND warehouse_id = ?',it.sku_id,doc.warehouse_id)!.id;
      if (current.available+current.locked+current.damaged !== it.system_qty || (it.snapshot_movement_id !== undefined && it.snapshot_movement_id !== latest)) throw badRequest('盘点快照后库存已有移动，请取消此单并重新盘点');
    }
    const at = new Date().toISOString();
    postMovements(db, items.filter((it) => (it.counted_qty as number) !== it.system_qty).map((it) => ({ sku_id: it.sku_id, warehouse_id: doc.warehouse_id as number, qty: (it.counted_qty as number) - (it.system_qty as number), type: (it.counted_qty as number) > (it.system_qty as number) ? 'count_gain' : 'count_loss', ref_type: 'stocktaking_orders', ref_id: id, occurred_at: at, created_by: user.id, remark: `盘点单 ${doc.doc_no}：系统 ${it.system_qty} 实盘 ${it.counted_qty}` })));
    db.update('stocktaking_orders', id, { status: 'completed', completed_at: at });
    return ok(c, takeOut(db, db.get<Record<string, unknown>>(`${STOCKTAKE_SELECT} WHERE t.id = ?`, id)!));
  });
});

routes.post('/stocktaking-orders/:id/cancel', requirePerm('supply:stock_doc:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const doc = db.findById<{ status: string }>('stocktaking_orders', id);
  if (!doc) throw notFound('盘点单不存在');
  if (doc.status === 'completed') throw badRequest('已完成的盘点单不能取消');
  db.update('stocktaking_orders', id, { status: 'cancelled' });
  return ok(c, { status: 'cancelled' });
});

// ── quality checks ───────────────────────────────────────────────────────

const QC_SELECT = `SELECT q.*, k.sku, k.name AS sku_name, w.name AS warehouse_name, u.name AS inspector_name FROM quality_checks q JOIN skus k ON k.id = q.sku_id JOIN warehouses w ON w.id = q.warehouse_id LEFT JOIN users u ON u.id = q.inspector_id`;

routes.get('/quality-checks', requirePerm('supply:stock_doc:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), warehouse_id: z.coerce.number().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(k.sku LIKE ? OR k.name LIKE ? OR q.qc_no LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.status) parts.push('q.status = ?'), params.push(q.status);
  if (q.warehouse_id) parts.push('q.warehouse_id = ?'), params.push(q.warehouse_id);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM quality_checks q JOIN skus k ON k.id = q.sku_id JOIN warehouses w ON w.id = q.warehouse_id${where}`, ...params)!.n;
  const items = db.all(`${QC_SELECT}${where} ORDER BY q.id DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  const pending = db.get<{ qty: number }>("SELECT SUM(qty) AS qty FROM quality_checks WHERE status = 'pending'")?.qty ?? 0;
  return paged(c, { items, total, page, pageSize }, { summary: { pending: db.count('quality_checks', { status: 'pending' }), pending_qty: pending, pass_rate: passRate(db) } });
});

function passRate(db: AppEnv['Variables']['db']): number | null {
  const r = db.get<{ p: number; t: number }>("SELECT SUM(passed_qty) AS p, SUM(passed_qty + failed_qty) AS t FROM quality_checks WHERE status IN ('passed','failed')");
  return r && r.t ? Math.round((r.p / r.t) * 1000) / 10 : null;
}

/** 新建质检：把 available 数量转入 locked（质检中）。 */
routes.post('/quality-checks', requirePerm('supply:stock_doc:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, z.object({ warehouse_id: z.number(), sku_id: z.number(), qty: z.number().positive(), source_type: z.string().optional(), source_id: z.number().optional(), notes: z.string().optional() }));
  const s = getStock(db, body.sku_id, body.warehouse_id);
  if (s.available < body.qty) throw badRequest(`可用库存不足（可用 ${s.available}）`);
  const at = new Date().toISOString();
  db.tx(() => {
    const issued=postMovement(db, { sku_id: body.sku_id, warehouse_id: body.warehouse_id, qty: -body.qty, type: 'other_out', ref_type: 'quality_check', ref_id: 0, occurred_at: at, created_by: user.id, remark: '待检' });
    postMovement(db, { sku_id: body.sku_id, warehouse_id: body.warehouse_id, qty: body.qty,unit_cost:issued.cost/body.qty, type: 'other_in', bucket: 'locked', ref_type: 'quality_check', ref_id: 0, occurred_at: at, created_by: user.id, remark: '待检' });
  });
  const row = db.insert<{ id: number }>('quality_checks', { ...body, qc_no: nextNo(db, 'quality_check', 'QC'), status: 'pending', source_type: body.source_type ?? null, source_id: body.source_id ?? null, notes: body.notes ?? null });
  return ok(c, db.get(`${QC_SELECT} WHERE q.id = ?`, row.id), 201);
});

/** 完成质检：合格 → available，不合格 → damaged */
routes.post('/quality-checks/:id/finish', requirePerm('supply:stock_doc:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const qc = db.findById<Record<string, unknown>>('quality_checks', id);
  if (!qc) throw notFound('质检单不存在');
  if (qc.status !== 'pending') throw badRequest('该质检单已处理');
  const body = await parseBody(c, z.object({ failed_qty: z.number().min(0).default(0), notes: z.string().optional() }));
  const passed = Number(qc.qty) - body.failed_qty;
  if (passed < 0) throw badRequest('不合格数量不能大于送检数量');
  const at = new Date().toISOString();
  db.tx(() => {
    const issued=postMovement(db, { sku_id: qc.sku_id as number, warehouse_id: qc.warehouse_id as number, qty: -Number(qc.qty), type: 'other_out', bucket: 'locked', ref_type: 'quality_check', ref_id: id, occurred_at: at, created_by: user.id, remark: '质检完成' });
    if (passed > 0) postMovement(db, { sku_id: qc.sku_id as number, warehouse_id: qc.warehouse_id as number, qty: passed,unit_cost:issued.cost/Number(qc.qty), type: 'other_in', ref_type: 'quality_check', ref_id: id, occurred_at: at, created_by: user.id, remark: '质检合格' });
    if (body.failed_qty > 0) postMovement(db, { sku_id: qc.sku_id as number, warehouse_id: qc.warehouse_id as number, qty: body.failed_qty,unit_cost:issued.cost/Number(qc.qty), type: 'damage_in', bucket: 'damaged', ref_type: 'quality_check', ref_id: id, occurred_at: at, created_by: user.id, remark: '质检不合格' });
    if(qc.source_type==='purchase_order_item'&&qc.source_id){
      const item=db.findById<{received_qty:number;qualified_qty:number;defective_qty:number}>('purchase_order_items',qc.source_id as number);
      if(!item || item.qualified_qty+item.defective_qty+Number(qc.qty)>item.received_qty) throw badRequest('采购明细待检数量与质检单不一致');
      db.run('UPDATE purchase_order_items SET qualified_qty=qualified_qty+?,defective_qty=defective_qty+? WHERE id=?',passed,body.failed_qty,qc.source_id);
    }
  });
  db.update('quality_checks', id, { status: body.failed_qty > 0 ? (passed === 0 ? 'failed' : 'partial') : 'passed', passed_qty: passed, failed_qty: body.failed_qty, inspected_at: at, inspector_id: user.id, notes: body.notes ?? qc.notes });
  return ok(c, db.get(`${QC_SELECT} WHERE q.id = ?`, id));
});

// ── scan receiving ───────────────────────────────────────────────────────

/** 扫码收货：按 SKU 编码 / 条码 / MSKU 查找 SKU 并入库（可关联采购单明细）。 */
routes.post('/receive/scan', requirePerm('supply:stock_doc:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, z.object({ warehouse_id: z.number(), code: z.string().min(1), qty: z.number().positive(), quality: z.enum(['passed', 'pending', 'failed']).default('passed'), po_item_id: z.number().optional(), unit_cost: z.number().min(0).optional() }));
  const sku = db.get<{ id: number; sku: string; name: string; unit_cost: number }>('SELECT id, sku, name, unit_cost FROM skus WHERE sku = ? OR barcode = ?', body.code.trim(), body.code.trim()) ?? db.get<{ id: number; sku: string; name: string; unit_cost: number }>('SELECT k.id, k.sku, k.name, k.unit_cost FROM listings l JOIN skus k ON k.id = l.sku_id WHERE l.msku = ? LIMIT 1', body.code.trim());
  if (!sku) throw badRequest(`未找到编码为 ${body.code} 的 SKU`);
  warehouseOf(db, body.warehouse_id);
  let cost = body.unit_cost ?? sku.unit_cost;
  const res = db.tx(() => {
    if(body.po_item_id){
      const item=db.get<{sku_id:number;qty:number;price:number;received_qty:number;warehouse_id:number;status:string}>('SELECT i.sku_id,i.qty,i.price,i.received_qty,p.warehouse_id,p.status FROM purchase_order_items i JOIN purchase_orders p ON p.id=i.po_id WHERE i.id=?',body.po_item_id);
      if(!item || item.sku_id!==sku.id || item.warehouse_id!==body.warehouse_id) throw badRequest('扫码商品或收货仓与采购明细不一致');
      if(!['approved','partially_received'].includes(item.status)) throw badRequest('采购单尚未审批通过或已结束');
      if(body.qty>item.qty-item.received_qty) throw badRequest('扫码收货数量超过采购明细未收数量');
      cost=body.unit_cost??item.price;
    }
    const lot = postMovement(db, { sku_id: sku.id, warehouse_id: body.warehouse_id, qty: body.qty, type: 'purchase_in', ref_type: 'scan_receive', ref_id: body.po_item_id ?? null, unit_cost: cost, bucket: body.quality === 'pending' ? 'locked' : body.quality === 'failed' ? 'damaged' : 'available', created_by: user.id, remark: `扫码收货 ${body.code}` });
    if(body.quality==='pending') db.insert('quality_checks',{qc_no:nextNo(db,'quality_check','QC'),warehouse_id:body.warehouse_id,sku_id:sku.id,qty:body.qty,status:'pending',source_type:body.po_item_id?'purchase_order_item':'scan_receive',source_id:body.po_item_id??null,notes:`扫码收货 ${body.code} 待检`});
    if (body.po_item_id && db.has('purchase_order_items')) {
      const item = db.get<{ id: number; po_id: number; qty: number; received_qty: number; sku_id: number }>('SELECT * FROM purchase_order_items WHERE id = ?', body.po_item_id);
      if (item) {
        db.run('UPDATE purchase_order_items SET received_qty = received_qty + ?, qualified_qty = qualified_qty + ?, defective_qty = defective_qty + ? WHERE id = ?', body.qty, body.quality === 'passed' ? body.qty : 0, body.quality === 'failed' ? body.qty : 0, item.id);
        const agg = db.get<{ total: number; received: number }>('SELECT SUM(qty) AS total, SUM(received_qty) AS received FROM purchase_order_items WHERE po_id = ?', item.po_id)!;
        void agg;
        syncPoStatus(db, item.po_id);
      }
    }
    return lot;
  });
  return ok(c, { sku, lot_id: res.lot_id, balance: res.balance, cost });
});

function syncPoStatus(db: AppEnv['Variables']['db'], poId: number): void {
  const agg = db.get<{ total: number; received: number }>('SELECT SUM(qty) AS total, SUM(received_qty) AS received FROM purchase_order_items WHERE po_id = ?', poId);
  if (!agg || !db.has('purchase_orders')) return;
  db.run("UPDATE purchase_orders SET status = CASE WHEN ? >= ? THEN 'received' ELSE 'partially_received' END WHERE id = ? AND status IN ('approved','partially_received')", agg.received ?? 0, agg.total ?? 0, poId);
}

// ── AWD ──────────────────────────────────────────────────────────────────

const AWD_SELECT = `SELECT a.*, st.name AS store_name FROM awd_tasks a JOIN stores st ON st.id = a.store_id`;
const AWD_FLOW: Record<string, string[]> = { requested: ['processing', 'cancelled'], processing: ['shipped', 'cancelled'], shipped: ['received', 'closed'], received: ['closed'], closed: [], cancelled: [] };

routes.get('/awd-tasks', requirePerm('supply:awd:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), type: z.string().optional(), store_id: z.coerce.number().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(a.task_no LIKE ? OR a.tracking_no LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`);
  if (q.status) parts.push('a.status = ?'), params.push(q.status);
  if (q.type) parts.push('a.type = ?'), params.push(q.type);
  if (q.store_id) parts.push('a.store_id = ?'), params.push(q.store_id);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const decorate = (a: Record<string, unknown>) => ({ ...a, items: itemsOf(a).map((it) => ({ ...it, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)?.sku, sku_name: db.get<{ name: string }>('SELECT name FROM skus WHERE id = ?', it.sku_id)?.name })) });
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM awd_tasks a JOIN stores st ON st.id = a.store_id${where}`, ...params)!.n;
  const items = db.all(`${AWD_SELECT}${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize).map(decorate);
  const awdWh = db.get<{ id: number }>("SELECT id FROM warehouses WHERE type = 'awd' LIMIT 1");
  const awdStock = awdWh ? db.all<{ sku_id: number; available: number }>('SELECT sku_id, available FROM stock WHERE warehouse_id = ? AND available > 0', awdWh.id) : [];
  const demand = demandMap(db);
  const suggestions = awdStock.map((s) => { const d = demand.get(s.sku_id) ?? 0; return { sku_id: s.sku_id, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', s.sku_id)?.sku, available: s.available, daily_sales: Math.round(d * 100) / 100, suggest_qty: d > 0 ? Math.max(0, Math.ceil(d * 45 - s.available)) : 0 }; }).filter((s) => s.suggest_qty > 0);
  return paged(c, { items, total, page, pageSize }, { suggestions, summary: { by_status: Object.fromEntries(db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM awd_tasks GROUP BY status').map((r) => [r.status, r.n])), awd_skus: awdStock.length } });
});

routes.post('/awd-tasks', requirePerm('supply:awd:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ store_id: z.number(), type: z.enum(['inbound', 'outbound']), items: z.array(z.object({ sku_id: z.number(), qty: z.number().positive() })), address: z.string().optional(), notes: z.string().optional() }));
  const row = db.insert<{ id: number }>('awd_tasks', { task_no: nextNo(db, 'awd_task', 'AWD'), store_id: body.store_id, type: body.type, status: 'requested', items: body.items, address: body.address ?? null, requested_at: new Date().toISOString(), notes: body.notes ?? null });
  return ok(c, db.get(`${AWD_SELECT} WHERE a.id = ?`, row.id), 201);
});

routes.put('/awd-tasks/:id/status', requirePerm('supply:awd:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const id = idParam(c);
  const task = db.findById<Record<string, unknown>>('awd_tasks', id);
  if (!task) throw notFound('任务不存在');
  const body = await parseBody(c, z.object({ status: z.string(), tracking_no: z.string().optional() }));
  if (!AWD_FLOW[String(task.status)]?.includes(body.status)) throw badRequest(`任务不能从 ${task.status} 变为 ${body.status}`);
  const at = new Date().toISOString();
  const awdWh = db.get<{ id: number }>("SELECT id FROM warehouses WHERE type = 'awd' ORDER BY id LIMIT 1");
  if (awdWh && task.type === 'inbound' && body.status === 'received') {
    postMovements(db, itemsOf(task).map((it) => ({ sku_id: it.sku_id, warehouse_id: awdWh.id, qty: it.qty, type: 'awd_in', ref_type: 'awd_task', ref_id: id, lot_no: `AWD-${at.slice(0, 10)}-${it.sku_id}`, occurred_at: at, created_by: user.id })));
  }
  if (awdWh && task.type === 'outbound' && body.status === 'shipped') {
    postMovements(db, itemsOf(task).map((it) => ({ sku_id: it.sku_id, warehouse_id: awdWh.id, qty: -it.qty, type: 'awd_out', ref_type: 'awd_task', ref_id: id, occurred_at: at, created_by: user.id })));
  }
  db.update('awd_tasks', id, { status: body.status, tracking_no: body.tracking_no ?? task.tracking_no, completed_at: body.status === 'closed' || body.status === 'received' ? at : null });
  return ok(c, db.get(`${AWD_SELECT} WHERE a.id = ?`, id));
});

// ── inventory report ─────────────────────────────────────────────────────

routes.get('/report', requirePerm('stats:inventory_report:read'), (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ cost_method: z.enum(['fifo', 'moving_avg', 'month_avg']).optional(), group_by: z.enum(['warehouse', 'sku', 'category', 'type']).default('warehouse'), warehouse_id: z.coerce.number().optional(), keyword: z.string().optional() }));
  const method = q.cost_method ?? 'fifo';
  const demand = demandMap(db);
  const values = valuation(db, method);
  const whOf = new Map(db.all<{ id: number; name: string; code: string; type: string; country: string }>('SELECT id, name, code, type, country FROM warehouses').map((w) => [w.id, w]));
  const skuOf = new Map(db.all<{ id: number; sku: string; name: string; spu: string; unit_cost: number; product_id: number; category_id: number | null; category_name: string | null }>('SELECT k.id, k.sku, k.name, k.spu, k.unit_cost, k.product_id, p.category_id, c.name AS category_name FROM skus k JOIN products p ON p.id = k.product_id LEFT JOIN categories c ON c.id = p.category_id').map((k) => [k.id, k]));
  const fbaRows = db.all<{ sku_id: number; available: number; inbound: number }>("SELECT l.sku_id, SUM(d.fba_available) AS available, SUM(d.fba_inbound) AS inbound FROM listing_daily_stats d JOIN listings l ON l.id = d.listing_id WHERE d.date = (SELECT MAX(date) FROM listing_daily_stats) GROUP BY l.sku_id");
  const fba = new Map(fbaRows.map((r) => [r.sku_id, r]));
  const rows = values.map((v) => {
    const w = whOf.get(v.warehouse_id);
    const k = skuOf.get(v.sku_id);
    const d = demand.get(v.sku_id) ?? 0;
    const ages = ageBuckets(db, v.sku_id, v.warehouse_id);
    return { ...v, warehouse: w?.name ?? '', warehouse_code: w?.code ?? '', warehouse_type: w?.type ?? '', country: w?.country ?? '', sku: k?.sku ?? '', sku_name: k?.name ?? '', spu: k?.spu ?? '', category: k?.category_name ?? '', daily_sales: Math.round(d * 100) / 100, turnover_days: d > 0 ? Math.round(v.qty / d) : null, ages: Object.fromEntries(ages.map((a) => [a.label, a.qty])) };
  });
  const groupBy = q.group_by;
  interface Group { key: string | number; name: string; qty: number; value: number; skus: number; daily_sales: number; ages: Record<string, number>; [k: string]: unknown }
  const grouped = new Map<string | number, Group>();
  const ageLabels = ['0-30天', '31-60天', '61-90天', '91-180天', '181-365天', '365天以上'];
  const keyOf = (r: (typeof rows)[number]) => (groupBy === 'warehouse' ? r.warehouse_id : groupBy === 'category' ? r.category : groupBy === 'type' ? r.warehouse_type : r.sku_id);
  const nameOf = (r: (typeof rows)[number]) => (groupBy === 'warehouse' ? r.warehouse : groupBy === 'category' ? r.category : groupBy === 'type' ? warehouseTypeName(r.warehouse_type) : r.sku);
  const filtered = q.keyword ? rows.filter((r) => `${r.warehouse} ${r.sku} ${r.sku_name} ${r.category}`.includes(q.keyword!)) : rows;
  for (const r of filtered) {
    const key = keyOf(r);
    const g = grouped.get(key) ?? { key, name: nameOf(r), qty: 0, value: 0, skus: 0, daily_sales: 0, ages: Object.fromEntries(ageLabels.map((l) => [l, 0])) };
    g.qty += r.qty;
    g.value += r.value;
    g.daily_sales += r.daily_sales;
    g.skus += 1;
    for (const label of ageLabels) g.ages[label] = (g.ages[label] ?? 0) + (r.ages[label] ?? 0);
    if (groupBy === 'sku') Object.assign(g, { sku: r.sku, sku_name: r.sku_name, category: r.category, fba_available: fba.get(r.sku_id)?.available ?? 0, fba_inbound: fba.get(r.sku_id)?.inbound ?? 0, unit_cost: r.unit_cost, age_days: r.age_days, turnover_days: r.turnover_days });
    if (groupBy === 'warehouse') g.country = r.country;
    g.turnover_days = g.daily_sales > 0 ? Math.round(g.qty / g.daily_sales) : null;
    grouped.set(key, g);
  }
  const result = [...grouped.values()].sort((a, b) => b.value - a.value);
  const totals = { qty: result.reduce((a, r) => a + Number(r.qty), 0), value: result.reduce((a, r) => a + Number(r.value), 0), skus: new Set(rows.map((r) => r.sku_id)).size, fba_qty: fbaRows.reduce((a, r) => a + r.available, 0), fba_inbound: fbaRows.reduce((a, r) => a + r.inbound, 0), aged_90: rows.reduce((a, r) => a + (r.ages['91-180天'] ?? 0) + (r.ages['181-365天'] ?? 0) + (r.ages['365天以上'] ?? 0), 0), aged_365: rows.reduce((a, r) => a + (r.ages['365天以上'] ?? 0), 0) };
  if (c.req.query('export')) {
    return exportData(c, { filename: 'inventory-report', columns: ['name', 'sku', 'sku_name', 'category', 'country', 'qty', 'value', 'unit_cost', 'fba_available', 'fba_inbound', 'daily_sales', 'turnover_days', 'age_days', 'ages'], labels: ['名称', 'SKU', 'SKU 名称', '分类', '国家', '数量', '货值(CNY)', '单位成本', 'FBA可售', 'FBA在途', '日均销量', '周转天数', '库龄(天)', '库龄分布'], rows: result });
  }
  return ok(c, { group_by: groupBy, cost_method: method, rows: result, totals });
});

function warehouseTypeName(t: string): string {
  return ({ local: '本地仓', overseas: '海外仓', fba: 'FBA', awd: 'AWD', platform: '平台仓', third_party: '三方仓', virtual: '虚拟仓' } as Record<string, string>)[t] ?? t;
}

export default routes;
export const label = '库存';
export const description = '仓库、库存、单据、质检、AWD 与库存报表';

