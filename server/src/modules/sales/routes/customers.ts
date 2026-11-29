/** 客户、促销活动、移除订单. Mounted under /api/sales. */
import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, conflict, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../../lib/http.ts';
import type { AppContext, AppEnv } from '../../../lib/http.ts';
import type { CondList } from '../../../db/db.ts';
import { exportData } from '../../../core/transfer.ts';
import { maybeJson } from '../../../lib/json.ts';
import { nextNo } from '../../../db/seed.ts';
import { appendStoreScope } from '../access.ts';
import { allowedStores } from '../../../lib/resource.ts';

export const customersRouter = new Hono<AppEnv>();

// ── customers ────────────────────────────────────────────────────────────

const CUSTOMER_SELECT = `SELECT cu.*, st.name AS store_name, st.marketplace, st.currency FROM customers cu JOIN stores st ON st.id = cu.store_id`;

const customerQuery = z.object({ keyword: z.string().optional(), store_id: z.coerce.number().optional(), country: z.string().optional(), is_business: z.string().optional(), min_orders: z.coerce.number().optional(), tag_id: z.coerce.number().optional(), from: z.string().optional(), to: z.string().optional() });

function customerWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, customerQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  appendStoreScope(c, 'cu.store_id', parts, params);
  if (q.keyword) parts.push('(cu.name LIKE ? OR cu.email LIKE ? OR cu.buyer_id LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.store_id) parts.push('cu.store_id = ?'), params.push(q.store_id);
  if (q.country) parts.push('cu.country = ?'), params.push(q.country);
  if (q.is_business === '1') parts.push('cu.is_business = 1');
  if (q.min_orders) parts.push('cu.orders_count >= ?'), params.push(q.min_orders);
  if (q.tag_id) parts.push('cu.tags LIKE ?'), params.push(`%${q.tag_id}%`);
  if (q.from) parts.push('cu.first_order_at >= ?'), params.push(q.from);
  if (q.to) parts.push('cu.last_order_at <= ?'), params.push(`${q.to}T23:59:59`);
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

customersRouter.get('/customers', requirePerm('ops:customer:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-last_order_at'] });
  const where = customerWhere(c);
  const decorate = (r: Record<string, unknown>) => ({ ...r, tags: maybeJson(r.tags, []), avg_order_value: Number(r.orders_count) ? Math.round((Number(r.total_spent) / Number(r.orders_count)) * 100) / 100 : 0, refund_rate: Number(r.orders_count) ? Math.round((Number(r.refunds_count) / Number(r.orders_count)) * 1000) / 10 : 0 });
  if (c.req.query('export')) {
    return exportData(c, { filename: 'customers', columns: ['store_name', 'buyer_id', 'name', 'email', 'country', 'state', 'city', 'orders_count', 'total_spent', 'refunds_count', 'feedback_score', 'first_order_at', 'last_order_at', 'is_business'], labels: ['店铺', '买家ID', '姓名', '邮箱', '国家', '州/省', '城市', '订单数', '累计消费', '退款次数', 'Feedback', '首次下单', '最近下单', '企业买家'], rows: db.all(`${CUSTOMER_SELECT}${where.sql} ORDER BY cu.id`).map(decorate) });
  }
  const allowed = new Set(['orders_count', 'total_spent', 'refunds_count', 'last_order_at', 'first_order_at', 'name', 'email', 'id']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `cu.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC NULLS LAST' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM customers cu JOIN stores st ON st.id = cu.store_id${where.sql}`, ...where.params)!.n;
  const items = db.all(`${CUSTOMER_SELECT}${where.sql} ORDER BY ${order.length ? order.join(', ') : 'cu.id'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize).map(decorate);
  return paged(c, { items, total, page, pageSize }, { summary: { total, buyers: db.get<{ n: number; spent: number; repeat: number }>(`SELECT COUNT(*) n, SUM(cu.total_spent) spent, SUM(CASE WHEN cu.orders_count > 1 THEN 1 ELSE 0 END) repeat FROM customers cu JOIN stores st ON st.id=cu.store_id${where.sql}${where.sql ? ' AND' : ' WHERE'} cu.orders_count > 0`, ...where.params) } });
});

customersRouter.get('/customers/:id', requirePerm('ops:customer:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.get(`${CUSTOMER_SELECT} WHERE cu.id = ?`, id);
  if (!row) throw notFound('客户不存在');
  const orders = db.all(
    `SELECT o.id, o.order_no, o.purchase_at, o.status, o.total, o.currency, o.fulfillment, (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_lines,
       (SELECT GROUP_CONCAT(oi.title, ' | ') FROM (SELECT title FROM order_items WHERE order_id = o.id LIMIT 3) oi) AS items_summary
     FROM orders o WHERE o.customer_id = ? ORDER BY o.purchase_at DESC LIMIT 50`,
    id,
  );
  // RMA data belongs to the customer-service module; it is optional at this layer
  const rmas = db.has('rma_orders') ? db.all('SELECT r.* FROM rma_orders r JOIN orders o ON o.id=r.order_id WHERE o.customer_id=? ORDER BY r.id DESC LIMIT 20', id) : [];
  return ok(c, { ...row, tags: maybeJson(row.tags, []), orders, rmas });
});

customersRouter.put('/customers/:id', requirePerm('ops:customer:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('customers', id)) throw notFound('客户不存在');
  const body = await parseBody(c, z.object({ name: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), tags: z.array(z.number()).optional(), notes: z.string().nullable().optional(), is_business: z.boolean().optional() }));
  return ok(c, db.update('customers', id, body));
});

customersRouter.delete('/customers/:id', requirePerm('ops:customer:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (db.count('orders', { customer_id: id })) throw conflict('该客户已有订单，不能删除');
  db.delete('customers', id);
  return ok(c, null);
});

// ── promotions ───────────────────────────────────────────────────────────

const PROMO_SELECT = `SELECT p.*, l.msku, l.asin AS listing_asin, l.title AS listing_title, st.name AS store_name, st.currency FROM promotions p LEFT JOIN listings l ON l.id = p.listing_id JOIN stores st ON st.id = p.store_id`;

customersRouter.get('/promotions', requirePerm('ops:promotion:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-start_date'] });
  const q = parseQuery(c, z.object({ store_id: z.coerce.number().optional(), status: z.string().optional(), type: z.string().optional(), keyword: z.string().optional(), from: z.string().optional(), to: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  appendStoreScope(c, 'p.store_id', parts, params);
  if (q.store_id) parts.push('p.store_id = ?'), params.push(q.store_id);
  if (q.status) parts.push('p.status = ?'), params.push(q.status);
  if (q.type) parts.push('p.type = ?'), params.push(q.type);
  if (q.keyword) parts.push('(p.name LIKE ? OR l.msku LIKE ? OR p.asin LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.from) parts.push('p.end_date >= ?'), params.push(q.from);
  if (q.to) parts.push('p.start_date <= ?'), params.push(q.to);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const allowed = new Set(['start_date', 'end_date', 'status', 'type', 'claim_count', 'sales_amount', 'name']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `p.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM promotions p LEFT JOIN listings l ON l.id = p.listing_id JOIN stores st ON st.id = p.store_id${where}`, ...params)!.n;
  const items = db.all(`${PROMO_SELECT}${where} ORDER BY ${order.length ? order.join(', ') : 'p.id DESC'} LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  const summary = db.get(`SELECT COUNT(*) total,COALESCE(SUM(p.status='active'),0) active,COALESCE(SUM(p.status='scheduled'),0) scheduled,COALESCE(SUM(CASE WHEN p.status IN ('active','ended') THEN p.sales_amount ELSE 0 END),0) sales FROM promotions p LEFT JOIN listings l ON l.id=p.listing_id JOIN stores st ON st.id=p.store_id${where}`, ...params);
  return paged(c, { items, total, page, pageSize }, { summary });
});

const promoBody = z.object({ store_id: z.number(), listing_id: z.number().nullable().optional(), asin: z.string().optional(), type: z.enum(['deal', 'coupon', 'promo_code', 'prime_exclusive', 'bogo']), name: z.string().min(1), start_date: z.string(), end_date: z.string(), discount_type: z.enum(['percent', 'amount']), discount_value: z.number().positive(), budget: z.number().nullable().optional(), notes: z.string().optional(), status: z.enum(['scheduled', 'active', 'ended', 'cancelled']).optional() });

customersRouter.post('/promotions', requirePerm('ops:promotion:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, promoBody);
  if (body.end_date < body.start_date) throw badRequest('结束日期不能早于开始日期');
  const listing = body.listing_id ? db.findById<{ asin: string }>('listings', body.listing_id) : null;
  const row = db.insert<{ id: number }>('promotions', { ...body, asin: body.asin ?? listing?.asin ?? null, status: body.status ?? 'scheduled' });
  return ok(c, db.get(`${PROMO_SELECT} WHERE p.id = ?`, row.id), 201);
});

customersRouter.put('/promotions/:id', requirePerm('ops:promotion:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('promotions', id)) throw notFound('促销不存在');
  const body = await parseBody(c, promoBody.partial());
  db.update('promotions', id, body);
  return ok(c, db.get(`${PROMO_SELECT} WHERE p.id = ?`, id));
});

customersRouter.post('/promotions/:id/cancel', requirePerm('ops:promotion:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const p = db.findById<{ status: string }>('promotions', id);
  if (!p) throw notFound('促销不存在');
  if (['ended', 'cancelled'].includes(p.status)) throw badRequest('促销已结束');
  db.update('promotions', id, { status: 'cancelled' });
  return ok(c, db.get(`${PROMO_SELECT} WHERE p.id = ?`, id));
});

customersRouter.delete('/promotions/:id', requirePerm('ops:promotion:write'), (c) => {
  c.get('db').delete('promotions', idParam(c));
  return ok(c, null);
});

// ── removal orders ───────────────────────────────────────────────────────

customersRouter.get('/removal-orders', requirePerm('supply:shipment:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-request_date'] });
  const q = parseQuery(c, z.object({ store_id: z.coerce.number().optional(), status: z.string().optional(), type: z.string().optional() }));
  const where: CondList = [];
  const storeIds = allowedStores(c);
  if (storeIds) where.push({field:'store_id',op:'in',value:storeIds});
  if (q.store_id) where.push({ field: 'store_id', value: q.store_id });
  if (q.status) where.push({ field: 'status', value: q.status });
  if (q.type) where.push({ field: 'type', value: q.type });
  const result = db.paginate('removal_orders', page, pageSize, { where, orderBy: sort });
  const items = result.items.map((r) => ({ ...r, items: maybeJson(r.items, []), store_name: db.get<{ name: string }>('SELECT name FROM stores WHERE id = ?', r.store_id)?.name }));
  return paged(c, { ...result, items });
});

const REMOVAL_FLOW: Record<string, string[]> = { requested: ['processing', 'cancelled'], processing: ['shipped', 'completed', 'cancelled'], shipped: ['completed'], completed: [], cancelled: [] };

customersRouter.post('/removal-orders', requirePerm('supply:shipment:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ store_id: z.number(), type: z.enum(['return', 'disposal', 'liquidate']), items: z.array(z.object({ msku: z.string(), asin: z.string().optional(), qty: z.number().positive() })), reason: z.string().optional(), address: z.string().optional(), cost: z.number().default(0) }));
  const row = db.insert('removal_orders', { store_id: body.store_id, removal_no: nextNo(db, 'removal', 'RM-'), type: body.type, status: 'requested', items: body.items, reason: body.reason ?? null, address: body.address ?? null, cost: body.cost, request_date: new Date().toISOString().slice(0, 10) });
  return ok(c, row, 201);
});

customersRouter.put('/removal-orders/:id/status', requirePerm('supply:shipment:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.findById<{ status: string }>('removal_orders', id);
  if (!row) throw notFound('移除订单不存在');
  const body = await parseBody(c, z.object({ status: z.string(), tracking_no: z.string().optional() }));
  if (!REMOVAL_FLOW[row.status]?.includes(body.status)) throw badRequest(`状态不能从 ${row.status} 变为 ${body.status}`);
  db.update('removal_orders', id, { status: body.status, tracking_no: body.tracking_no ?? null, completion_date: body.status === 'completed' ? new Date().toISOString().slice(0, 10) : null });
  return ok(c, db.findById('removal_orders', id));
});

customersRouter.delete('/removal-orders/:id', requirePerm('supply:shipment:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.findById<{ status: string }>('removal_orders', id);
  if (!row) throw notFound('移除订单不存在');
  if (!['requested', 'cancelled'].includes(row.status)) throw conflict('处理中的移除订单不能删除');
  db.delete('removal_orders', id);
  return ok(c, null);
});
