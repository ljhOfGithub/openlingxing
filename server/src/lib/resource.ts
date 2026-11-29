import type { Hono } from 'hono';
import { z, type ZodObject } from 'zod';
import type { AppContext, AppEnv } from './http.ts';
import type { CondList, Db } from '../db/db.ts';
import {
  badRequest,
  forbidden,
  idParam,
  listQuery,
  notFound,
  ok,
  paged,
  parseBody,
  requirePerm,
} from './http.ts';
import { exportData } from '../core/transfer.ts';
import { storeScopeSql } from '../core/middleware.ts';

/** 仅针对显式登记的表和字段提供列表/表单能力；业务状态流转由模块单独处理。 */
export interface ResourceSpec {
  path: string;
  table: string;
  perm: string;
  body: ZodObject<any>;
  search?: string[];
  filters?: string[];
  readOnly?: boolean;
  storeScoped?: boolean;
  immutable?: boolean;
  present?: (c:AppContext,row:Record<string,any>)=>Record<string,any>;
  beforeSave?: (
    c: AppContext,
    body: Record<string, any>,
    current?: Record<string, any>,
  ) => Record<string, any>;
}
export function allowedStores(c: AppContext): number[] | null {
  const scope = storeScopeSql(c.get('user'), 'id');
  return scope
    ? c
        .get('db')
        .all<{ id: number }>(
          `SELECT id FROM stores WHERE ${scope.sql}`,
          ...scope.params,
        )
        .map((r) => r.id)
    : null;
}
export function checkStore(c: AppContext, storeId: unknown): void {
  const ids = allowedStores(c);
  if (ids && !ids.includes(Number(storeId)))
    throw forbidden('无权访问该店铺的数据');
  if (!Number.isInteger(Number(storeId)) || !c.get('db').findById('stores',Number(storeId)))
    throw badRequest('店铺不存在');
}
export function resource(app: Hono<AppEnv>, spec: ResourceSpec): void {
  const scoped = (c: AppContext): CondList => {
    const ids = spec.storeScoped ? allowedStores(c) : null;
    return ids ? [{ field: 'store_id', op: 'in', value: ids }] : [];
  };
  const getRow = (c: AppContext) => {
    const row = c.get('db').findById(spec.table, idParam(c));
    if (!row) throw notFound();
    if (spec.storeScoped) checkStore(c, row.store_id);
    return row;
  };
  app.get(spec.path, requirePerm(`${spec.perm}:read`), (c) => {
    const db = c.get('db');
    const { page, pageSize, sort } = listQuery(c);
    const where = scoped(c);
    const q = c.req.query();
    if (q.keyword && spec.search?.length)
      where.push({
        or: spec.search.map((field) => ({
          field,
          op: 'like' as const,
          value: `%${q.keyword}%`,
        })),
      });
    for (const field of spec.filters ?? ['status'])
      if (q[field] !== undefined && db.table(spec.table).columns[field])
        where.push({ field, value: q[field] });
    if (spec.storeScoped && q.store_id)
      where.push({ field: 'store_id', value: Number(q.store_id) });
    const valid = new Set([
      'id',
      'created_at',
      'updated_at',
      ...Object.keys(db.table(spec.table).columns),
    ]);
    if (sort.some((s) => !valid.has(s.replace(/^-/, ''))))
      throw badRequest('排序字段不存在');
    if (q.export) {
      const rows = db.find(spec.table, { where, orderBy: sort });
      const columns = ['id', ...Object.keys(spec.body.shape)];
      return exportData(c, {
        filename: spec.table,
        columns,
        labels: columns,
        rows,
      });
    }
    const result=db.paginate(spec.table,page,pageSize,{where,orderBy:sort});
    return paged(c,{...result,items:spec.present?result.items.map(row=>spec.present!(c,row)):result.items});
  });
  app.get(`${spec.path}/:id`, requirePerm(`${spec.perm}:read`), (c) =>
    ok(c, spec.present?.(c,getRow(c)) ?? getRow(c)),
  );
  if (spec.readOnly) return;
  app.post(spec.path, requirePerm(`${spec.perm}:write`), async (c) => {
    let body = await parseBody(c, spec.body);
    if (spec.storeScoped) checkStore(c, body.store_id);
    body = spec.beforeSave?.(c, body) ?? body;
    const row=c.get('db').insert(spec.table,body);
    return ok(c,spec.present?.(c,row) ?? row,201);
  });
  if (spec.immutable) return;
  app.put(`${spec.path}/:id`, requirePerm(`${spec.perm}:write`), async (c) => {
    const row = getRow(c);
    let body = await parseBody(c, spec.body.partial());
    if (spec.storeScoped && body.store_id !== undefined)
      checkStore(c, body.store_id);
    body = spec.beforeSave?.(c, body, row) ?? body;
    const updated=c.get('db').update(spec.table,row.id,body);
    return ok(c,spec.present?.(c,updated) ?? updated);
  });
}

export function requireRow(db: Db, table: string, id: number) {
  const row = db.findById(table, id);
  if (!row) throw notFound();
  return row;
}
export const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '请填写 YYYY-MM-DD 日期')
  .refine(value=>{
    const date=new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value;
  },'请填写真实存在的日期');
export const moneyField = z.number().finite().min(0);

export function safeSort(
  db: Db,
  table: string,
  alias: string,
  sort: string[],
): string {
  const value = sort[0] ?? 'id';
  const field = value.replace(/^-/, '');
  if (
    ![
      'id',
      'created_at',
      'updated_at',
      ...Object.keys(db.table(table).columns),
    ].includes(field)
  )
    throw badRequest('排序字段不存在');
  return `${alias}."${field}" ${value.startsWith('-') ? 'DESC' : 'ASC'}`;
}
