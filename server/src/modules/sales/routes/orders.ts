/** 订单（Amazon + 自发货 + 多平台）、自发货规则、拣货波次. Mounted under /api/sales. */
import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, conflict, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../../lib/http.ts';
import type { AppContext, AppEnv } from '../../../lib/http.ts';
import type { CondList } from '../../../db/db.ts';
import { exportData, readUpload, sheetToRecords } from '../../../core/transfer.ts';
import { maybeJson } from '../../../lib/json.ts';
import { parseCsvRecords } from '../../../../../shared/utils.ts';
import { parseXlsx } from '../../../lib/xlsx.ts';
import { nextNo } from '../../../db/seed.ts';
import { applyRules, mergeOrders, splitOrder } from '../rules.ts';
import { appendStoreScope, scopeRuleConditions } from '../access.ts';
import { allowedStores } from '../../../lib/resource.ts';
import { postOrderShipment } from '../fulfillment.ts';

export const ordersRouter = new Hono<AppEnv>();

const ORDER_SELECT = `SELECT o.*, st.name AS store_name, st.code AS store_code, st.marketplace,
  (SELECT oi.title FROM order_items oi WHERE oi.order_id = o.id ORDER BY oi.id LIMIT 1) AS first_item_title,
  (SELECT oi.image FROM order_items oi WHERE oi.order_id = o.id ORDER BY oi.id LIMIT 1) AS first_item_image,
  (SELECT oi.msku FROM order_items oi WHERE oi.order_id = o.id ORDER BY oi.id LIMIT 1) AS first_msku,
  (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_lines,
  w.wave_no
  FROM orders o JOIN stores st ON st.id = o.store_id LEFT JOIN waves w ON w.id = o.wave_id`;

const orderQuery = z.object({
  keyword: z.string().optional(),
  store_id: z.coerce.number().optional(),
  platform: z.string().optional(),
  fulfillment: z.string().optional(),
  status: z.string().optional(),
  exception: z.string().optional(),
  country: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  min_total: z.coerce.number().optional(),
  max_total: z.coerce.number().optional(),
  wave_id: z.coerce.number().optional(),
  customer_id: z.coerce.number().optional(),
  sku: z.string().optional(),
  is_business: z.string().optional(),
  has_exception: z.string().optional(),
  pipeline: z.string().optional(),
});

function orderWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, orderQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  appendStoreScope(c, 'o.store_id', parts, params);
  if (q.keyword) parts.push('(o.order_no LIKE ? OR o.buyer_name LIKE ? OR o.buyer_email LIKE ? OR o.tracking_no LIKE ? OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND (oi.msku LIKE ? OR oi.asin LIKE ?)))'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.store_id) parts.push('o.store_id = ?'), params.push(q.store_id);
  if (q.platform) parts.push('o.platform = ?'), params.push(q.platform);
  if (q.fulfillment) parts.push('o.fulfillment = ?'), params.push(q.fulfillment);
  if (q.status) parts.push('o.status = ?'), params.push(q.status);
  if (q.exception) parts.push('o.exception = ?'), params.push(q.exception);
  if (q.has_exception === '1') parts.push('o.exception IS NOT NULL');
  if (q.country) parts.push('o.country = ?'), params.push(q.country);
  if (q.from) parts.push('o.purchase_date >= ?'), params.push(q.from);
  if (q.to) parts.push('o.purchase_date <= ?'), params.push(q.to);
  if (q.min_total !== undefined) parts.push('o.total >= ?'), params.push(q.min_total);
  if (q.max_total !== undefined) parts.push('o.total <= ?'), params.push(q.max_total);
  if (q.wave_id) parts.push('o.wave_id = ?'), params.push(q.wave_id);
  if (q.customer_id) parts.push('o.customer_id = ?'), params.push(q.customer_id);
  if (q.is_business === '1') parts.push('o.is_business = 1');
  if (q.sku) parts.push('EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.msku = ?)'), params.push(q.sku);
  // the FBM pipeline view: orders that still need attention
  if (q.pipeline === 'fbm') parts.push("o.fulfillment IN ('FBM','SEMI') AND o.status NOT IN ('delivered','cancelled','canceled')");
  if (q.pipeline === 'pending') parts.push("o.status IN ('pending','awaiting_shipment','awaiting_logistics','awaiting_label','logistics_exception','unpaid')");
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

function attachItems(db: AppEnv['Variables']['db'], orders: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  if (!orders.length) return orders;
  const ids = orders.map((o) => o.id);
  const items = db.all<Record<string, unknown>>(`SELECT oi.* FROM order_items oi WHERE oi.order_id IN (${ids.map(() => '?').join(',')}) ORDER BY oi.id`, ...ids);
  const byOrder = new Map<number, Record<string, unknown>[]>();
  for (const it of items) byOrder.set(it.order_id as number, [...(byOrder.get(it.order_id as number) ?? []), it]);
  return orders.map((o) => ({ ...o, tag_ids: maybeJson(o.tag_ids, []), merged_from: maybeJson(o.merged_from, []), items: byOrder.get(o.id as number) ?? [] }) as Record<string, unknown>);
}

export const FBM_PIPELINE = ['unpaid', 'pending', 'awaiting_shipment', 'awaiting_logistics', 'awaiting_label', 'shipping'] as const;

export function fbmSummary(db: AppEnv['Variables']['db'], storeId?: number, storeIds?: number[] | null) {
  const rows = db.all<{ status: string; n: number; total: number }>(`SELECT o.status, COUNT(*) n, SUM(o.total) total FROM orders o WHERE o.fulfillment IN ('FBM','SEMI') AND o.status IN (${FBM_PIPELINE.map(() => '?').join(',')}) ${storeId ? 'AND o.store_id = ?' : ''} ${storeIds ? `AND o.store_id IN (${storeIds.map(() => '?').join(',') || 'NULL'})` : ''} GROUP BY o.status`, ...FBM_PIPELINE, ...(storeId ? [storeId] : []), ...(storeIds ?? []));
  const summary = Object.fromEntries(rows.map((r) => [r.status, { count: r.n, total: r.total }]));
  return { ...summary, total: rows.reduce((a, r) => a + r.n, 0) };
}

ordersRouter.get('/orders', requirePerm('ops:order:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-purchase_at'] });
  const where = orderWhere(c);
  if (c.req.query('export')) {
    const rows = attachItems(db, db.all(`${ORDER_SELECT}${where.sql} ORDER BY o.purchase_at DESC LIMIT 50000`, ...where.params));
    const flat = rows.flatMap((o) => {
      const items = o.items as Array<Record<string, unknown>>;
      return items.length ? items.map((it) => ({ order_no: o.order_no, purchase_at: o.purchase_at, store_name: o.store_name, platform: o.platform, status: o.status, fulfillment: o.fulfillment, buyer_name: o.buyer_name, country: o.country, state: o.state, city: o.city, msku: it.msku, asin: it.asin, title: it.title, qty: it.qty, price: it.price, total: o.total, currency: o.currency, tracking_no: o.tracking_no, carrier: o.carrier, exception: o.exception })) : [{ order_no: o.order_no, purchase_at: o.purchase_at, store_name: o.store_name, platform: o.platform, status: o.status, fulfillment: o.fulfillment, buyer_name: o.buyer_name, country: o.country, state: o.state, city: o.city, msku: null, asin: null, title: null, qty: o.qty, price: o.total, total: o.total, currency: o.currency, tracking_no: o.tracking_no, carrier: o.carrier, exception: o.exception }];
    });
    return exportData(c, { filename: 'orders', columns: ['order_no', 'purchase_at', 'store_name', 'platform', 'status', 'fulfillment', 'buyer_name', 'country', 'state', 'city', 'msku', 'asin', 'title', 'qty', 'price', 'total', 'currency', 'tracking_no', 'carrier', 'exception'], labels: ['订单号', '下单时间', '店铺', '平台', '状态', '配送方式', '买家', '国家', '州/省', '城市', 'MSKU', 'ASIN', '商品', '数量', '单价', '订单金额', '币种', '跟踪号', '物流商', '异常'], rows: flat });
  }
  const allowed = new Set(['purchase_at', 'purchase_date', 'status', 'total', 'qty', 'id', 'last_update']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `o.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM orders o JOIN stores st ON st.id = o.store_id${where.sql}`, ...where.params)!.n;
  const items = attachItems(db, db.all(`${ORDER_SELECT}${where.sql} ORDER BY ${order.length ? order.join(', ') : 'o.purchase_at DESC, o.id DESC'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize));
  const summary = db.get<{ n: number; total: number; qty: number; cancelled: number; exceptions: number }>(`SELECT COUNT(*) n, SUM(o.total) total, SUM(o.qty) qty, SUM(CASE WHEN o.status IN ('cancelled','canceled') THEN 1 ELSE 0 END) cancelled, SUM(CASE WHEN o.exception IS NOT NULL THEN 1 ELSE 0 END) exceptions FROM orders o JOIN stores st ON st.id = o.store_id${where.sql}`, ...where.params);
  return paged(c, { items, total, page, pageSize }, { summary: { count: summary?.n ?? 0, amount: summary?.total ?? 0, qty: summary?.qty ?? 0, cancelled: summary?.cancelled ?? 0, exceptions: summary?.exceptions ?? 0 }, fbm: fbmSummary(db, Number(c.req.query('store_id')) || undefined, allowedStores(c)) });
});

ordersRouter.get('/orders/fbm-summary', requirePerm('ops:fbm_order:read'), (c) => {
  const q = parseQuery(c, z.object({ store_id: z.coerce.number().optional() }));
  return ok(c, fbmSummary(c.get('db'), q.store_id, allowedStores(c)));
});

ordersRouter.get('/orders/:id', requirePerm('ops:order:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.get(`${ORDER_SELECT} WHERE o.id = ?`, id);
  if (!row) throw notFound('订单不存在');
  const [order] = attachItems(db, [row]);
  const customer = row.customer_id ? db.findById('customers', row.customer_id as number) : null;
  const siblings = row.customer_id ? db.all(`${ORDER_SELECT} WHERE o.customer_id = ? AND o.id <> ? ORDER BY o.purchase_at DESC LIMIT 10`, row.customer_id, id) : [];
  const history = db.all('SELECT * FROM audit_logs WHERE target_type = ? AND target_id = ? ORDER BY id DESC LIMIT 20', 'orders', String(id));
  return ok(c, { ...order, customer: customer ? { ...customer, tags: maybeJson(customer.tags, []) } : null, customer_orders: siblings, tags: maybeJson(row.tag_ids, []).map((t: number) => db.get('SELECT id, name, color FROM tags WHERE id = ?', t)), history });
});

const itemInput = z.object({ sku_id: z.number(), listing_id: z.number().int().positive().optional(), qty: z.number().int().positive(), price: z.number().positive() });

/** 创建手工自发货订单 (e.g. phone / offline orders, or the import fallback). */
ordersRouter.post('/orders', requirePerm('ops:fbm_order:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(
    c,
    z.object({
      store_id: z.number(),
      platform: z.string().default('manual'),
      customer: z.object({ name: z.string().min(1), email: z.string().optional(), country: z.string().default('US'), state: z.string().optional(), city: z.string().optional(), address: z.string().optional(), zip: z.string().optional() }),
      items: z.array(itemInput).min(1),
      shipping: z.number().min(0).default(0),
      ship_service_level: z.string().default('Standard'),
      warehouse_id: z.number().nullable().optional(),
      notes: z.string().optional(),
    }),
  );
  const store = db.findById<{ currency: string }>('stores', body.store_id);
  if (!store) throw badRequest('店铺不存在');
  const rate = db.get<{ rate: number }>('SELECT rate FROM exchange_rates WHERE currency = ?', store.currency)?.rate ?? 1;
  const now = new Date();
  const orderNo = `MANUAL-${nextNo(db, 'manual_order', '', 6)}`;
  let subtotal = 0;
  let qty = 0;
  const lines = body.items.map((it) => {
    const sku = db.findById<{ sku: string; name: string; unit_cost: number; first_leg_cost: number }>('skus', it.sku_id);
    if (!sku) throw badRequest(`SKU ${it.sku_id} 不存在`);
    const candidates = it.listing_id ? [] : db.find<any>('listings',{where:{store_id:body.store_id,sku_id:it.sku_id},limit:2});
    const listing = it.listing_id ? db.findById<any>('listings',it.listing_id) : candidates.length === 1 ? candidates[0] : undefined;
    if (it.listing_id && (!listing || listing.store_id !== body.store_id || listing.sku_id !== it.sku_id)) throw badRequest('Listing 必须属于订单店铺且匹配所选 SKU');
    subtotal += it.price * it.qty;
    qty += it.qty;
    return { sku_id: it.sku_id, listing_id: listing?.id ?? null, asin: listing?.asin ?? null, msku: listing?.msku ?? sku.sku, title: listing?.title ?? sku.name, qty: it.qty, price: it.price, total: it.price * it.qty, unit_cost_cny: sku.unit_cost, first_leg_cny: sku.first_leg_cost };
  });
  const customer = db.insert<{ id: number }>('customers', { store_id: body.store_id, buyer_id: `M${now.getTime()}`, name: body.customer.name, email: body.customer.email ?? null, country: body.customer.country, state: body.customer.state ?? null, city: body.customer.city ?? null, orders_count: 1, total_spent: subtotal + body.shipping, first_order_at: now.toISOString(), last_order_at: now.toISOString(), tags: [], is_business: false });
  const order = db.insert<{ id: number }>('orders', {
    store_id: body.store_id,
    platform: body.platform,
    order_no: orderNo,
    purchase_at: now.toISOString(),
    purchase_date: now.toISOString().slice(0, 10),
    status: 'awaiting_shipment',
    fulfillment: 'FBM',
    customer_id: customer.id,
    buyer_name: body.customer.name,
    buyer_email: body.customer.email ?? null,
    country: body.customer.country,
    state: body.customer.state ?? null,
    city: body.customer.city ?? null,
    address: body.customer.address ?? null,
    zip: body.customer.zip ?? null,
    currency: store.currency,
    exchange_rate: rate,
    items_count: lines.length,
    qty,
    subtotal,
    shipping: body.shipping,
    tax: 0,
    discount: 0,
    total: subtotal + body.shipping,
    ship_service_level: body.ship_service_level,
    estimated_ship_date: new Date(now.getTime() + 86400000).toISOString().slice(0, 10),
    platform_status: 'awaiting_shipment',
    warehouse_id: body.warehouse_id ?? null,
    notes: body.notes ?? null,
    last_update: now.toISOString(),
  });
  for (const l of lines) db.insert('order_items', { order_id: order.id, store_id: body.store_id, sku_id: l.sku_id, listing_id:l.listing_id, asin:l.asin, msku: l.msku, title: l.title, qty: l.qty, price: l.price, total: l.total, unit_cost_cny: l.unit_cost_cny, first_leg_cny: l.first_leg_cny, commission: 0, fba_fee: 0 });
  return ok(c, db.get(`${ORDER_SELECT} WHERE o.id = ?`, order.id), 201);
});

ordersRouter.put('/orders/:id', requirePerm('ops:order:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const existing = db.findById<{ platform: string; status: string }>('orders', id);
  if (!existing) throw notFound('订单不存在');
  const body = await parseBody(c, z.object({ notes: z.string().nullable().optional(), tag_ids: z.array(z.number()).optional(), address: z.string().optional(), state: z.string().optional(), city: z.string().optional(), zip: z.string().optional(), buyer_name: z.string().optional(), shipping_method: z.string().nullable().optional(), warehouse_id: z.number().nullable().optional(), ship_service_level: z.string().optional() }));
  db.update('orders', id, { ...body, last_update: new Date().toISOString() });
  return ok(c, db.get(`${ORDER_SELECT} WHERE o.id = ?`, id));
});

ordersRouter.post('/orders/:id/cancel', requirePerm('ops:order:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const o = db.findById<{ status: string; fulfillment: string }>('orders', id);
  if (!o) throw notFound('订单不存在');
  if (['cancelled', 'canceled', 'delivered', 'shipped'].includes(o.status)) throw badRequest(`订单当前状态为 ${o.status}，不能取消`);
  db.update('orders', id, { status: 'cancelled', platform_status: 'cancelled', last_update: new Date().toISOString() });
  return ok(c, db.get(`${ORDER_SELECT} WHERE o.id = ?`, id));
});

ordersRouter.post('/orders/:id/ship', requirePerm('ops:fbm_order:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const o = db.findById<{ status: string; fulfillment: string }>('orders', id);
  if (!o) throw notFound('订单不存在');
  if (!['FBM', 'SEMI'].includes(o.fulfillment)) throw badRequest('仅自发货订单可手动标发');
  if (['shipped', 'delivered', 'cancelled', 'canceled'].includes(o.status)) throw badRequest(`订单当前状态为 ${o.status}，不能标发`);
  const body = await parseBody(c, z.object({ tracking_no: z.string().optional(), carrier: z.string().optional(), shipping_method: z.string().optional() }).optional());
  const tracking = body?.tracking_no ?? `LG${String(Math.floor(Math.random() * 900000000 + 100000000))}`;
  const inventory = db.tx(() => {
    const result = postOrderShipment(db,id,c.get('user').id);
    db.update('orders', id, { status: 'shipped', platform_status: 'shipped', tracking_no: tracking, carrier: body?.carrier ?? '云途', shipping_method: body?.shipping_method ?? null, logistics_order_no: tracking, label_printed: 1, shipped_at: new Date().toISOString(), exception: null, last_update: new Date().toISOString() });
    return result;
  });
  return ok(c, {...db.get(`${ORDER_SELECT} WHERE o.id = ?`, id),inventory});
});

ordersRouter.post('/orders/:id/print-label', requirePerm('ops:fbm_order:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const o = db.findById<{ status: string; logistics_order_no: string | null; platform_status: string | null }>('orders', id);
  if (!o) throw notFound('订单不存在');
  if (!o.logistics_order_no) throw badRequest('请先完成物流下单');
  db.update('orders', id, { label_printed: 1, status: o.status === 'awaiting_label' ? 'shipping' : o.status, platform_status: o.status === 'awaiting_label' ? 'shipping' : o.platform_status });
  return ok(c, db.get(`${ORDER_SELECT} WHERE o.id = ?`, id));
});

/** 物流下单 (demo logistics connector): assigns a tracking number and shipping method. */
ordersRouter.post('/orders/:id/logistics', requirePerm('ops:fbm_order:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const o = db.findById<{ status: string; exception: string | null }>('orders', id);
  if (!o) throw notFound('订单不存在');
  if (['shipped','delivered','cancelled','canceled'].includes(o.status)) throw badRequest('已发货或已取消订单不能重新物流下单');
  const body = await parseBody(c, z.object({ shipping_method: z.string().optional() }).optional());
  const method = body?.shipping_method ?? (db.has('shipping_channels') ? db.get<{ name: string }>("SELECT name FROM shipping_channels WHERE status = 'active' ORDER BY id LIMIT 1")?.name : undefined) ?? '云途经济小包';
  db.update('orders', id, { shipping_method: method, logistics_order_no: `LG${String(Math.floor(Math.random() * 900000000 + 100000000))}`, status: 'awaiting_label', platform_status: 'awaiting_label', exception: null, rule_applied: 'manual', last_update: new Date().toISOString() });
  return ok(c, db.get(`${ORDER_SELECT} WHERE o.id = ?`, id));
});

ordersRouter.post('/orders/:id/resolve-exception', requirePerm('ops:order:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const o = db.findById('orders', id);
  if (!o) throw notFound('订单不存在');
  db.update('orders', id, { exception: null, last_update: new Date().toISOString() });
  return ok(c, db.get(`${ORDER_SELECT} WHERE o.id = ?`, id));
});

ordersRouter.post('/orders/merge', requirePerm('ops:order:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ order_ids: z.array(z.number()).min(2) }));
  for (const id of body.order_ids) {
    const o = db.findById<{ status: string; customer_id: number | null }>('orders', id);
    if (!o) throw notFound(`订单 ${id} 不存在`);
    if (['cancelled', 'canceled', 'shipped', 'delivered'].includes(o.status)) throw badRequest(`订单 ${id} 已发货或已取消，不能合并`);
  }
  const customers = new Set(body.order_ids.map((id) => db.findById<{ customer_id: number | null }>('orders', id)!.customer_id));
  if (customers.size > 1) throw badRequest('只能合并同一买家的订单');
  const target = mergeOrders(db, body.order_ids);
  return ok(c, target ? db.get(`${ORDER_SELECT} WHERE o.id = ?`, target) : null);
});

ordersRouter.post('/orders/:id/split', requirePerm('ops:order:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const body = await parseBody(c, z.object({ item_quantities: z.record(z.string(), z.number().int().positive()).optional() }).optional());
  const created = splitOrder(db, id, body?.item_quantities ? Object.fromEntries(Object.entries(body.item_quantities).map(([k, v]) => [Number(k), v])) : undefined);
  if (!created.length) throw badRequest('订单只有一个商品行，无法拆分');
  return ok(c, created.map((cid) => db.get(`${ORDER_SELECT} WHERE o.id = ?`, cid)), 201);
});

ordersRouter.delete('/orders/:id', requirePerm('ops:order:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const o = db.findById<{ platform: string }>('orders', id);
  if (!o) throw notFound('订单不存在');
  if (o.platform !== 'manual') throw conflict('仅手工创建的订单可以删除');
  db.run('DELETE FROM order_items WHERE order_id = ?', id);
  db.delete('orders', id);
  return ok(c, null);
});

ordersRouter.post('/orders/import', requirePerm('ops:fbm_order:write'), async (c) => {
  const db = c.get('db');
  const upload = await readUpload(c);
  const isXlsx = /\.(xlsx|xls)$/i.test(upload.filename) || upload.mime.includes('sheet');
  const records = isXlsx ? sheetToRecords(parseXlsx(upload.bytes)) : parseCsvRecords(upload.text);
  const storeId = Number(c.req.query('store_id'));
  const store = Number.isFinite(storeId) ? db.findById<{ currency: string }>('stores', storeId) : null;
  if (!store) throw badRequest('请在导入时指定店铺 (?store_id=)');
  const errors: string[] = [];
  let success = 0;
  db.tx(() => {
    records.forEach((r, i) => {
      const line = i + 2;
      const pickCol = (...keys: string[]) => keys.map((k) => r[k]).find((v) => v !== undefined && v !== '') ?? '';
      const skuCode = pickCol('msku', 'MSKU', 'sku', 'SKU');
      const qty = Number(pickCol('qty', '数量') || 1);
      const price = Number(pickCol('price', '单价') || 0);
      const sku = skuCode ? db.get<{ id: number; name: string; unit_cost: number; first_leg_cny: number }>('SELECT id, name, unit_cost, first_leg_cost AS first_leg_cny FROM skus WHERE sku = ?', skuCode) : null;
      const buyer = pickCol('buyer_name', '买家');
      if (!sku || !buyer) return errors.push(`第 ${line} 行：MSKU 或买家缺失`);
      if (!Number.isInteger(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) return errors.push(`第 ${line} 行：数量必须为正整数，单价必须大于0`);
      const external = pickCol('order_no', '订单号') || `IMP-${Date.now()}-${i}`;
      if (db.get('SELECT 1 FROM orders WHERE order_no = ?', external)) return errors.push(`第 ${line} 行：订单号 ${external} 已存在`);
      const date = pickCol('purchase_date', '下单日期') || new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date) return errors.push(`第 ${line} 行：下单日期不正确`);
      const rate = db.findOne<any>('exchange_rates',{currency:store.currency})?.rate;
      if (!Number.isFinite(rate) || rate<=0) return errors.push(`第 ${line} 行：店铺币种没有有效汇率`);
      const order = db.insert<{ id: number }>('orders', { store_id: storeId, platform: store ? 'import' : 'manual', order_no: external, purchase_at: `${date}T00:00:00Z`, purchase_date: date, status: 'awaiting_shipment', fulfillment: 'FBM', buyer_name: buyer, buyer_email: pickCol('email', '邮箱') || null, country: pickCol('country', '国家') || 'US', state: pickCol('state', '州') || null, city: pickCol('city', '城市') || null, address: pickCol('address', '地址') || null, zip: pickCol('zip', '邮编') || null, currency: store.currency, exchange_rate: rate, items_count: 1, qty, subtotal: price * qty, shipping: 0, tax: 0, discount: 0, total: price * qty, platform_status: 'awaiting_shipment', last_update: new Date().toISOString() });
      db.insert('order_items', { order_id: order.id, store_id: storeId, sku_id: sku.id, msku: skuCode, title: sku.name, qty, price, total: price * qty, unit_cost_cny: sku.unit_cost, first_leg_cny: sku.first_leg_cny, commission: 0, fba_fee: 0 });
      success++;
    });
  });
  db.insert('import_jobs', { type: 'orders', filename: upload.filename, status: 'done', total: records.length, success, failed: errors.length, errors, created_by: c.get('user').id, finished_at: new Date().toISOString() });
  return ok(c, { total: records.length, success, failed: errors.length, errors: errors.slice(0, 50) });
});

// ── 自发货订单规则 ───────────────────────────────────────────────────────

ordersRouter.get('/rules', requirePerm('ops:order_rule:read'), (c) => {
  const rules = c.get('db').all('SELECT * FROM order_rules ORDER BY priority, id').map((r) => ({ ...r, conditions: maybeJson(r.conditions, []), actions: maybeJson(r.actions, {}) }));
  return ok(c, rules);
});

const ruleBody = z.object({
  name: z.string().min(1, '请输入规则名称'),
  type: z.enum(['merge', 'split', 'auto_ship', 'assign_warehouse', 'assign_shipping', 'flag_exception', 'add_tag']),
  priority: z.number().int().default(100),
  conditions: z.array(z.object({ field: z.string(), op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'same_buyer']), value: z.unknown().optional() })),
  actions: z.record(z.string(), z.unknown()),
  enabled: z.boolean().optional(),
  platform: z.string().nullable().optional(),
});

ordersRouter.post('/rules', requirePerm('ops:order_rule:write'), async (c) => {
  const body = await parseBody(c,ruleBody);
  return ok(c,c.get('db').insert('order_rules',{...body,conditions:scopeRuleConditions(c,body.conditions),enabled:body.enabled ?? true}),201);
});

ordersRouter.put('/rules/:id', requirePerm('ops:order_rule:write'), async (c) => {
  const body = await parseBody(c,ruleBody.partial());
  return ok(c,c.get('db').update('order_rules',idParam(c),{...body,...(body.conditions ? {conditions:scopeRuleConditions(c,body.conditions)} : {})}));
});

ordersRouter.delete('/rules/:id', requirePerm('ops:order_rule:write'), (c) => {
  c.get('db').delete('order_rules', idParam(c));
  return ok(c, null);
});

ordersRouter.post('/rules/apply', requirePerm('ops:order_rule:write'), async (c) => {
  const body = await parseBody(c, z.object({ order_ids: z.array(z.number()).optional(), rule_ids: z.array(z.number()).optional() }).optional());
  const result = applyRules(c.get('db'), { orderIds: body?.order_ids, ruleIds: body?.rule_ids, storeIds: allowedStores(c) ?? undefined });
  return ok(c, result);
});

ordersRouter.post('/rules/:id/test', requirePerm('ops:order_rule:read'), (c) => {
  const db = c.get('db');
  const rule = db.findById<{ id: number; conditions: unknown }>('order_rules', idParam(c));
  if (!rule) throw notFound('规则不存在');
  const result = applyRules(db, { ruleIds: [rule.id], storeIds: allowedStores(c) ?? undefined, dryRun: true });
  return ok(c, result);
});

// ── 拣货波次 ─────────────────────────────────────────────────────────────

ordersRouter.get('/waves', requirePerm('supply:wave:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ status: z.string().optional(), warehouse_id: z.coerce.number().optional() }));
  const where: CondList = [];
  const storeIds = allowedStores(c);
  if (storeIds) {
    const visible = db.all<{id:number}>(`SELECT w.id FROM waves w WHERE EXISTS(SELECT 1 FROM orders o WHERE o.wave_id=w.id) AND NOT EXISTS(SELECT 1 FROM orders o WHERE o.wave_id=w.id AND o.store_id NOT IN (${storeIds.map(() => '?').join(',') || 'NULL'}))`, ...storeIds).map((r) => r.id);
    where.push({field:'id',op:'in',value:visible});
  }
  if (q.status) where.push({ field: 'status', value: q.status });
  if (q.warehouse_id) where.push({ field: 'warehouse_id', value: q.warehouse_id });
  const result = db.paginate('waves', page, pageSize, { where, orderBy: sort });
  const items = result.items.map((w) => ({ ...w, warehouse_name: w.warehouse_id ? db.get<{ name: string }>('SELECT name FROM warehouses WHERE id = ?', w.warehouse_id)?.name : null, picker_name: w.picker_id ? db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', w.picker_id)?.name : null }));
  return paged(c, { ...result, items });
});

ordersRouter.get('/waves/:id', requirePerm('supply:wave:read'), (c) => {
  const db = c.get('db');
  const wave = db.findById('waves', idParam(c));
  if (!wave) throw notFound('波次不存在');
  const orders = attachItems(db, db.all(`${ORDER_SELECT} WHERE o.wave_id = ? ORDER BY o.id`, wave.id));
  const pickList = new Map<string, { msku: string; title: string; image: string; qty: number; orders: number }>();
  for (const o of orders) for (const it of o.items as Array<Record<string, unknown>>) {
    const key = String(it.msku);
    const line = pickList.get(key) ?? { msku: key, title: String(it.title), image: String(it.image ?? ''), qty: 0, orders: 0 };
    line.qty += Number(it.qty);
    line.orders += 1;
    pickList.set(key, line);
  }
  return ok(c, { ...wave, orders, pick_list: [...pickList.values()].sort((a, b) => b.qty - a.qty) });
});

ordersRouter.post('/waves', requirePerm('supply:wave:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ order_ids: z.array(z.number()).min(1), warehouse_id: z.number().nullable().optional(), picker_id: z.number().nullable().optional(), notes: z.string().optional() }));
  const ids = [...new Set(body.order_ids)];
  const orders = db.all<{ id: number; status: string; wave_id: number | null; qty: number }>(`SELECT id, status, wave_id, qty FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
  if (orders.length !== ids.length) throw badRequest('部分订单不存在');
  const bad = orders.find((o) => !['awaiting_shipment', 'pending'].includes(o.status) || o.wave_id);
  if (bad) throw badRequest(`订单 ${bad.id} 当前状态不可加入波次`);
  const wave = db.insert<{ id: number }>('waves', { wave_no: nextNo(db, 'wave', 'BC'), warehouse_id: body.warehouse_id ?? null, picker_id: body.picker_id ?? null, status: 'pending', order_count: orders.length, total_items: orders.reduce((a, o) => a + o.qty, 0), notes: body.notes ?? null });
  db.run(`UPDATE orders SET wave_id = ?, warehouse_id = COALESCE(?, warehouse_id), status = ? WHERE id IN (${ids.map(() => '?').join(',')})`, wave.id, body.warehouse_id ?? null, 'pending', ...ids);
  return ok(c, db.findById('waves', wave.id), 201);
});

const WAVE_FLOW: Record<string, string[]> = { pending: ['picking', 'cancelled'], picking: ['picked', 'cancelled'], picked: ['packed'], packed: ['shipped'], shipped: [], cancelled: [] };

ordersRouter.put('/waves/:id/status', requirePerm('supply:wave:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const wave = db.findById<{ status: string }>('waves', id);
  if (!wave) throw notFound('波次不存在');
  const body = await parseBody(c, z.object({ status: z.string(), picker_id: z.number().nullable().optional() }));
  if (!WAVE_FLOW[wave.status]?.includes(body.status)) throw badRequest(`波次不能从 ${wave.status} 变为 ${body.status}`);
  return ok(c, db.tx(() => {
  const patch: Record<string, unknown> = { status: body.status };
  if (body.status === 'picking') patch.picked_at = new Date().toISOString();
  if (body.status === 'shipped') {
    const orders = db.all<{ id: number }>('SELECT id FROM orders WHERE wave_id = ?', id);
    for (const o of orders) {
      const row = db.findById<any>('orders',o.id)!;
      if (['shipped','delivered','cancelled','canceled'].includes(row.status)) throw badRequest('波次包含已处理订单，请先核对波次');
      postOrderShipment(db,o.id,c.get('user').id);
      const tracking = `LG${String(Math.floor(Math.random() * 900000000 + 100000000))}`;
      db.update('orders', o.id, { status: 'shipped', platform_status: 'shipped', tracking_no: tracking, logistics_order_no: tracking, carrier: '云途', label_printed: 1, shipped_at: new Date().toISOString() });
    }
  }
  if (body.status === 'cancelled') db.run("UPDATE orders SET wave_id = NULL, status = 'awaiting_shipment' WHERE wave_id = ?", id);
  if (body.picker_id !== undefined) patch.picker_id = body.picker_id;
  db.update('waves', id, patch);
  return db.findById('waves', id);
  }));
});

ordersRouter.delete('/waves/:id', requirePerm('supply:wave:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const wave = db.findById<{ status: string }>('waves', id);
  if (!wave) throw notFound('波次不存在');
  if (wave.status !== 'pending' && wave.status !== 'cancelled') throw conflict('进行中的波次不能删除');
  db.run('UPDATE orders SET wave_id = NULL, status = ? WHERE wave_id = ?', 'awaiting_shipment', id);
  db.delete('waves', id);
  return ok(c, null);
});
