import type { MiddlewareHandler } from 'hono';
import type { AppContext, AppEnv } from '../../lib/http.ts';
import { forbidden, badRequest } from '../../lib/http.ts';
import { checkStore, allowedStores, requireRow } from '../../lib/resource.ts';
import { storeScopeSql } from '../../core/middleware.ts';

export function appendStoreScope(c: AppContext, field: string, parts: string[], params: unknown[]) {
  const scope = storeScopeSql(c.get('user'), field);
  if (scope) {
    parts.push(scope.sql);
    params.push(...scope.params);
  }
}

export function checkSalesRow(c: AppContext, table: string, id: unknown) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) throw badRequest('关联记录 ID 不正确');
  const row = requireRow(c.get('db'), table, numericId);
  if (row.store_id !== undefined) checkStore(c, row.store_id);
  return row;
}

export function scopeRuleConditions(c: AppContext, conditions: any[]) {
  const stores = allowedStores(c);
  return stores ? [...conditions,{field:'store_id',op:'in',value:stores}] : conditions;
}

/** 在读取详情或执行任何变更前，统一验证主记录和请求中的关联记录。 */
export const salesAccess: MiddlewareHandler<AppEnv> = async (c, next) => {
  const endpoint = c.req.path.replace(/^.*\/sales\//, '').split('/');
  const resource = endpoint[0]!;
  const tables: Record<string, string> = { listings: 'listings', orders: 'orders', customers: 'customers', promotions: 'promotions', 'removal-orders': 'removal_orders' };
  const db = c.get('db');
  const id = /^\d+$/.test(endpoint[1] ?? '') ? Number(endpoint[1]) : undefined;
  if (tables[resource] && id) checkSalesRow(c, tables[resource]!, id);
  if (resource === 'waves' && id) {
    requireRow(db, 'waves', id);
    for (const row of db.find<any>('orders', { where: { wave_id: id } })) checkStore(c, row.store_id);
  }
  if (resource === 'rules' && id && c.req.method !== 'GET' && endpoint[2] !== 'test') {
    const stores = allowedStores(c);
    const row = requireRow(db,'order_rules',id);
    if (stores && !row.conditions.some((condition:any) => {
      const values = condition.op === 'in' && Array.isArray(condition.value) ? condition.value : condition.op === 'eq' ? [condition.value] : [];
      return condition.field === 'store_id' && values.length && values.every((value:unknown)=>stores.includes(Number(value)));
    })) throw forbidden('全店规则或其他店铺规则不可修改；请新建授权店铺规则');
  }
  if (resource === 'ops-logs' && id) {
    const row = requireRow(db, 'operations_logs', id);
    if (row.listing_id) checkSalesRow(c, 'listings', row.listing_id);
    else if (allowedStores(c) && row.author_id !== c.get('user').id) throw forbidden('无权修改其他用户的全局运营日志');
  }
  const queryStore = c.req.query('store_id');
  if (queryStore) checkStore(c, queryStore);
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) && c.req.header('content-type')?.includes('application/json')) {
    let body: Record<string, any> | undefined;
    try { body = await c.req.raw.clone().json() as Record<string, any>; } catch { /* 正式处理器返回输入错误。 */ }
    if (body && typeof body === 'object') {
      if (body.store_id !== undefined) {
        requireRow(db, 'stores', body.store_id);
        checkStore(c, body.store_id);
      }
      if (body.listing_id) {
        const listing = checkSalesRow(c, 'listings', body.listing_id);
        const current = tables[resource] && id ? requireRow(db, tables[resource]!, id) : undefined;
        if ((body.store_id ?? current?.store_id) !== undefined && listing.store_id !== (body.store_id ?? current?.store_id))
          throw badRequest('Listing 与所选店铺不匹配');
      }
      const ids = body.order_ids ?? (['orders', 'listings'].includes(resource) ? body.ids : undefined);
      if (Array.isArray(ids)) for (const item of ids) checkSalesRow(c, body.order_ids ? 'orders' : tables[resource]!, item);
    }
  }
  await next();
};
