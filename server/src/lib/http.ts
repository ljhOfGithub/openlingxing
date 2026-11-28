import type { Context, MiddlewareHandler } from 'hono';
import type { ZodType } from 'zod';
import { permissionMatches } from '../../../shared/permissions.ts';
import type { Db, Page } from '../db/db.ts';

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  email: string;
  role_id: number;
  role_code: string;
  role_name: string;
  permissions: string[];
  data_scope: Record<string, unknown>;
  dept_id: number | null;
  title: string | null;
  is_admin: boolean;
  via: 'session' | 'api_key';
}

export type AppEnv = { Variables: { user: AuthUser; db: Db; sessionToken?: string } };
export type AppContext = Context<AppEnv>;

/** The request-scoped database handle (set by the context middleware). */
export function dbOf(c: AppContext): Db {
  const db = c.get('db');
  if (!db) throw new Error('db not attached to request context');
  return db;
}

export class HttpError extends Error {
  // NOTE: no parameter properties / enums anywhere in server code – Node runs .ts with type stripping only.
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, message: string, code = 'ERROR', details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, message, 'BAD_REQUEST', details);
export const unauthorized = (message = '未登录或登录已过期') => new HttpError(401, message, 'UNAUTHORIZED');
export const forbidden = (message = '没有权限执行此操作') => new HttpError(403, message, 'FORBIDDEN');
export const notFound = (message = '数据不存在') => new HttpError(404, message, 'NOT_FOUND');
export const conflict = (message: string) => new HttpError(409, message, 'CONFLICT');

export function ok<T>(c: AppContext, data: T, status = 200) {
  return c.json({ ok: true, data }, status as 200);
}

export function paged<T>(c: AppContext, page: Page<T>, extra: Record<string, unknown> = {}) {
  return c.json({ ok: true, data: { items: page.items, total: page.total, page: page.page, pageSize: page.pageSize, ...extra } });
}

export interface Pager {
  page: number;
  pageSize: number;
  sort: string[];
}

/** Read `page`, `pageSize`, `sort` (comma list, `-` prefix = desc) from the query string. */
export function listQuery(c: AppContext, defaults: { sort?: string[]; maxPageSize?: number } = {}): Pager {
  const q = c.req.query();
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(defaults.maxPageSize ?? 200, Math.max(1, Number(q.pageSize) || 20));
  const sort = q.sort ? q.sort.split(',').map((s) => s.trim()).filter(Boolean) : (defaults.sort ?? ['-id']);
  return { page, pageSize, sort };
}

/** Validate with a zod schema; throws a 400 with a readable message on failure. */
export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issues = result.error.issues.map((i) => ({
    path: i.path.map(String).join('.'),
    message: i.message,
  }));
  const first = issues[0];
  const message = first ? `${first.path ? `${first.path}: ` : ''}${first.message}` : '参数校验失败';
  throw badRequest(message, issues);
}

export async function parseBody<T>(c: AppContext, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw badRequest('请求体不是合法的 JSON');
  }
  return parse(schema, body);
}

export function parseQuery<T>(c: AppContext, schema: ZodType<T>): T {
  return parse(schema, c.req.query());
}

export function idParam(c: AppContext, name = 'id'): number {
  const v = Number(c.req.param(name));
  if (!Number.isInteger(v) || v <= 0) throw badRequest(`参数 ${name} 必须是正整数`);
  return v;
}

export function currentUser(c: AppContext): AuthUser {
  const user = c.get('user');
  if (!user) throw unauthorized();
  return user;
}

/** Guard a route by permission code, e.g. `requirePerm('supply:purchase_order:write')`. */
export function requirePerm(code: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = currentUser(c);
    if (!permissionMatches(user.permissions, code)) throw forbidden(`缺少权限：${code}`);
    await next();
  };
}

export function hasPerm(c: AppContext, code: string): boolean {
  const user = c.get('user');
  return !!user && permissionMatches(user.permissions, code);
}

/** Standardised response for a CSV/JSON export. */
export function csvResponse(c: AppContext, csv: string, filename: string) {
  c.header('Content-Type', 'text/csv; charset=utf-8');
  c.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  return c.body('\uFEFF' + csv);
}
