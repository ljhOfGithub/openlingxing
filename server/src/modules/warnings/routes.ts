import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../lib/http.ts';
import { ok, requirePerm, idParam, badRequest } from '../../lib/http.ts';
import {
  resource,
  requireRow,
  checkStore,
  allowedStores,
} from '../../lib/resource.ts';
import { MODELS, scanWarnings } from './engine.ts';
const routes = new Hono<AppEnv>();
routes.get('/models', requirePerm('system:warning_rule:read'), (c) =>
  ok(c, MODELS),
);
resource(routes, {
  path: '/rules',
  table: 'warning_rules',
  perm: 'system:warning_rule',
  search: ['name', 'model_code'],
  body: z.object({
    name: z.string().min(1),
    model_code: z.string(),
    store_id: z.number().optional(),
    threshold: z.number().optional(),
    enabled: z.boolean().default(true),
    level: z.enum(['info', 'warn', 'critical']).default('warn'),
  }),
  beforeSave(c, b, row) {
    if (b.model_code && !MODELS.some((m) => m.code === b.model_code))
      throw badRequest('预警模型不存在');
    if (b.store_id) checkStore(c, b.store_id);
    return b;
  },
});
resource(routes, {
  path: '/events',
  table: 'warning_events',
  perm: 'system:warning_event',
  search: ['title', 'model_code'],
  readOnly: true,
  body: z.object({
    title: z.string(),
    model_code: z.string(),
    value: z.number(),
    threshold: z.number(),
    status: z.string(),
    level: z.string(),
    last_seen: z.string(),
  }),
  storeScoped: true,
});
routes.post('/scan', requirePerm('system:warning_rule:write'), (c) =>
  ok(c, scanWarnings(c.get('db'), allowedStores(c))),
);
routes.post(
  '/events/:id/acknowledge',
  requirePerm('system:warning_event:write'),
  (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'warning_events', idParam(c));
    if (r.store_id) checkStore(c, r.store_id);
    return ok(
      c,
      db.update('warning_events', r.id, {
        status: 'acknowledged',
        acknowledged_by: c.get('user').id,
      }),
    );
  },
);
export default routes;
export const label = '预警';
export const description =
  '35 种可执行模型，覆盖库存、Listing、订单、财务及店铺授权';
