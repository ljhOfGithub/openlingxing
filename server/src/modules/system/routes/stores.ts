import { Hono } from 'hono';
import { z } from 'zod';
import { PLATFORMS } from '../../../../../shared/platforms.ts';
import { MARKETPLACES } from '../../../../../shared/marketplaces.ts';
import { badRequest, conflict, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../../lib/http.ts';
import type { AppContext, AppEnv, AuthUser } from '../../../lib/http.ts';
import type { Db } from '../../../db/db.ts';
import { canSeeStore, storeScopeSql } from '../../../core/middleware.ts';

export const stores = new Hono<AppEnv>();

/** Hooks the platform/sync module registers to actually pull data from a store. */
export type StoreSyncHook = (ctx: { db: Db; store: StoreRow; tasks?: string[]; triggeredBy: string }) => { task: string; status: string; message?: string; records?: number }[];
const syncHooks: StoreSyncHook[] = [];
export function registerStoreSync(hook: StoreSyncHook): void {
  syncHooks.push(hook);
}

export interface StoreRow {
  id: number;
  name: string;
  code: string | null;
  platform: string;
  marketplace: string;
  seller_id: string | null;
  seller_name: string | null;
  region: string;
  currency: string;
  timezone: string | null;
  status: string;
  auth_status: string;
  authorized_at: string | null;
  token_expires_at: string | null;
  email_bound: boolean;
  ads_authorized: boolean;
  owner_id: number | null;
  country: string | null;
  config: Record<string, unknown>;
  notes: string | null;
  created_at: string;
}

export function getStore(db: Db, id: number): StoreRow {
  const row = db.findById<StoreRow>('stores', id);
  if (!row) throw notFound('店铺不存在');
  return row;
}

const STORE_SELECT = `SELECT s.*, u.name AS owner_name,
  (SELECT COUNT(*) FROM listings l WHERE l.store_id = s.id) AS listings_count,
  (SELECT COUNT(*) FROM orders o WHERE o.store_id = s.id) AS orders_count
  FROM stores s LEFT JOIN users u ON u.id = s.owner_id`;

export function visibleStores(db: Db, user: AuthUser): StoreRow[] {
  const scope = storeScopeSql(user, 's.id');
  return db.all<StoreRow>(`SELECT s.* FROM stores s ${scope ? `WHERE ${scope.sql}` : ''} ORDER BY s.id`, ...(scope?.params ?? []));
}

const storeQuery = z.object({ keyword: z.string().optional(), platform: z.string().optional(), marketplace: z.string().optional(), status: z.string().optional(), auth_status: z.string().optional(), owner_id: z.coerce.number().optional() });

function storeWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, storeQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) {
    parts.push('(s.name LIKE ? OR s.code LIKE ? OR s.seller_id LIKE ? OR s.seller_name LIKE ?)');
    params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  }
  if (q.platform) parts.push('s.platform = ?'), params.push(q.platform);
  if (q.marketplace) parts.push('s.marketplace = ?'), params.push(q.marketplace);
  if (q.status) parts.push('s.status = ?'), params.push(q.status);
  if (q.auth_status) parts.push('s.auth_status = ?'), params.push(q.auth_status);
  if (q.owner_id) parts.push('s.owner_id = ?'), params.push(q.owner_id);
  const scope = storeScopeSql(c.get('user'), 's.id');
  if (scope) parts.push(scope.sql), params.push(...scope.params);
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

stores.get('/', requirePerm('platform:store:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['id'] });
  const where = storeWhere(c);
  const allowed = new Set(['id', 'name', 'code', 'platform', 'marketplace', 'status', 'auth_status', 'created_at']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `s.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM stores s${where.sql}`, ...where.params)!.n;
  const items = db.all<StoreRow>(`${STORE_SELECT}${where.sql} ORDER BY ${order.length ? order.join(', ') : 's.id'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize);
  return paged(c, { items, total, page, pageSize }, { summary: storeSummary(db, c.get('user')) });
});

function storeSummary(db: Db, user: AuthUser) {
  const scope = storeScopeSql(user, 's.id');
  const rows = db.all<{ status: string; auth_status: string; n: number }>(`SELECT s.status, s.auth_status, COUNT(*) AS n FROM stores s ${scope ? `WHERE ${scope.sql}` : ''} GROUP BY s.status, s.auth_status`, ...(scope?.params ?? []));
  return rows.reduce((acc, r) => ({ ...acc, [`${r.status}_${r.auth_status}`]: r.n, total: (acc.total ?? 0) + r.n }), {} as Record<string, number>);
}

stores.get('/options', (c) => {
  const db = c.get('db');
  const rows = visibleStores(db, c.get('user'));
  return ok(c, rows.map((s) => ({ id: s.id, name: s.name, platform: s.platform, marketplace: s.marketplace, currency: s.currency, status: s.status, region: s.region })));
});

stores.get('/platforms', (c) => ok(c, PLATFORMS));

stores.get('/sync-logs', requirePerm('platform:sync:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-created_at'] });
  const q = parseQuery(c, z.object({ store_id: z.coerce.number().optional(), task: z.string().optional(), status: z.string().optional() }));
  const where = [];
  if (q.store_id) where.push({ field: 'store_id', value: q.store_id });
  if (q.task) where.push({ field: 'task', value: q.task });
  if (q.status) where.push({ field: 'status', value: q.status });
  const result = db.paginate('store_sync_logs', page, pageSize, { where, orderBy: sort });
  return paged(c, { ...result, items: result.items.map((l) => ({ ...l, store_name: db.get<{ name: string }>('SELECT name FROM stores WHERE id = ?', l.store_id)?.name })) });
});

stores.get('/:id', requirePerm('platform:store:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.get<StoreRow>(`${STORE_SELECT} WHERE s.id = ?`, id);
  if (!row) throw notFound('店铺不存在');
  if (!canSeeStore(c.get('user'), id)) throw notFound('店铺不存在');
  return ok(c, row);
});

const storeBody = z.object({
  name: z.string().min(1, '请输入店铺名称'),
  code: z.string().optional(),
  platform: z.string().min(1),
  marketplace: z.string().min(2),
  seller_id: z.string().optional(),
  seller_name: z.string().optional(),
  owner_id: z.number().nullable().optional(),
  country: z.string().optional(),
  email_bound: z.boolean().optional(),
  ads_authorized: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

function marketplaceMeta(code: string) {
  const mp = MARKETPLACES.find((m) => m.code === code.toUpperCase()) ?? MARKETPLACES[0]!;
  return { marketplace: mp.code, region: mp.region, currency: mp.currency, timezone: mp.timezone };
}

stores.post('/', requirePerm('platform:store:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, storeBody);
  if (!PLATFORMS.some((p) => p.code === body.platform)) throw badRequest('不支持的平台');
  const row = db.insert<StoreRow>('stores', {
    ...body,
    ...marketplaceMeta(body.marketplace),
    status: body.status ?? 'active',
    auth_status: 'pending',
  });
  return ok(c, row, 201);
});

stores.put('/:id', requirePerm('platform:store:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const existing = getStore(db, id);
  const body = await parseBody(c, storeBody.partial());
  const marketplace = body.marketplace ? marketplaceMeta(body.marketplace) : {};
  return ok(c, db.update<StoreRow>('stores', id, { ...body, ...marketplace }));
});

stores.delete('/:id', requirePerm('platform:store:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  getStore(db, id);
  if (db.count('orders', { store_id: id }) || db.count('listings', { store_id: id })) throw conflict('该店铺下已有 Listing 或订单数据，请先停用而不是删除');
  db.run('DELETE FROM store_sync_logs WHERE store_id = ?', id);
  db.delete('stores', id);
  return ok(c, null);
});

/** Simulated platform authorisation: validates the seller id, marks the store connected and expires the token in a year. */
stores.post('/:id/authorize', requirePerm('platform:store:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const store = getStore(db, id);
  if (!store.seller_id) throw badRequest('请先填写 Seller ID');
  const body = await parseBody(c, z.object({ ads: z.boolean().optional(), email: z.boolean().optional() }).optional());
  const now = new Date();
  db.update('stores', id, {
    auth_status: 'connected',
    authorized_at: now.toISOString(),
    token_expires_at: new Date(now.getTime() + 365 * 86400_000).toISOString(),
    ads_authorized: body?.ads ?? store.ads_authorized,
    email_bound: body?.email ?? store.email_bound,
  });
  db.insert('store_sync_logs', { store_id: id, task: 'authorize', status: 'success', message: `${store.platform} 授权成功`, records: 0, started_at: now.toISOString(), finished_at: now.toISOString(), triggered_by: c.get('user').username });
  return ok(c, getStore(db, id));
});

stores.post('/:id/sync', requirePerm('platform:sync:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const store = getStore(db, id);
  if (store.auth_status !== 'connected') throw badRequest('店铺尚未授权');
  const body = await parseBody(c, z.object({ tasks: z.array(z.string()).optional() }).optional()).catch(() => ({}) as { tasks?: string[] });
  const tasks = body?.tasks;
  const results = syncHooks.length ? syncHooks.flatMap((h) => h({ db, store, tasks, triggeredBy: c.get('user').username })) : [{ task: tasks?.join(',') ?? 'all', status: 'skipped', message: '未注册数据同步连接器', records: 0 }];
  return ok(c, results);
});

stores.get('/:id/sync-logs', requirePerm('platform:sync:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  getStore(db, id);
  return ok(c, db.all('SELECT * FROM store_sync_logs WHERE store_id = ? ORDER BY id DESC LIMIT 100', id));
});

