import { randomBytes, randomUUID } from 'node:crypto';
import type { Db } from '../db/db.ts';
import { SESSION_DAYS, readCookie, SESSION_COOKIE, sha256 } from '../lib/auth.ts';
import type { AuthUser } from '../lib/http.ts';
import { maybeJson } from '../lib/json.ts';

interface UserRow {
  id: number;
  username: string;
  name: string;
  email: string | null;
  title: string | null;
  dept_id: number | null;
  role_id: number;
  status: string;
  role_code: string;
  role_name: string;
  permissions: string[] | string;
  data_scope: Record<string, unknown> | string;
}

function toAuthUser(row: UserRow, via: AuthUser['via']): AuthUser {
  const permissions = maybeJson<string[]>(row.permissions, []);
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    email: row.email ?? '',
    role_id: row.role_id,
    role_code: row.role_code,
    role_name: row.role_name,
    permissions,
    data_scope: maybeJson<Record<string, unknown>>(row.data_scope, {}),
    dept_id: row.dept_id,
    title: row.title,
    is_admin: row.role_code === 'admin' || permissions.includes('*'),
    via,
  };
}

const USER_SQL = `SELECT u.id, u.username, u.name, u.email, u.title, u.dept_id, u.role_id, u.status,
  r.code AS role_code, r.name AS role_name, r.permissions, r.data_scope
  FROM users u JOIN roles r ON r.id = u.role_id`;

export function loadAuthUser(db: Db, userId: number): AuthUser | undefined {
  const row = db.get<UserRow>(`${USER_SQL} WHERE u.id = ? AND u.status = 'active'`, userId);
  return row ? toAuthUser(row, 'session') : undefined;
}

export function createSession(db: Db, userId: number, ip?: string, userAgent?: string): string {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  db.insert('sessions', { user_id: userId, token_hash: sha256(token), expires_at: expires, ip: ip ?? null, user_agent: userAgent ?? null });
  db.run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
  db.run("UPDATE users SET last_login_at = ? WHERE id = ?", new Date().toISOString(), userId);
  return token;
}

export function resolveSession(db: Db, token: string | undefined): AuthUser | undefined {
  if (!token) return undefined;
  const row = db.get<UserRow & { token_hash: string }>(`${USER_SQL} JOIN sessions s ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ?`, sha256(token), new Date().toISOString());
  return row ? toAuthUser(row, 'session') : undefined;
}

export function destroySession(db: Db, token: string | undefined): void {
  if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
}

export function destroyAllSessions(db: Db, userId: number, exceptToken?: string): void {
  if (exceptToken) db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, sha256(exceptToken));
  else db.run('DELETE FROM sessions WHERE user_id = ?', userId);
}

export function createApiKey(db: Db, input: { name: string; scopes: string[]; expiresInDays?: number | null; createdBy?: number }): { id: number; key: string } {
  const key = `olx_${randomBytes(24).toString('base64url')}`;
  const row = db.insert<{ id: number }>('api_keys', {
    name: input.name,
    key_prefix: key.slice(0, 12),
    key_hash: sha256(key),
    scopes: input.scopes,
    expires_at: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86400_000).toISOString() : null,
    created_by: input.createdBy ?? null,
  });
  return { id: row.id, key };
}

export function resolveApiKey(db: Db, key: string | undefined): AuthUser | undefined {
  if (!key || !key.startsWith('olx_')) return undefined;
  const row = db.get<{ id: number; key_hash: string; scopes: string[]; is_active: boolean; expires_at: string | null; created_by: number | null }>(
    'SELECT * FROM api_keys WHERE key_hash = ? AND is_active = 1',
    sha256(key),
  );
  if (!row) return undefined;
  if (row.expires_at && row.expires_at < new Date().toISOString()) return undefined;
  const owner = row.created_by ? loadAuthUser(db, row.created_by) : undefined;
  if (!owner) return undefined;
  db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', new Date().toISOString(), row.id);
  // API keys act on behalf of their creator but only within the granted scopes (scopes is a JSON column read via raw SQL)
  const scopes = maybeJson<string[]>(row.scopes, []);
  if (!scopes.length) return { ...owner, via: 'api_key' };
  // a scoped key never inherits admin wildcard rights
  return { ...owner, permissions: scopes, is_admin: false, via: 'api_key' };
}

export function tokenFromRequest(c: { req: { header: (n: string) => string | undefined } }, cookieName = SESSION_COOKIE): string | undefined {
  const auth = c.req.header('authorization');
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  return readCookie(c as never, cookieName);
}

export const newEventId = (): string => randomUUID();
