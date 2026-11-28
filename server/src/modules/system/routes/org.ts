import { Hono } from 'hono';
import { z } from 'zod';
import { PERMISSIONS, ROLE_PRESETS } from '../../../../../shared/permissions.ts';
import { MARKETPLACES } from '../../../../../shared/marketplaces.ts';
import { hashPassword } from '../../../lib/auth.ts';
import { badRequest, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../../lib/http.ts';
import type { AppEnv } from '../../../lib/http.ts';
import { notify } from '../../../core/routes.ts';
import type { CondList } from '../../../db/db.ts';

export const org = new Hono<AppEnv>();

const statusQuery = z.object({ status: z.string().optional() });

// ── departments ──────────────────────────────────────────────────────────

export function departmentTree(db: AppEnv['Variables']['db']) {
  const rows = db.all<{ id: number; name: string; code: string | null; parent_id: number | null; manager_id: number | null; sort: number; status: string; notes: string | null; manager_name?: string }>(
    'SELECT d.*, u.name AS manager_name, (SELECT COUNT(*) FROM users u2 WHERE u2.dept_id = d.id) AS headcount FROM departments d LEFT JOIN users u ON u.id = d.manager_id ORDER BY d.sort, d.id',
  );
  const byParent = new Map<number | null, typeof rows>();
  for (const r of rows) {
    const list = byParent.get(r.parent_id) ?? [];
    list.push(r);
    byParent.set(r.parent_id, list);
  }
  const build = (parent: number | null): Array<Omit<(typeof rows)[number], 'headcount'> & { headcount: number; children: unknown[] }> =>
    (byParent.get(parent) ?? []).map((r) => {
      const children = build(r.id);
      const headcount = (r as { headcount?: number }).headcount ?? 0;
      return { ...r, headcount, children };
    });
  return build(null);
}

org.get('/departments', requirePerm('system:department:read'), (c) => ok(c, departmentTree(c.get('db'))));

org.get('/departments/options', (c) => {
  const db = c.get('db');
  return ok(c, db.all('SELECT d.id, d.name, d.code, d.parent_id, (SELECT COUNT(*) FROM users u WHERE u.dept_id = d.id) AS headcount FROM departments d ORDER BY d.sort, d.id'));
});

const departmentBody = z.object({ name: z.string().min(1, '请输入部门名称'), code: z.string().optional(), parent_id: z.number().nullable().optional(), manager_id: z.number().nullable().optional(), sort: z.number().optional(), status: z.enum(['active', 'inactive']).optional(), notes: z.string().optional() });

org.post('/departments', requirePerm('system:department:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, departmentBody);
  return ok(c, db.insert('departments', body), 201);
});

org.put('/departments/:id', requirePerm('system:department:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const body = await parseBody(c, departmentBody.partial());
  if (body.parent_id === id) throw badRequest('上级部门不能是自己');
  return ok(c, db.update('departments', id, body));
});

org.delete('/departments/:id', requirePerm('system:department:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (db.count('users', { dept_id: id })) throw badRequest('该部门下仍有用户，无法删除');
  if (db.count('departments', { parent_id: id })) throw badRequest('该部门下仍有子部门，无法删除');
  db.delete('departments', id);
  return ok(c, null);
});

// ── roles ────────────────────────────────────────────────────────────────

org.get('/roles/permissions', (c) => ok(c, PERMISSIONS));

org.get('/roles/presets', (c) => ok(c, ROLE_PRESETS));

org.get('/roles', requirePerm('system:role:read'), (c) => {
  const db = c.get('db');
  const roles = db.all('SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS users_count FROM roles r ORDER BY r.sort, r.id');
  return ok(c, roles);
});

org.get('/roles/:id', requirePerm('system:role:read'), (c) => {
  const db = c.get('db');
  const role = db.findById('roles', idParam(c));
  if (!role) throw notFound('角色不存在');
  return ok(c, { ...role, users: db.all('SELECT id, username, name FROM users WHERE role_id = ? ORDER BY id', role.id) });
});

const roleBody = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/, '角色编码只能是小写字母、数字和下划线'),
  name: z.string().min(1, '请输入角色名称'),
  description: z.string().optional(),
  permissions: z.array(z.string()).default([]),
  data_scope: z
    .object({
      stores: z.union([z.literal('all'), z.array(z.number())]),
      products: z.union([z.literal('all'), z.array(z.number())]),
    })
    .optional(),
  sort: z.number().optional(),
});

org.post('/roles', requirePerm('system:role:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, roleBody);
  return ok(c, db.insert('roles', { ...body, code: body.code, is_system: 0 }), 201);
});

org.put('/roles/:id', requirePerm('system:role:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const role = db.findById<{ code: string; is_system: boolean }>('roles', id);
  if (!role) throw notFound('角色不存在');
  const body = await parseBody(c, roleBody.partial());
  if (role.code === 'admin' && body.permissions && !body.permissions.includes('*')) throw badRequest('超级管理员必须保留全部权限');
  return ok(c, db.update('roles', id, body));
});

org.delete('/roles/:id', requirePerm('system:role:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const role = db.findById<{ code: string; is_system: boolean }>('roles', id);
  if (!role) throw notFound('角色不存在');
  if (role.is_system) throw badRequest('系统预置角色不能删除');
  if (db.count('users', { role_id: id })) throw badRequest('该角色下仍有用户');
  db.delete('roles', id);
  return ok(c, null);
});

// ── users ────────────────────────────────────────────────────────────────

org.get('/users', requirePerm('system:user:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['id'] });
  const q = parseQuery(
    c,
    z.object({ keyword: z.string().optional(), dept_id: z.coerce.number().optional(), role_id: z.coerce.number().optional(), status: z.string().optional() }),
  );
  const where: CondList = [];
  if (q.keyword) where.push({ or: [{ field: 'username', op: 'like', value: `%${q.keyword}%` }, { field: 'name', op: 'like', value: `%${q.keyword}%` }, { field: 'email', op: 'like', value: `%${q.keyword}%` }] });
  if (q.dept_id) where.push({ field: 'dept_id', value: q.dept_id });
  if (q.role_id) where.push({ field: 'role_id', value: q.role_id });
  if (q.status) where.push({ field: 'status', value: q.status });
  const sortMap: Record<string, string> = { role_name: 'role_id', dept_name: 'dept_id' };
  const orderBy = sort.map((s) => (sortMap[s.replace(/^-/, '')] ? (s.startsWith('-') ? `-${sortMap[s.slice(1)]!}` : sortMap[s]) : s));
  const result = db.paginate('users', page, pageSize, { where, orderBy });
  const items = result.items.map((u) => {
    const role = db.get<{ code: string; name: string }>('SELECT code, name FROM roles WHERE id = ?', u.role_id);
    const dept = u.dept_id ? db.get<{ name: string }>('SELECT name FROM departments WHERE id = ?', u.dept_id) : undefined;
    const { password_hash: _ph, ...safe } = u;
    return { ...safe, role_code: role?.code, role_name: role?.name, dept_name: dept?.name };
  });
  return paged(c, { ...result, items });
});

org.get('/users/options', (c) =>
  ok(
    c,
    c.get('db').all("SELECT u.id, u.username, u.name, u.title, u.dept_id, d.name AS dept_name, r.name AS role_name FROM users u LEFT JOIN departments d ON d.id = u.dept_id LEFT JOIN roles r ON r.id = u.role_id WHERE u.status = 'active' ORDER BY u.id"),
  ),
);

const userBody = z.object({
  username: z.string().regex(/^[a-zA-Z0-9_.@-]{2,40}$/, '用户名 2-40 位，仅字母数字 _ . @ -'),
  password: z.string().min(6, '密码至少 6 位').optional(),
  name: z.string().min(1, '请输入姓名'),
  email: z.string().optional(),
  phone: z.string().optional(),
  title: z.string().optional(),
  dept_id: z.number().nullable().optional(),
  role_id: z.number(),
  status: z.enum(['active', 'disabled']).optional(),
});

org.post('/users', requirePerm('system:user:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, userBody);
  if (!db.findById('roles', body.role_id)) throw badRequest('角色不存在');
  const { password, ...rest } = body;
  const row = db.insert('users', { ...rest, status: rest.status ?? 'active', password_hash: hashPassword(password ?? 'ChangeMe123!') });
  const { password_hash: _ph, ...safe } = row;
  return ok(c, safe, 201);
});

org.put('/users/:id', requirePerm('system:user:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const existing = db.findById<{ is_system: boolean; status: string }>('users', id);
  if (!existing) throw notFound('用户不存在');
  const body = await parseBody(c, userBody.partial());
  if (body.role_id && !db.findById('roles', body.role_id)) throw badRequest('角色不存在');
  if (existing.is_system && body.status === 'disabled') throw badRequest('不能停用系统管理员');
  const { password, ...rest } = body;
  const row = db.update('users', id, { ...rest, ...(password ? { password_hash: hashPassword(password) } : {}) });
  if (body.status === 'disabled') db.run('DELETE FROM sessions WHERE user_id = ?', id);
  const { password_hash: _ph, ...safe } = row;
  return ok(c, safe);
});

org.post('/users/:id/reset-password', requirePerm('system:user:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const body = await parseBody(c, z.object({ password: z.string().min(6, '密码至少 6 位') }));
  const changes = db.updateWhere('users', { password_hash: hashPassword(body.password) }, { id });
  if (!changes) throw notFound('用户不存在');
  db.run('DELETE FROM sessions WHERE user_id = ?', id);
  return ok(c, null);
});

org.delete('/users/:id', requirePerm('system:user:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const existing = db.findById<{ is_system: boolean }>('users', id);
  if (!existing) throw notFound('用户不存在');
  if (existing.is_system) throw badRequest('系统管理员不能删除');
  if (id === c.get('user').id) throw badRequest('不能删除当前登录账号');
  db.run('DELETE FROM sessions WHERE user_id = ?', id);
  db.delete('users', id);
  return ok(c, null);
});

// ── tags ─────────────────────────────────────────────────────────────────

const TAG_TYPES = ['product', 'listing', 'order', 'performance', 'custom'] as const;

org.get('/tags', (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ type: z.string().optional() }));
  return ok(c, db.find('tags', { where: q.type ? [{ field: 'type', value: q.type }] : [], orderBy: ['type', 'sort', 'id'] }));
});

org.get('/tags/types', (c) => ok(c, TAG_TYPES));

org.post('/tags', requirePerm('system:tag:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ name: z.string().min(1), type: z.enum(TAG_TYPES).default('custom'), color: z.string().default('blue'), sort: z.number().default(0), notes: z.string().optional() }));
  return ok(c, db.insert('tags', body), 201);
});

org.put('/tags/:id', requirePerm('system:tag:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ name: z.string().min(1).optional(), type: z.enum(TAG_TYPES).optional(), color: z.string().optional(), sort: z.number().optional(), notes: z.string().optional() }));
  return ok(c, db.update('tags', idParam(c), body));
});

org.delete('/tags/:id', requirePerm('system:tag:write'), (c) => {
  c.get('db').delete('tags', idParam(c));
  return ok(c, null);
});

// ── dictionaries ─────────────────────────────────────────────────────────

org.get('/dictionaries', (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ type: z.string().optional() }));
  return ok(c, db.find('dictionaries', { where: q.type ? [{ field: 'type', value: q.type }] : [], orderBy: ['type', 'sort', 'code'] }));
});

org.post('/dictionaries', requirePerm('system:dict:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ type: z.string().min(1), code: z.string().min(1), label: z.string().min(1), color: z.string().optional(), sort: z.number().default(0), extra: z.unknown().optional() }));
  return ok(c, db.insert('dictionaries', body), 201);
});

org.put('/dictionaries/:id', requirePerm('system:dict:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ code: z.string().optional(), label: z.string().optional(), color: z.string().optional(), sort: z.number().optional(), extra: z.unknown().optional() }));
  return ok(c, db.update('dictionaries', idParam(c), body));
});

org.delete('/dictionaries/:id', requirePerm('system:dict:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.findById<{ id: number; is_system: boolean }>('dictionaries', id);
  if (!row) throw notFound('字典项不存在');
  if (row.is_system) throw badRequest('系统字典项不能删除');
  db.delete('dictionaries', row.id);
  return ok(c, null);
});

// ── notification settings ────────────────────────────────────────────────

org.get('/notification-settings', requirePerm('system:notification_setting:read'), (c) => ok(c, c.get('db').all('SELECT * FROM notification_settings ORDER BY event')));

org.put('/notification-settings/:event', requirePerm('system:notification_setting:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ channels: z.array(z.string()).default([]), recipients: z.array(z.number()).default([]), enabled: z.boolean().default(true), min_level: z.enum(['info', 'warn', 'critical']).default('info'), config: z.record(z.string(), z.unknown()).default({}) }));
  const event = c.req.param('event');
  const existing = db.get('SELECT id FROM notification_settings WHERE event = ?', event);
  if (existing) db.run('UPDATE notification_settings SET channels = ?, recipients = ?, enabled = ?, min_level = ?, config = ? WHERE event = ?', JSON.stringify(body.channels), JSON.stringify(body.recipients), body.enabled ? 1 : 0, body.min_level, JSON.stringify(body.config), event);
  else db.insert('notification_settings', { event, ...body });
  return ok(c, db.get('SELECT * FROM notification_settings WHERE event = ?', event));
});

// ── subscription ─────────────────────────────────────────────────────────

org.get('/subscription', requirePerm('system:subscription:read'), (c) => {
  const db = c.get('db');
  const plans = db.all('SELECT * FROM subscription_plans ORDER BY price_monthly');
  const current = db.get('SELECT * FROM subscriptions ORDER BY id DESC LIMIT 1');
  const seats_used = db.count('users', { status: 'active' });
  const month = new Date().toISOString().slice(0, 7);
  const orders_month = db.has('orders') ? db.get<{ n: number }>("SELECT COUNT(*) AS n FROM orders WHERE substr(purchase_date, 1, 7) = ?", month)?.n ?? 0 : 0;
  return ok(c, { plans, current, usage: { seats_used, seats_limit: current?.seats ?? plans.find((p) => p.is_current)?.seats_included ?? 1, orders_month } });
});

org.put('/subscription', requirePerm('system:subscription:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ plan_code: z.string(), seats: z.number().min(1).default(1), billing_contact: z.string().optional() }));
  const plan = db.get<{ code: string }>('SELECT code FROM subscription_plans WHERE code = ?', body.plan_code);
  if (!plan) throw notFound('套餐不存在');
  db.run('UPDATE subscription_plans SET is_current = 0');
  db.run('UPDATE subscription_plans SET is_current = 1 WHERE code = ?', body.plan_code);
  const existing = db.get<{ id: number }>('SELECT id FROM subscriptions ORDER BY id DESC LIMIT 1');
  const payload = { plan_code: body.plan_code, seats: body.seats, status: 'active', started_at: new Date().toISOString().slice(0, 10), renews_at: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10), billing_contact: body.billing_contact ?? null };
  if (existing) db.update('subscriptions', existing.id, payload);
  else db.insert('subscriptions', payload);
  return ok(c, db.get('SELECT * FROM subscriptions ORDER BY id DESC LIMIT 1'));
});

org.post('/subscription/notify-test', requirePerm('system:subscription:read'), (c) => {
  const user = c.get('user');
  notify(c.get('db'), [user.id], { title: '通知渠道测试', content: '这是一条测试消息，说明站内通知渠道工作正常。', type: 'system' });
  return ok(c, null);
});

org.get('/marketplaces', (c) => ok(c, MARKETPLACES));

export { statusQuery };
