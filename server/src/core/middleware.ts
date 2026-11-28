import type { MiddlewareHandler } from 'hono';
import { resolveApiKey, resolveSession, tokenFromRequest } from './auth.ts';
import type { Db } from '../db/db.ts';
import type { AppContext, AuthUser, AppEnv } from '../lib/http.ts';
import { forbidden, unauthorized } from '../lib/http.ts';
import type { CondList } from '../db/db.ts';
import { hasAnyPermission } from '../../../shared/permissions.ts';

export const ALWAYS_PUBLIC = ['/api/health', '/api/meta', '/api/auth/login'];

export function isPublicPath(path: string, extra: string[] = []): boolean {
  if (ALWAYS_PUBLIC.includes(path)) return true;
  for (const p of extra) {
    if (p === path || (p.endsWith('*') && path.startsWith(p.slice(0, -1)))) return true;
  }
  return false;
}

export interface MiddlewareDeps {
  db: Db;
  publicPaths: string[];
}

export function createAuthMiddleware(deps: MiddlewareDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const path = c.req.path;
    if (isPublicPath(path, deps.publicPaths)) return next();

    const apiKey = c.req.header('x-api-key');
    let user: AuthUser | undefined;
    if (apiKey) {
      user = resolveApiKey(deps.db, apiKey);
      if (!user) throw unauthorized('API Key 无效或已过期');
    } else {
      const token = tokenFromRequest(c);
      user = resolveSession(deps.db, token);
      if (!user) throw unauthorized();
      c.set('sessionToken', token);
    }
    c.set('user', user);

    // CSRF defence for cookie-authenticated state changes: when a browser sends an Origin it must be ours.
    if (user.via === 'session' && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      const origin = c.req.header('origin');
      if (origin) {
        const host = c.req.header('host');
        try {
          if (new URL(origin).host !== host) throw forbidden('跨站请求被拒绝');
        } catch (err) {
          if (err instanceof Error && err.message.includes('跨站')) throw err;
          throw forbidden('无法识别的 Origin');
        }
      }
    }
    await next();
  };
}

const SENSITIVE_KEYS = /password|secret|token|hash|api_key|apikey/i;

function sanitize(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body;
  if (Array.isArray(body)) return body.slice(0, 50).map(sanitize);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>).slice(0, 100)) {
    out[k] = SENSITIVE_KEYS.test(k) ? '***' : sanitize(v);
  }
  return out;
}

export function createAuditMiddleware(db: Db): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method;
    const path = c.req.path;
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    const started = Date.now();
    let detail: unknown = null;
    if (mutating) {
      try {
        const type = c.req.header('content-type') ?? '';
        if (type.includes('application/json') && Number(c.req.header('content-length') ?? 0) < 200_000) {
          detail = sanitize(await c.req.raw.clone().json());
        }
      } catch {
        detail = null;
      }
    }
    await next();
    if (!mutating || path.startsWith('/api/files')) return;
    const user = c.get('user');
    try {
      db.insert('audit_logs', {
        user_id: user?.id ?? null,
        username: user?.username ?? null,
        module: path.split('/')[2] ?? 'core',
        action: actionLabel(method),
        method,
        path: path.slice(0, 300),
        target_type: path.split('/')[3] ?? null,
        target_id: path.split('/')[4] ?? null,
        detail,
        ip: c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? c.req.header('x-real-ip') ?? null,
        status: c.res.status,
        duration_ms: Date.now() - started,
      });
    } catch (err) {
      console.error('[audit]', err);
    }
  };
}

function actionLabel(method: string): string {
  return method === 'POST' ? 'create' : method === 'PUT' || method === 'PATCH' ? 'update' : method === 'DELETE' ? 'delete' : method.toLowerCase();
}

// ── data scope ───────────────────────────────────────────────────────────

export type ScopeValue = 'all' | 'own' | number[];

function scopeList(value: unknown): ScopeValue {
  if (value === 'own') return 'own';
  if (Array.isArray(value) && value.every((v) => typeof v === 'number')) return value as number[];
  return 'all';
}

/** Store ids a user may see; `'all'` when unrestricted. Admins always see everything. */
export function storeScope(user: AuthUser): ScopeValue {
  if (user.is_admin) return 'all';
  return scopeList(user.data_scope?.stores);
}

/**
 * Conditions that restrict a query to the current user's stores.
 * @example db.find('orders', { where: [...storeConds(user), { field: 'status', value: 'shipped' }] })
 */
export function storeConds(user: AuthUser, field = 'store_id'): CondList {
  const scope = storeScope(user);
  if (scope === 'all') return [];
  if (scope === 'own') return [{ field: 'owner_id', value: user.id }];
  if (!scope.length) return [{ field: 'id', value: -1 }];
  return [{ field, op: 'in', value: scope }];
}

/** Like storeConds but for raw SQL: returns `{ sql, params }` or null when unrestricted. */
export function storeScopeSql(user: AuthUser, column = 'store_id'): { sql: string; params: unknown[] } | null {
  const scope = storeScope(user);
  if (scope === 'all') return null;
  if (scope === 'own') return { sql: `${column} IN (SELECT id FROM stores WHERE owner_id = ?)`, params: [user.id] };
  if (!scope.length) return { sql: '1=0', params: [] };
  return { sql: `${column} IN (${scope.map(() => '?').join(',')})`, params: scope };
}

export function canSeeStore(user: AuthUser, storeId: number): boolean {
  const scope = storeScope(user);
  if (scope === 'all') return true;
  if (scope === 'own') return false;
  return scope.includes(storeId);
}

export function assertStoreAccess(user: AuthUser, storeId: number | null | undefined): void {
  if (storeId === null || storeId === undefined) return;
  if (!canSeeStore(user, storeId)) throw forbidden('无权访问该店铺的数据');
}

/** Read `scope=all` from the query string: admins may lift the store restriction explicitly. */
export function wantsAllStores(c: AppContext): boolean {
  return c.req.query('scope') === 'all' && c.get('user')?.is_admin === true;
}

export function userCan(c: AppContext, prefix: string): boolean {
  const user = c.get('user');
  return !!user && hasAnyPermission(user.permissions, prefix);
}
