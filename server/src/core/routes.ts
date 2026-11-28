import { Hono } from 'hono';
import { z } from 'zod';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { COUNTRIES, CURRENCIES, MARKETPLACES } from '../../../shared/marketplaces.ts';
import { PLATFORMS } from '../../../shared/platforms.ts';
import { PERMISSIONS } from '../../../shared/permissions.ts';
import type { CondList, Db } from '../db/db.ts';
import { createSession, destroySession, loadAuthUser } from './auth.ts';
import { DEFAULT_SETTINGS } from './baseData.ts';
import { getSetting, patchSetting, settingKeys, setSetting } from './settings.ts';
import { readUpload, uploadsDir, writeExportFile } from './transfer.ts';
import { scheduler } from './jobs.ts';
import { clearSessionCookie, hashPassword, setSessionCookie, verifyPassword } from '../lib/auth.ts';
import { ROOT, config } from '../lib/config.ts';
import { maybeJson } from '../lib/json.ts';
import { badRequest, currentUser, dbOf, forbidden, idParam, listQuery, notFound, ok, paged, parseBody, requirePerm, unauthorized } from '../lib/http.ts';
import type { AppContext, AppEnv, AuthUser } from '../lib/http.ts';

export const core = new Hono<AppEnv>();

// ── health & meta ────────────────────────────────────────────────────────

core.get('/health', (c) => {
  const db = dbOf(c);
  const users = db.count('users');
  return c.json({ ok: true, data: { status: 'up', version: config.app.version, time: new Date().toISOString(), seeded: users > 0, tables: db.tableNames().length } });
});

core.get('/meta', (c) => {
  const db = dbOf(c);
  const aiLive = !!config.ai.apiKey;
  return c.json({
    ok: true,
    data: {
      app: config.app,
      marketplaces: MARKETPLACES,
      currencies: CURRENCIES,
      countries: COUNTRIES,
      platforms: PLATFORMS,
      permissions: PERMISSIONS,
      settingKeys: settingKeys(),
      ai: { mode: aiLive ? 'live' : 'demo', model: aiLive ? config.ai.model : 'offline-demo' },
      settings: {
        company: getSetting(db, 'company', DEFAULT_SETTINGS.company),
        finance: getSetting(db, 'finance', DEFAULT_SETTINGS.finance),
        numbering: getSetting(db, 'numbering', DEFAULT_SETTINGS.numbering),
        ops: getSetting(db, 'ops', DEFAULT_SETTINGS.ops),
      },
      exchangeRates: Object.fromEntries(db.all<{ currency: string; rate: number }>('SELECT currency, rate FROM exchange_rates').map((r) => [r.currency, r.rate])),
    },
  });
});

// ── auth ─────────────────────────────────────────────────────────────────

const loginAttempts = new Map<string, { count: number; until: number }>();

core.post('/auth/login', async (c) => {
  const db = dbOf(c);
  const body = await parseBody(
    c,
    z.object({ username: z.string().min(1, '请输入用户名'), password: z.string().min(1, '请输入密码') }),
  );
  const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  const key = `${ip}:${body.username}`;
  const attempt = loginAttempts.get(key);
  if (attempt && attempt.count >= 5 && attempt.until > Date.now()) throw unauthorized('登录失败次数过多，请 5 分钟后再试');
  const user = db.get<{ id: number; password_hash: string; status: string }>('SELECT id, password_hash, status FROM users WHERE username = ?', body.username.trim());
  if (!user || !verifyPassword(body.password, user.password_hash)) {
    const next = { count: (attempt?.count ?? 0) + 1, until: Date.now() + 5 * 60_000 };
    loginAttempts.set(key, next);
    throw unauthorized('用户名或密码错误');
  }
  if (user.status !== 'active') throw forbidden('账号已被停用，请联系管理员');
  loginAttempts.delete(key);
  const token = createSession(db, user.id, ip, c.req.header('user-agent') ?? undefined);
  setSessionCookie(c, token);
  const auth = loadAuthUser(db, user.id)!;
  return c.json({ ok: true, data: publicUser(auth) });
});

core.post('/auth/logout', (c) => {
  destroySession(dbOf(c), c.get('sessionToken'));
  clearSessionCookie(c);
  return c.json({ ok: true, data: null });
});

core.get('/auth/me', (c) => {
  const auth = currentUser(c);
  const db = dbOf(c);
  const unread = db.count('notifications', [{ field: 'user_id', value: auth.id }, { field: 'read_at', op: 'isNull' }]);
  return c.json({ ok: true, data: { ...publicUser(auth), unread } });
});

function publicUser(u: AuthUser) {
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    email: u.email,
    title: u.title,
    dept_id: u.dept_id,
    role_id: u.role_id,
    role_code: u.role_code,
    role_name: u.role_name,
    permissions: u.permissions,
    data_scope: u.data_scope,
    is_admin: u.is_admin,
  };
}

core.put('/auth/password', async (c) => {
  const db = dbOf(c);
  const auth = currentUser(c);
  const body = await parseBody(c, z.object({ oldPassword: z.string().min(1), newPassword: z.string().min(6, '新密码至少 6 位') }));
  const row = db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', auth.id);
  if (!row || !verifyPassword(body.oldPassword, row.password_hash)) throw badRequest('原密码不正确');
  db.update('users', auth.id, { password_hash: hashPassword(body.newPassword) });
  return c.json({ ok: true, data: null });
});

core.put('/auth/profile', async (c) => {
  const db = dbOf(c);
  const auth = currentUser(c);
  const body = await parseBody(c, z.object({ name: z.string().min(1).optional(), email: z.string().optional(), phone: z.string().optional(), title: z.string().optional(), avatar: z.string().optional() }));
  db.update('users', auth.id, body);
  return ok(c, loadAuthUser(db, auth.id));
});

core.get('/auth/preferences', (c) => {
  const row = dbOf(c).get<{ preferences: Record<string, unknown> }>('SELECT preferences FROM users WHERE id = ?', currentUser(c).id);
  return ok(c, row?.preferences ?? {});
});

core.put('/auth/preferences', async (c) => {
  const db = dbOf(c);
  const body = await parseBody(c, z.object({ storeId: z.number().nullable().optional(), locale: z.string().optional(), theme: z.enum(['light', 'dark']).optional(), sidebarCollapsed: z.boolean().optional(), density: z.enum(['compact', 'comfortable']).optional() }));
  const row = db.get<{ preferences: Record<string, unknown> }>('SELECT preferences FROM users WHERE id = ?', currentUser(c).id);
  db.update('users', currentUser(c).id, { preferences: { ...(row?.preferences ?? {}), ...body } });
  return ok(c, null);
});

// ── notifications ────────────────────────────────────────────────────────

core.get('/notifications', (c) => {
  const db = dbOf(c);
  const { page, pageSize, sort } = listQuery(c, { sort: ['-created_at'] });
  const unread = c.req.query('unread') === '1';
  return paged(c, db.paginate('notifications', page, pageSize, { where: [{ field: 'user_id', value: currentUser(c).id }, ...(unread ? [{ field: 'read_at', op: 'isNull' as const }] : [])], orderBy: sort }));
});

core.post('/notifications/read', async (c) => {
  const db = dbOf(c);
  const body = await parseBody(c, z.object({ ids: z.array(z.number()).optional(), all: z.boolean().optional() }));
  const auth = currentUser(c);
  if (body.all) db.run("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL", new Date().toISOString(), auth.id);
  else if (body.ids?.length) db.run(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND id IN (${body.ids.map(() => '?').join(',')})`, new Date().toISOString(), auth.id, ...body.ids);
  return ok(c, null);
});

/** Used by other modules: `notify(db, [userId], { title, content, type, link })`. */
export function notify(db: Db, userIds: Array<number | null>, input: { title: string; content?: string; type?: string; level?: 'info' | 'warn' | 'critical'; link?: string }): void {
  const ids = userIds.filter((id): id is number => typeof id === 'number');
  if (!ids.length) return;
  db.insertMany(
    'notifications',
    ids.map((user_id) => ({ user_id, type: input.type ?? 'system', level: input.level ?? 'info', title: input.title, content: input.content ?? null, link: input.link ?? null })),
  );
}

export function notifyRole(db: Db, permission: string, input: { title: string; content?: string; type?: string; level?: 'info' | 'warn' | 'critical'; link?: string }): void {
  const users = db.all<{ id: number; permissions: string[] }>('SELECT u.id, r.permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.status = ?', 'active');
  const ids = users.filter((u) => u.permissions.includes('*') || u.permissions.includes(permission) || u.permissions.some((p) => p.endsWith(':*') && permission.startsWith(p.slice(0, -1)))).map((u) => u.id);
  notify(db, ids, input);
}

// ── settings ─────────────────────────────────────────────────────────────

core.get('/settings', (c) => {
  const db = dbOf(c);
  const rows = db.all<{ key: string; value: unknown }>('SELECT key, value FROM settings');
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) merged[r.key] = maybeJson(r.value, null);
  return ok(c, merged);
});

core.get('/settings/:key', (c) => {
  const key = c.req.param('key');
  if (!settingKeys().includes(key)) throw notFound('设置项不存在');
  return ok(c, getSetting(dbOf(c), key, (DEFAULT_SETTINGS as Record<string, unknown>)[key]));
});

core.put('/settings/:key', requirePerm('system:setting:write'), async (c) => {
  const key = c.req.param('key');
  if (!settingKeys().includes(key)) throw notFound('设置项不存在');
  const body = await parseBody(c, z.record(z.string(), z.unknown()));
  const db = dbOf(c);
  const value = patchSetting(db, key, (DEFAULT_SETTINGS as Record<string, Record<string, unknown>>)[key] ?? {}, body, currentUser(c).id);
  return ok(c, value);
});

core.get('/exchange-rates', (c) => ok(c, dbOf(c).all('SELECT * FROM exchange_rates ORDER BY currency')));

core.put('/exchange-rates', requirePerm('system:currency:write'), async (c) => {
  const db = dbOf(c);
  const body = await parseBody(c, z.object({ currency: z.string().min(3).max(4), rate: z.number().positive() }));
  const existing = db.get('SELECT currency FROM exchange_rates WHERE currency = ?', body.currency.toUpperCase());
  if (existing) db.run("UPDATE exchange_rates SET rate = ?, source = 'manual', updated_at = ? WHERE currency = ?", body.rate, new Date().toISOString(), body.currency.toUpperCase());
  else db.insert('exchange_rates', { currency: body.currency.toUpperCase(), rate: body.rate, source: 'manual' });
  return ok(c, null);
});

core.post('/exchange-rates/sync', requirePerm('system:currency:write'), (c) => {
  // No external rate API is bundled; the demo "sync" re-applies the bundled defaults.
  const db = dbOf(c);
  for (const [currency, meta] of Object.entries(CURRENCIES)) {
    db.run("UPDATE exchange_rates SET rate = ?, source = 'bundled', updated_at = ? WHERE currency = ?", meta.rateToCny, new Date().toISOString(), currency);
  }
  return ok(c, db.all('SELECT * FROM exchange_rates ORDER BY currency'));
});

// ── audit logs ───────────────────────────────────────────────────────────

core.get('/audit-logs', requirePerm('system:audit_log:read'), (c) => {
  const db = dbOf(c);
  const { page, pageSize, sort } = listQuery(c, { sort: ['-created_at'] });
  const q = c.req.query();
  const where: CondList = [];
  if (q.userId) where.push({ field: 'user_id', value: Number(q.userId) });
  if (q.module) where.push({ field: 'module', value: q.module });
  if (q.action) where.push({ field: 'action', value: q.action });
  if (q.keyword) where.push({ or: [{ field: 'path', op: 'like', value: `%${q.keyword}%` }, { field: 'username', op: 'like', value: `%${q.keyword}%` }, { field: 'target_id', op: 'like', value: `%${q.keyword}%` }] });
  if (q.from) where.push({ field: 'created_at', op: 'gte', value: `${q.from}T00:00:00` });
  if (q.to) where.push({ field: 'created_at', op: 'lte', value: `${q.to}T23:59:59` });
  return paged(c, db.paginate('audit_logs', page, pageSize, { where, orderBy: sort }));
});

// ── background jobs ──────────────────────────────────────────────────────

core.get('/jobs', requirePerm('system:job:read'), (c) => {
  const db = dbOf(c);
  const rows = db.all('SELECT * FROM job_runs ORDER BY job_key');
  return ok(c, rows.map((r) => ({ ...r, running: scheduler.isRunning(r.job_key) })));
});

core.post('/jobs/:key/run', requirePerm('system:job:write'), async (c) => {
  const key = c.req.param('key');
  const result = await scheduler.run(key);
  return ok(c, result);
});

core.put('/jobs/:key', requirePerm('system:job:write'), async (c) => {
  const db = dbOf(c);
  const body = await parseBody(c, z.object({ enabled: z.boolean() }));
  db.run('UPDATE job_runs SET enabled = ? WHERE job_key = ?', body.enabled ? 1 : 0, c.req.param('key'));
  return ok(c, null);
});

// ── files & imports / exports ────────────────────────────────────────────

core.post('/files/upload', async (c) => {
  const db = dbOf(c);
  const upload = await readUpload(c);
  if (upload.bytes.length > 25 * 1024 * 1024) throw badRequest('文件不能超过 25MB');
  const storedName = `${Date.now()}-${randomBytes(4).toString('hex')}-${path.basename(upload.filename).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_')}`;
  writeFileSync(path.join(uploadsDir(), storedName), upload.bytes);
  const row = db.insert<{ id: number }>('files', { filename: upload.filename, stored_name: storedName, mime: upload.mime, size: upload.bytes.length, module: c.req.query('module') ?? null, purpose: c.req.query('purpose') ?? null, uploaded_by: currentUser(c).id });
  return ok(c, { id: row.id, filename: upload.filename, url: `/api/files/${row.id}` });
});

core.get('/files/:id', (c) => {
  const db = dbOf(c);
  const file = db.findById<{ id: number; filename: string; stored_name: string; mime: string }>('files', idParam(c));
  if (!file) throw notFound('文件不存在');
  const full = path.join(uploadsDir(), file.stored_name);
  if (!existsSync(full)) throw notFound('文件已丢失');
  return c.newResponse(readFileSync(full) as never, 200, {
    'Content-Type': file.mime || 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  });
});

core.get('/import-jobs', requirePerm('system:import_export:read'), (c) => {
  const { page, pageSize, sort } = listQuery(c, { sort: ['-created_at'] });
  return paged(c, dbOf(c).paginate('import_jobs', page, pageSize, { orderBy: sort }));
});

core.get('/export-tasks', requirePerm('stats:export_center:read'), (c) => {
  const { page, pageSize, sort } = listQuery(c, { sort: ['-created_at'] });
  return paged(c, dbOf(c).paginate('export_tasks', page, pageSize, { orderBy: sort }));
});

/** POST /api/exports { type, params } – synchronous export that stores a file for later download. */
core.post('/exports', requirePerm('stats:export_center:read'), async (c) => {
  const body = await parseBody(c, z.object({ name: z.string().min(1), csv: z.string().min(1) }));
  const file = writeExportFile(body.name, body.csv, 'csv');
  const row = dbOf(c).insert<{ id: number }>('export_tasks', { name: body.name, type: 'custom', params: {}, format: 'csv', status: 'done', file_path: file, requested_by: currentUser(c).id, finished_at: new Date().toISOString() });
  return ok(c, { id: row.id, download: `/api/exports/${row.id}/download` });
});

core.get('/exports/:id/download', requirePerm('stats:export_center:read'), (c) => {
  const row = dbOf(c).findById<{ id: number; file_path: string | null; name: string }>('export_tasks', idParam(c));
  if (!row?.file_path) throw notFound('导出文件不存在');
  const full = path.join(ROOT, row.file_path);
  if (!existsSync(full)) throw notFound('导出文件已过期');
  return c.newResponse(readFileSync(full) as never, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${row.name}.csv`)}` });
});
