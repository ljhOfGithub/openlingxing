import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../lib/http.ts';
import {
  ok,
  parseBody,
  requirePerm,
  idParam,
  badRequest,
} from '../../lib/http.ts';
import {
  resource,
  requireRow,
  checkStore,
  allowedStores,
} from '../../lib/resource.ts';
import { postMovement } from '../inventory/stock.ts';
const routes = new Hono<AppEnv>();
routes.get('/connectors', requirePerm('platform:store:read'), (c) =>
  ok(c, [
    {
      platform: 'amazon',
      mode: 'demo',
      capabilities: ['本地订单', '本地刊登', '库存试算'],
      live_connected: false,
    },
    {
      platform: 'temu',
      mode: 'demo',
      capabilities: ['本地刊登草稿', '平台仓备货'],
      live_connected: false,
    },
    {
      platform: 'tiktok',
      mode: 'demo',
      capabilities: ['本地刊登草稿', '库存同步规则'],
      live_connected: false,
    },
    {
      platform: 'shopify',
      mode: 'demo',
      capabilities: ['本地刊登草稿', '库存同步规则'],
      live_connected: false,
    },
  ]),
);
resource(routes, {
  path: '/templates',
  table: 'publish_templates',
  perm: 'platform:publish_template',
  search: ['name', 'platform'],
  body: z.object({
    name: z.string().min(1),
    platform: z.enum(['amazon', 'temu', 'tiktok', 'shopify']),
    title_suffix: z.string().optional(),
    description: z.string().optional(),
    category: z.string().optional(),
    currency: z.string().optional(),
    price_multiplier: z.number().positive().default(1),
  }),
});
resource(routes, {
  path: '/publish',
  table: 'publish_tasks',
  perm: 'platform:publish_task',
  storeScoped: true,
  search: ['status'],
  immutable: true,
  body: z.object({
    store_id: z.number(),
    template_id: z.number(),
    sku_ids: z.array(z.number()).min(1).max(100),
  }),
  beforeSave(c, b) {
    const store = requireRow(c.get('db'), 'stores', b.store_id);
    const template = requireRow(
      c.get('db'),
      'publish_templates',
      b.template_id,
    );
    if (store.platform !== template.platform)
      throw badRequest('刊登模板与店铺平台不匹配');
    for (const sku of b.sku_ids) requireRow(c.get('db'), 'skus', sku);
    return {
      ...b,
      status: 'draft',
      mode: 'demo',
      created_by: c.get('user').id,
    };
  },
});
routes.post(
  '/publish/:id/build',
  requirePerm('platform:publish_task:write'),
  (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'publish_tasks', idParam(c));
    checkStore(c, r.store_id);
    if (r.status === 'local_created')
      throw badRequest('该任务已创建本地 Listing');
    const template = requireRow(db, 'publish_templates', r.template_id);
    const store = requireRow(db, 'stores', r.store_id);
    const drafts = r.sku_ids.map((id: number) => {
      const sku = requireRow(db, 'skus', id);
      return {
        sku_id: id,
        store_id: store.id,
        msku: `${store.code}-${sku.sku}`,
        asin: `LOCAL${String(id).padStart(5, '0')}`,
        title: `${sku.name}${template.title_suffix ?? ''}`,
        price:
          Math.round(
            ((sku.unit_cost * 2 * template.price_multiplier) /
              Math.max(
                1,
                db.findOne<any>('exchange_rates', { currency: store.currency })
                  ?.rate ?? 1,
              )) *
              100,
          ) / 100,
        currency: template.currency ?? store.currency,
        fulfillment: 'FBM',
        status: 'draft',
        notes: template.description ?? '本地刊登草稿，未提交平台',
      };
    });
    return ok(
      c,
      db.update('publish_tasks', r.id, { drafts, status: 'draft_ready' }),
    );
  },
);
routes.post(
  '/publish/:id/create-local',
  requirePerm('platform:publish_task:write'),
  (c) => {
    const db = c.get('db');
    return ok(
      c,
      db.tx(() => {
        const r = requireRow(db, 'publish_tasks', idParam(c));
        checkStore(c, r.store_id);
        if (r.status !== 'draft_ready')
          throw badRequest('请先生成草稿，且每个任务只能创建一次');
        let created = 0;
        for (const d of r.drafts) {
          if (db.findOne('listings', { store_id: r.store_id, msku: d.msku }))
            throw badRequest(`本地 MSKU 已存在：${d.msku}`);
          db.insert('listings', d);
          created++;
        }
        db.update('publish_tasks', r.id, { status: 'local_created' });
        return {
          created,
          mode: 'local',
          note: '仅创建本地草稿，没有向平台刊登。',
        };
      }),
    );
  },
);
resource(routes, {
  path: '/stock-rules',
  table: 'platform_stock_rules',
  perm: 'platform:stock_sync',
  storeScoped: true,
  search: ['name'],
  body: z.object({
    store_id: z.number(),
    name: z.string().min(1),
    warehouse_id: z.number(),
    safety_qty: z.number().int().min(0).default(5),
    ratio: z.number().min(0).max(1).default(1),
    enabled: z.boolean().default(false),
  }),
  beforeSave(c, b, row) {
    requireRow(c.get('db'), 'warehouses', b.warehouse_id ?? row?.warehouse_id);
    return b;
  },
});
routes.post(
  '/stock-rules/:id/run',
  requirePerm('platform:stock_sync:write'),
  (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'platform_stock_rules', idParam(c));
    checkStore(c, r.store_id);
    if (!r.enabled) throw badRequest('规则未启用');
    const today = new Date().toISOString().slice(0, 10);
    let n = 0;
    db.tx(() => {
      for (const listing of db.find<any>('listings', {
        where: { store_id: r.store_id },
      })) {
        const s = db.findOne<any>('stock', {
          warehouse_id: r.warehouse_id,
          sku_id: listing.sku_id,
        });
        const qty = Math.floor(
          Math.max(0, (s?.available ?? 0) - (s?.reserved ?? 0) - r.safety_qty) *
            r.ratio,
        );
        db.run(
          'INSERT INTO listing_daily_stats(listing_id,date,fbm_available) VALUES(?,?,?) ON CONFLICT(listing_id,date) DO UPDATE SET fbm_available=excluded.fbm_available',
          listing.id,
          today,
          qty,
        );
        n++;
      }
      db.update('platform_stock_rules', r.id, {
        last_run_at: new Date().toISOString(),
      });
      db.insert('platform_sync_runs', {
        store_id: r.store_id,
        kind: 'stock',
        status: 'local_updated',
        count: n,
        message: '本地库存映射已更新，未提交平台',
        mode: 'demo',
        created_by: c.get('user').id,
      });
    });
    return ok(c, { updated: n, mode: 'local' });
  },
);
resource(routes, {
  path: '/sync-runs',
  table: 'platform_sync_runs',
  perm: 'platform:sync',
  storeScoped: true,
  readOnly: true,
  search: ['kind', 'message'],
  body: z.object({
    kind: z.string(),
    status: z.string(),
    count: z.number(),
    message: z.string(),
    mode: z.string(),
  }),
});
routes.post('/sync', requirePerm('platform:sync:write'), async (c) => {
  const b = await parseBody(
    c,
    z.object({
      store_id: z.number(),
      kind: z.enum(['orders', 'listings', 'stock']),
    }),
  );
  checkStore(c, b.store_id);
  const db = c.get('db');
  requireRow(db, 'stores', b.store_id);
  const count = db.count(b.kind === 'orders' ? 'orders' : 'listings', {
    store_id: b.store_id,
  });
  return ok(
    c,
    db.insert('platform_sync_runs', {
      store_id: b.store_id,
      kind: b.kind,
      status: 'demo_only',
      count,
      message: '仅检查本地演示记录；没有配置真实平台连接器，未执行外部同步。',
      mode: 'demo',
      created_by: c.get('user').id,
    }),
  );
});
resource(routes, {
  path: '/stocking',
  table: 'platform_stocking',
  perm: 'platform:platform_warehouse',
  storeScoped: true,
  search: ['name'],
  immutable: true,
  body: z.object({
    store_id: z.number(),
    name: z.string(),
    warehouse_id: z.number(),
    source_warehouse_id: z.number(),
    sku_id: z.number(),
    qty: z.number().positive(),
  }),
  beforeSave(c, b) {
    if (b.warehouse_id === b.source_warehouse_id)
      throw badRequest('发货仓和目标仓不能相同');
    for (const id of [b.warehouse_id, b.source_warehouse_id])
      requireRow(c.get('db'), 'warehouses', id);
    requireRow(c.get('db'), 'skus', b.sku_id);
    return { ...b, status: 'draft' };
  },
});
routes.post(
  '/stocking/:id/ship',
  requirePerm('platform:platform_warehouse:write'),
  (c) => {
    const db = c.get('db');
    return ok(
      c,
      db.tx(() => {
        const r = requireRow(db, 'platform_stocking', idParam(c));
        checkStore(c, r.store_id);
        if (r.status !== 'draft') throw badRequest('备货单已经发货');
        const stock = db.findOne<any>('stock', {
          warehouse_id: r.source_warehouse_id,
          sku_id: r.sku_id,
        });
        if (!stock || stock.available - stock.reserved < r.qty)
          throw badRequest('可用库存不足');
        postMovement(db, {
          sku_id: r.sku_id,
          warehouse_id: r.source_warehouse_id,
          qty: -r.qty,
          type: 'overseas_out',
          ref_type: 'platform_stocking',
          ref_id: r.id,
        });
        db.run(
          'INSERT INTO stock(sku_id,warehouse_id,in_transit) VALUES(?,?,?) ON CONFLICT(sku_id,warehouse_id) DO UPDATE SET in_transit=in_transit+excluded.in_transit',
          r.sku_id,
          r.warehouse_id,
          r.qty,
        );
        return db.update('platform_stocking', r.id, {
          status: 'in_transit',
          shipped_at: new Date().toISOString(),
        });
      }),
    );
  },
);
routes.post(
  '/stocking/:id/receive',
  requirePerm('platform:platform_warehouse:write'),
  (c) => {
    const db = c.get('db');
    return ok(
      c,
      db.tx(() => {
        const r = requireRow(db, 'platform_stocking', idParam(c));
        checkStore(c, r.store_id);
        if (r.status !== 'in_transit')
          throw badRequest('只有运输中备货单可以签收');
        postMovement(db, {
          sku_id: r.sku_id,
          warehouse_id: r.warehouse_id,
          qty: r.qty,
          type: 'overseas_in',
          ref_type: 'platform_stocking',
          ref_id: r.id,
        });
        db.run(
          'UPDATE stock SET in_transit=MAX(0,in_transit-?) WHERE sku_id=? AND warehouse_id=?',
          r.qty,
          r.sku_id,
          r.warehouse_id,
        );
        return db.update('platform_stocking', r.id, {
          status: 'received',
          received_at: new Date().toISOString(),
        });
      }),
    );
  },
);
export default routes;
export const label = '多平台';
export const description =
  '模板、本地刊登草稿、库存映射与平台仓流转；真实平台连接器未配置';
