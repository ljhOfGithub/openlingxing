/**
 * 销售模块：Listing、订单（FBA / 自发货 / 多平台）、自发货规则、波次、客户、促销、移除订单、运营日志.
 * Mounted at /api/sales.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, conflict, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../lib/http.ts';
import type { AppContext, AppEnv } from '../../lib/http.ts';
import type { CondList } from '../../db/db.ts';
import { exportData } from '../../core/transfer.ts';
import { maybeJson } from '../../lib/json.ts';
import { salesAccess, appendStoreScope } from './access.ts';
import { allowedStores } from '../../lib/resource.ts';
import { orderSalesRows } from '../stats/analytics.ts';
import type { Db } from '../../db/db.ts';

const routes = new Hono<AppEnv>();
routes.use('*', salesAccess);

function listingDaily(db: Db, listingId: number, from: string, to: string) {
  const rows = db.all<any>('SELECT * FROM listing_daily_stats WHERE listing_id=? AND date BETWEEN ? AND ? ORDER BY date', listingId, from, to);
  const merged = new Map(rows.map((r) => [r.date, { ...r, units_ordered: 0, orders_count: 0, sales_amount: 0, refunds: 0 }]));
  for (const r of orderSalesRows(db, { listing_id: listingId, from, to }).items) {
    merged.set(r.name, { sessions: 0, page_views: 0, ad_spend: 0, ad_sales: 0, ad_clicks: 0, ad_impressions: 0, ...merged.get(r.name), date: r.name, listing_id: listingId, units_ordered: r.units, orders_count: r.orders, sales_amount: r.sales_native, refunds: r.refunds });
  }
  return [...merged.values()].sort((a,b) => a.date.localeCompare(b.date));
}

// ── overview (sales board header) ────────────────────────────────────────

routes.get('/overview', requirePerm('ops:sales_board:read'), (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ from: z.string().optional(), to: z.string().optional(), store_id: z.coerce.number().optional() }));
  const to = q.to ?? new Date().toISOString().slice(0, 10);
  const from = q.from ?? new Date(new Date(`${to}T00:00:00Z`).getTime() - 29 * 86400000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw badRequest('日期范围不正确');
  const filters: string[] = [];
  const storeParams: unknown[] = [];
  appendStoreScope(c, 'l.store_id', filters, storeParams);
  if (q.store_id) filters.push('l.store_id = ?'), storeParams.push(q.store_id);
  const storeFilter = filters.length ? `AND ${filters.join(' AND ')}` : '';
  const params = [from, to, ...storeParams];
  // 广告日表使用店铺币种换算；销售数据在返回前改由实际订单历史汇率计算。
  const FROM = `FROM listing_daily_stats d JOIN listings l ON l.id = d.listing_id JOIN stores s ON s.id = l.store_id LEFT JOIN exchange_rates r ON r.currency = s.currency`;
  const totals = db.get<{ units: number; sales_cny: number; ad_cny: number; ad_sales_cny: number; sessions: number; orders: number; refunds: number }>(
    `SELECT SUM(d.units_ordered) units, SUM(d.sales_amount * COALESCE(r.rate, 1)) sales_cny, SUM(d.ad_spend * COALESCE(r.rate, 1)) ad_cny, SUM(d.ad_sales * COALESCE(r.rate, 1)) ad_sales_cny, SUM(d.sessions) sessions, SUM(d.orders_count) orders, SUM(d.refunds) refunds ${FROM} WHERE d.date BETWEEN ? AND ? ${storeFilter}`,
    ...params,
  );
  const prevDays = Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86400000) + 1;
  const prevFrom = new Date(new Date(`${from}T00:00:00Z`).getTime() - prevDays * 86400000).toISOString().slice(0, 10);
  const prevTo = new Date(new Date(`${from}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  const prev = db.get<{ units: number; sales_cny: number; ad_cny: number; ad_sales_cny: number; sessions: number }>(`SELECT SUM(d.units_ordered) units, SUM(d.sales_amount * COALESCE(r.rate, 1)) sales_cny, SUM(d.ad_spend * COALESCE(r.rate, 1)) ad_cny, SUM(d.ad_sales * COALESCE(r.rate, 1)) ad_sales_cny, SUM(d.sessions) sessions ${FROM} WHERE d.date BETWEEN ? AND ? ${storeFilter}`, prevFrom, prevTo, ...storeParams);
  const byStore = db.all<{ store_id: number; name: string; marketplace: string; currency: string; units: number; sales_cny: number; ad_cny: number; ad_sales_cny: number; sales: number }>(`SELECT l.store_id, s.name, s.marketplace, s.currency, SUM(d.units_ordered) units, SUM(d.sales_amount * COALESCE(r.rate, 1)) sales_cny, SUM(d.ad_spend * COALESCE(r.rate, 1)) ad_cny, SUM(d.ad_sales * COALESCE(r.rate, 1)) ad_sales_cny, SUM(d.sales_amount) sales ${FROM} WHERE d.date BETWEEN ? AND ? ${storeFilter} GROUP BY l.store_id ORDER BY sales_cny DESC`, ...params);
  const daily = db.all<{ date: string; units: number; sales_cny: number; ad_cny: number; sessions: number }>(`SELECT d.date, SUM(d.units_ordered) units, SUM(d.sales_amount * COALESCE(r.rate, 1)) sales_cny, SUM(d.ad_spend * COALESCE(r.rate, 1)) ad_cny, SUM(d.sessions) sessions ${FROM} WHERE d.date BETWEEN ? AND ? ${storeFilter} GROUP BY d.date ORDER BY d.date`, ...params);
  const actual = (start: string, end: string, dimension = 'day') => orderSalesRows(db, { from: start, to: end, dimension, store_id: q.store_id }, c.get('user'));
  const sum = (report: ReturnType<typeof orderSalesRows>) => ({
    units: report.items.reduce((n, r) => n + Number(r.units ?? 0), 0),
    sales_cny: report.items.reduce((n, r) => n + Number(r.sales ?? 0), 0),
    refunds: report.items.reduce((n, r) => n + Number(r.refunds ?? 0), 0),
    orders: report.orders,
  });
  const current = actual(from, to), previous = actual(prevFrom, prevTo);
  const actualDaily = new Map(daily.map((r) => [r.date, { ...r, units: 0, sales_cny: 0 }]));
  for (const r of current.items) actualDaily.set(r.name, { ...actualDaily.get(r.name), date: r.name, units: r.units, sales_cny: r.sales, ad_cny: actualDaily.get(r.name)?.ad_cny ?? 0, sessions: actualDaily.get(r.name)?.sessions ?? 0 });
  const actualStores = new Map(byStore.map((r) => [r.store_id, { ...r, units: 0, sales_cny: 0, sales: 0 }]));
  for (const r of actual(from, to, 'store').items) {
    const store = db.findById<any>('stores', r.store_id);
    actualStores.set(r.store_id, { ...store, ...actualStores.get(r.store_id), store_id: r.store_id, units: r.units, sales_cny: r.sales, sales: r.sales_native, ad_cny: actualStores.get(r.store_id)?.ad_cny ?? 0, ad_sales_cny: actualStores.get(r.store_id)?.ad_sales_cny ?? 0 });
  }
  const actualTop = actual(from, to, 'listing').items.filter((r) => r.listing_id).sort((a, b) => b.sales - a.sales).slice(0, 10).map((r) => {
    const listing = db.findById<any>('listings', r.listing_id);
    return { listing_id: listing.id, title: listing.title, msku: listing.msku, asin: listing.asin, store_id: listing.store_id, currency: listing.currency, units: r.units, sales_cny: r.sales, sales: r.sales_native };
  });
  return ok(c, { from, to, totals: { ...totals, ...sum(current) }, previous: { ...prev, ...sum(previous) }, daily: [...actualDaily.values()].sort((a,b) => a.date.localeCompare(b.date)), by_store: [...actualStores.values()].sort((a,b) => b.sales_cny-a.sales_cny), top_listings: actualTop });
});

// ── listings ─────────────────────────────────────────────────────────────

const LISTING_SELECT = `SELECT l.*, s.sku, s.spu, s.name AS sku_name, s.unit_cost, s.weight_g, p.name AS product_name, st.name AS store_name, st.code AS store_code, st.marketplace, st.platform, u.name AS owner_name,
  (SELECT d.fba_available FROM listing_daily_stats d WHERE d.listing_id = l.id ORDER BY d.date DESC LIMIT 1) AS fba_available,
  (SELECT d.fba_inbound FROM listing_daily_stats d WHERE d.listing_id = l.id ORDER BY d.date DESC LIMIT 1) AS fba_inbound,
  (SELECT SUM(i.qty) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.listing_id=l.id AND o.status NOT IN ('cancelled','canceled') AND o.purchase_date BETWEEN date('now','-29 day') AND date('now')) AS units_30d,
  (SELECT d1.bsr FROM listing_daily_stats d1 WHERE d1.listing_id = l.id ORDER BY d1.date DESC LIMIT 1) AS bsr_latest,
  (SELECT d2.buybox_pct FROM listing_daily_stats d2 WHERE d2.listing_id = l.id ORDER BY d2.date DESC LIMIT 1) AS buybox_latest,
  (SELECT d3.seller_count FROM listing_daily_stats d3 WHERE d3.listing_id = l.id ORDER BY d3.date DESC LIMIT 1) AS seller_count_latest
  FROM listings l JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id JOIN stores st ON st.id = l.store_id LEFT JOIN users u ON u.id = l.owner_id`;

const listingQuery = z.object({ keyword: z.string().optional(), store_id: z.coerce.number().optional(), marketplace: z.string().optional(), platform: z.string().optional(), status: z.string().optional(), owner_id: z.coerce.number().optional(), fulfillment: z.string().optional(), hijacked: z.string().optional(), category_id: z.coerce.number().optional(), sku: z.string().optional(), tag_id: z.coerce.number().optional(), min_price: z.coerce.number().optional(), max_price: z.coerce.number().optional() });

function listingWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, listingQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  appendStoreScope(c, 'l.store_id', parts, params);
  if (q.keyword) parts.push('(l.title LIKE ? OR l.msku LIKE ? OR l.asin LIKE ? OR s.sku LIKE ? OR l.parent_asin LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.store_id) parts.push('l.store_id = ?'), params.push(q.store_id);
  if (q.marketplace) parts.push('st.marketplace = ?'), params.push(q.marketplace);
  if (q.platform) parts.push('st.platform = ?'), params.push(q.platform);
  if (q.status) parts.push('l.status = ?'), params.push(q.status);
  if (q.owner_id) parts.push('l.owner_id = ?'), params.push(q.owner_id);
  if (q.fulfillment) parts.push('l.fulfillment = ?'), params.push(q.fulfillment);
  if (q.category_id) parts.push('p.category_id = ?'), params.push(q.category_id);
  if (q.sku) parts.push('s.sku = ?'), params.push(q.sku);
  if (q.tag_id) parts.push('l.tag_ids LIKE ?'), params.push(`%${q.tag_id}%`);
  if (q.min_price !== undefined) parts.push('l.price >= ?'), params.push(q.min_price);
  if (q.max_price !== undefined) parts.push('l.price <= ?'), params.push(q.max_price);
  if (q.hijacked === '1') parts.push('l.seller_count > 1');
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

function decorateListing(r: Record<string, unknown>) {
  return { ...r, tag_ids: maybeJson(r.tag_ids, []), variation: maybeJson(r.variation, {}), units_30d: r.units_30d === null ? 0 : Math.round(Number(r.units_30d)) };
}

routes.get('/listings', requirePerm('ops:listing:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const where = listingWhere(c);
  if (c.req.query('export')) {
    const rows = db.all(`${LISTING_SELECT}${where.sql} ORDER BY l.id`, ...where.params).map(decorateListing);
    return exportData(c, { filename: 'listings', columns: ['store_name', 'msku', 'asin', 'parent_asin', 'sku', 'title', 'price', 'currency', 'status', 'rating', 'reviews_count', 'bsr', 'fba_available', 'fba_inbound', 'units_30d', 'owner_name', 'fulfillment'], labels: ['店铺', 'MSKU', 'ASIN', '父ASIN', '本地SKU', '标题', '售价', '币种', '状态', '评分', '评论数', 'BSR', 'FBA可售', 'FBA在途', '近30天销量', '负责人', '配送方式'], rows });
  }
  const sortMap: Record<string, string> = { sales: 'units_30d', store: 'store_name', owner: 'owner_name' };
  const allowed = new Set(['id', 'msku', 'asin', 'title', 'price', 'status', 'rating', 'reviews_count', 'bsr', 'buybox_pct', 'seller_count', 'launch_date', 'created_at', 'units_30d', 'fba_available']);
  const order = sort.map((s) => {
    const key = s.replace(/^-/, '');
    const col = sortMap[key] ?? (allowed.has(key) ? (['units_30d', 'fba_available'].includes(key) ? key : `l.${key}`) : null);
    return col ? `${col} ${s.startsWith('-') ? 'DESC' : 'ASC'}` : null;
  }).filter((x): x is string => !!x);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM listings l JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id JOIN stores st ON st.id = l.store_id${where.sql}`, ...where.params)!.n;
  const items = db.all(`${LISTING_SELECT}${where.sql} ORDER BY ${order.length ? order.join(', ') : 'l.id'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize).map(decorateListing);
  const summaryParts: string[] = [];
  const sp: unknown[] = [];
  appendStoreScope(c, 'l.store_id', summaryParts, sp);
  if (c.req.query('store_id')) summaryParts.push('l.store_id = ?'), sp.push(Number(c.req.query('store_id')));
  const base = `FROM listings l JOIN stores st ON st.id = l.store_id WHERE ${summaryParts.length ? summaryParts.join(' AND ') : '1=1'}`;
  const summary = {
    total: db.get<{ n: number }>(`SELECT COUNT(*) n ${base}`, ...sp)!.n,
    active: db.get<{ n: number }>(`SELECT COUNT(*) n ${base} AND l.status = 'active'`, ...sp)!.n,
    suppressed: db.get<{ n: number }>(`SELECT COUNT(*) n ${base} AND l.status = 'suppressed'`, ...sp)!.n,
    hijacked: db.get<{ n: number }>(`SELECT COUNT(*) n ${base} AND l.seller_count > 1`, ...sp)!.n,
    low_stock: db.get<{ n: number }>(`SELECT COUNT(*) n ${base} AND l.status = 'active' AND EXISTS (SELECT 1 FROM listing_daily_stats d WHERE d.listing_id = l.id AND d.date = (SELECT MAX(date) FROM listing_daily_stats) AND d.fba_available < 15)`, ...sp)!.n,
  };
  return paged(c, { items, total, page, pageSize }, { summary });
});

routes.get('/listings/options', requirePerm('ops:listing:read'), (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), store_id: z.coerce.number().optional(), limit: z.coerce.number().optional() }));
  const limit = Math.min(q.limit ?? 500, 2000);
  const parts = ["l.status <> 'closed'"];
  const params: unknown[] = [];
  appendStoreScope(c, 'l.store_id', parts, params);
  if (q.store_id) parts.push('l.store_id = ?'), params.push(q.store_id);
  if (q.keyword) parts.push('(l.msku LIKE ? OR l.asin LIKE ? OR l.title LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  return ok(c, db.all(`SELECT l.id, l.msku, l.asin, l.title, l.price, l.currency, l.store_id, l.status, l.sku_id FROM listings l WHERE ${parts.join(' AND ')} ORDER BY l.id LIMIT ?`, ...params, limit));
});

routes.get('/listings/:id', requirePerm('ops:listing:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.get(`${LISTING_SELECT} WHERE l.id = ?`, id);
  if (!row) throw notFound('Listing 不存在');
  const q = parseQuery(c, z.object({ days: z.coerce.number().optional() }));
  const days = Math.max(1, Math.min(q.days ?? 30, 365));
  const to = new Date().toISOString().slice(0,10);
  const from = new Date(new Date(`${to}T00:00:00Z`).getTime()-(days-1)*86400000).toISOString().slice(0,10);
  const daily = listingDaily(db, id, from, to);
  const from30 = new Date(new Date(`${to}T00:00:00Z`).getTime()-29*86400000).toISOString().slice(0,10);
  const totals = listingDaily(db,id,from30,to).reduce((t,r) => ({ units: t.units+Number(r.units_ordered??0),sales:t.sales+Number(r.sales_amount??0),sessions:t.sessions+Number(r.sessions??0),page_views:t.page_views+Number(r.page_views??0),ad_spend:t.ad_spend+Number(r.ad_spend??0),ad_sales:t.ad_sales+Number(r.ad_sales??0),refunds:t.refunds+Number(r.refunds??0) }), {units:0,sales:0,sessions:0,page_views:0,ad_spend:0,ad_sales:0,refunds:0});
  const logs = db.all('SELECT g.*, u.name AS author_name FROM operations_logs g LEFT JOIN users u ON u.id = g.author_id WHERE g.listing_id = ? ORDER BY g.date DESC, g.id DESC LIMIT 20', id).map((g) => ({ ...g, images: maybeJson(g.images, []) }));
  const promotions = db.all('SELECT * FROM promotions WHERE listing_id = ? ORDER BY start_date DESC LIMIT 10', id);
  return ok(c, { ...decorateListing(row), daily, totals_30d: totals, logs, promotions, tags: maybeJson(row.tag_ids, []).map((t: number) => db.get('SELECT id, name, color FROM tags WHERE id = ?', t)) });
});

routes.get('/listings/:id/daily', requirePerm('ops:listing:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const q = parseQuery(c, z.object({ from: z.string(), to: z.string() }));
  return ok(c, listingDaily(db, id, q.from, q.to));
});

const listingBody = z.object({
  store_id: z.number(),
  msku: z.string().min(1),
  asin: z.string().min(1),
  parent_asin: z.string().optional(),
  fnsku: z.string().optional(),
  sku_id: z.number(),
  title: z.string().min(1),
  price: z.number().positive(),
  currency: z.string().optional(),
  status: z.enum(['active', 'inactive', 'suppressed', 'closed']).optional(),
  owner_id: z.number().nullable().optional(),
  seller_type: z.enum(['SC', 'VC']).optional(),
  fulfillment: z.enum(['FBA', 'FBM']).optional(),
  is_transparency: z.boolean().optional(),
  tag_ids: z.array(z.number()).optional(),
  launch_date: z.string().optional(),
  notes: z.string().optional(),
});

routes.post('/listings', requirePerm('ops:listing:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, listingBody);
  const store = db.findById<{ currency: string }>('stores', body.store_id);
  if (!store) throw badRequest('店铺不存在');
  if (!db.findById('skus', body.sku_id)) throw badRequest('SKU 不存在');
  const row = db.insert<{ id: number }>('listings', { ...body, currency: body.currency ?? store.currency, status: body.status ?? 'active', owner_id: body.owner_id ?? null, tag_ids: body.tag_ids ?? [], open_date: body.launch_date ?? new Date().toISOString().slice(0, 10), variation: {} });
  return ok(c, db.get(`${LISTING_SELECT} WHERE l.id = ?`, row.id), 201);
});

routes.put('/listings/:id', requirePerm('ops:listing:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const existing = db.findById<{ price: number; title: string }>('listings', id);
  if (!existing) throw notFound('Listing 不存在');
  const body = await parseBody(c, listingBody.partial());
  if (body.price !== undefined && body.price !== existing.price) {
    db.insert('operations_logs', { listing_id: id, date: new Date().toISOString().slice(0, 10), type: 'price', content: `售价由 ${existing.price} 调整为 ${body.price}`, images: [], author_id: c.get('user').id, auto: 0 });
  }
  db.update('listings', id, body);
  return ok(c, db.get(`${LISTING_SELECT} WHERE l.id = ?`, id));
});

routes.post('/listings/bulk', requirePerm('ops:listing:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ ids: z.array(z.number()).min(1), patch: z.object({ price_pct: z.number().optional(), status: z.enum(['active', 'inactive']).optional(), owner_id: z.number().nullable().optional(), add_tag_id: z.number().optional(), remove_tag_id: z.number().optional() }) }));
  let changed = 0;
  db.tx(() => {
    for (const id of body.ids) {
      const l = db.findById<{ price: number; tag_ids: string[] }>('listings', id);
      if (!l) continue;
      const patch: Record<string, unknown> = {};
      if (body.patch.price_pct !== undefined) {
        const newPrice = Math.round(l.price * (1 + body.patch.price_pct / 100) * 100) / 100;
        patch.price = newPrice;
        db.insert('operations_logs', { listing_id: id, date: new Date().toISOString().slice(0, 10), type: 'price', content: `批量调价 ${body.patch.price_pct > 0 ? '+' : ''}${body.patch.price_pct}%：${l.price} → ${newPrice}`, images: [], author_id: c.get('user').id, auto: 0 });
      }
      if (body.patch.status) patch.status = body.patch.status;
      if (body.patch.owner_id !== undefined) patch.owner_id = body.patch.owner_id;
      const tags = maybeJson<number[]>(l.tag_ids, []);
      if (body.patch.add_tag_id && !tags.includes(body.patch.add_tag_id)) patch.tag_ids = [...tags, body.patch.add_tag_id];
      if (body.patch.remove_tag_id) patch.tag_ids = tags.filter((t) => t !== body.patch.remove_tag_id);
      if (Object.keys(patch).length) {
        db.update('listings', id, patch);
        changed++;
      }
    }
  });
  return ok(c, { changed });
});

routes.delete('/listings/:id', requirePerm('ops:listing:delete'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('listings', id)) throw notFound('Listing 不存在');
  if (db.count('order_items', { listing_id: id })) throw conflict('该 Listing 已有订单，不能删除，请改为关闭');
  db.run('DELETE FROM listing_daily_stats WHERE listing_id = ?', id);
  db.run('DELETE FROM operations_logs WHERE listing_id = ?', id);
  db.run('UPDATE promotions SET listing_id = NULL WHERE listing_id = ?', id);
  db.delete('listings', id);
  return ok(c, null);
});

// ── operations logs (运营日志) ──────────────────────────────────────────

routes.get('/ops-logs', requirePerm('tools:ops_log:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-date', '-id'] });
  const q = parseQuery(c, z.object({ listing_id: z.coerce.number().optional(), type: z.string().optional(), from: z.string().optional(), to: z.string().optional(), keyword: z.string().optional() }));
  const where: CondList = [];
  const ids = allowedStores(c);
  if (ids) {
    const listings = db.all<{id: number}>(`SELECT id FROM listings WHERE store_id IN (${ids.map(() => '?').join(',') || 'NULL'})`, ...ids).map((r) => r.id);
    const visible = db.all<{id:number}>(`SELECT id FROM operations_logs WHERE listing_id IN (${listings.map(() => '?').join(',') || 'NULL'}) OR (listing_id IS NULL AND author_id=?)`, ...listings, c.get('user').id).map((r) => r.id);
    where.push({field:'id',op:'in',value:visible});
  }
  if (q.listing_id) where.push({ field: 'listing_id', value: q.listing_id });
  if (q.type) where.push({ field: 'type', value: q.type });
  if (q.from) where.push({ field: 'date', op: 'gte', value: q.from });
  if (q.to) where.push({ field: 'date', op: 'lte', value: q.to });
  if (q.keyword) where.push({ field: 'content', op: 'like', value: `%${q.keyword}%` });
  const result = db.paginate('operations_logs', page, pageSize, { where, orderBy: sort });
  return paged(c, { ...result, items: result.items.map((g) => ({ ...g, images: maybeJson(g.images, []), author_name: g.author_id ? db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', g.author_id)?.name : null, listing_title: g.listing_id ? db.get<{ title: string; msku: string }>('SELECT title, msku FROM listings WHERE id = ?', g.listing_id) : null })) });
});

routes.post('/ops-logs', requirePerm('tools:ops_log:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ listing_id: z.number().nullable().optional(), date: z.string().default(new Date().toISOString().slice(0, 10)), type: z.enum(['note', 'price', 'ad', 'stock', 'promotion', 'listing']).default('note'), content: z.string().min(1, '请输入内容'), images: z.array(z.string()).default([]) }));
  return ok(c, db.insert('operations_logs', { ...body, author_id: c.get('user').id, auto: 0 }), 201);
});

routes.put('/ops-logs/:id', requirePerm('tools:ops_log:write'), async (c) => ok(c, c.get('db').update('operations_logs', idParam(c), await parseBody(c, z.object({ content: z.string().optional(), type: z.string().optional(), images: z.array(z.string()).optional() }).partial()))));

routes.delete('/ops-logs/:id', requirePerm('tools:ops_log:write'), (c) => {
  c.get('db').delete('operations_logs', idParam(c));
  return ok(c, null);
});

import { ordersRouter } from './routes/orders.ts';
import { customersRouter } from './routes/customers.ts';
routes.route('/', ordersRouter);
routes.route('/', customersRouter);

export default routes;
export const label = '销售';
export const description = 'Listing、订单、自发货规则、波次、客户、促销与运营日志';
