import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../lib/http.ts';
import {
  ok,
  parseBody,
  idParam,
  requirePerm,
  badRequest,
} from '../../lib/http.ts';
import {
  resource,
  requireRow,
  checkStore,
  allowedStores,
  dateField,
} from '../../lib/resource.ts';
import { unitEconomics } from '../../../../shared/fees.ts';
const routes = new Hono<AppEnv>();
resource(routes, {
  path: '/keywords',
  table: 'keyword_monitors',
  perm: 'tools:keyword_monitor',
  storeScoped: true,
  search: ['asin', 'keyword'],
  body: z.object({
    store_id: z.number(),
    asin: z.string().min(1),
    keyword: z.string().min(1),
    marketplace: z.string().default('US'),
    enabled: z.boolean().default(true),
  }),
});
routes.get(
  '/keywords/:id/history',
  requirePerm('tools:keyword_monitor:read'),
  (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'keyword_monitors', idParam(c));
    checkStore(c, r.store_id);
    return ok(
      c,
      db.find('keyword_rank_history', {
        where: { monitor_id: r.id },
        orderBy: ['date'],
      }),
    );
  },
);
routes.post(
  '/keywords/:id/observe',
  requirePerm('tools:keyword_monitor:write'),
  async (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'keyword_monitors', idParam(c));
    checkStore(c, r.store_id);
    const b = await parseBody(
      c,
      z.object({
        date: dateField,
        organic_rank: z.number().int().positive().nullable(),
        sponsored_rank: z.number().int().positive().nullable().optional(),
      }),
    );
    const old = db.findOne<any>('keyword_rank_history', {
      monitor_id: r.id,
      date: b.date,
    });
    return ok(
      c,
      old
        ? db.update('keyword_rank_history', old.id, { ...b, source: 'manual' })
        : db.insert('keyword_rank_history', {
            monitor_id: r.id,
            ...b,
            source: 'manual',
          }),
    );
  },
);
resource(routes, {
  path: '/competitors',
  table: 'competitors',
  perm: 'tools:competitor',
  storeScoped: true,
  search: ['asin', 'title'],
  body: z.object({
    store_id: z.number(),
    asin: z.string(),
    title: z.string(),
    price: z.number().min(0),
    rating: z.number().min(0).max(5).default(0),
    reviews_count: z.number().int().min(0).default(0),
    bsr: z.number().positive().optional(),
    launch_date: dateField.optional(),
  }),
  beforeSave: (_c, b) => ({ ...b, mode: 'manual' }),
});
routes.post(
  '/competitors/:id/observe',
  requirePerm('tools:competitor:write'),
  async (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'competitors', idParam(c));
    checkStore(c, r.store_id);
    const b = await parseBody(
      c,
      z.object({
        date: dateField,
        price: z.number().min(0),
        rating: z.number().min(0).max(5).optional(),
        reviews_count: z.number().int().min(0).optional(),
        bsr: z.number().int().positive().optional(),
      }),
    );
    return ok(
      c,
      db.tx(() => {
        const old = db.findOne<any>('competitor_observations', {
          competitor_id: r.id,
          date: b.date,
        });
        const observation = old
          ? db.update('competitor_observations', old.id, b)
          : db.insert('competitor_observations', { competitor_id: r.id, ...b });
        db.update('competitors', r.id, b);
        return observation;
      }),
    );
  },
);
routes.get('/hijackers', requirePerm('tools:hijacker:read'), (c) => {
  const ids = allowedStores(c);
  const storeId = Number(c.req.query('store_id')) || undefined;
  if (storeId) checkStore(c, storeId);
  const items = c
    .get('db')
    .find('listings', {
      where: [
        { field: 'seller_count', op: 'gt', value: 1 },
        ...(ids ? [{ field: 'store_id', op: 'in' as const, value: ids }] : []),
        ...(storeId ? [{ field: 'store_id', value: storeId }] : []),
      ],
    });
  return ok(c, {
    items,
    total: items.length,
    note: '依据本地同步的卖家数与 Buy Box 数据，不会宣称已实时抓取外部页面。',
  });
});
routes.get('/new-arrivals', requirePerm('tools:new_arrival:read'), (c) => {
  const ids = allowedStores(c);
  const storeId = Number(c.req.query('store_id')) || undefined;
  if (storeId) checkStore(c, storeId);
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const items = c
    .get('db')
    .find('competitors', {
      where: [
        { field: 'launch_date', op: 'gte', value: since },
        ...(ids ? [{ field: 'store_id', op: 'in' as const, value: ids }] : []),
        ...(storeId ? [{ field: 'store_id', value: storeId }] : []),
      ],
    });
  return ok(c, { items, total: items.length });
});
resource(routes, {
  path: '/repricers',
  table: 'repricer_rules',
  perm: 'tools:repricer',
  storeScoped: true,
  search: ['name'],
  body: z.object({
    store_id: z.number(),
    listing_id: z.number(),
    name: z.string().min(1),
    min_price: z.number().positive(),
    max_price: z.number().positive(),
    step: z.number().positive().default(0.01),
    competitor_id: z.number().optional(),
    enabled: z.boolean().default(true),
  }),
  beforeSave(c, b, row) {
    const merged = { ...row, ...b };
    if (merged.min_price > merged.max_price)
      throw badRequest('最低价不能超过最高价');
    const l = requireRow(c.get('db'), 'listings', merged.listing_id);
    if (l.store_id !== merged.store_id) throw badRequest('Listing 店铺不匹配');
    if (merged.competitor_id) {
      const competitor = requireRow(c.get('db'), 'competitors', merged.competitor_id);
      if (competitor.store_id !== merged.store_id)
        throw badRequest('竞品店铺不匹配，请使用同店铺币种的竞品价格');
    }
    return b;
  },
});
routes.post('/repricers/:id/run', requirePerm('tools:repricer:write'), (c) => {
  const db = c.get('db');
  return ok(
    c,
    db.tx(() => {
      const r = requireRow(db, 'repricer_rules', idParam(c));
      checkStore(c, r.store_id);
      if (!r.enabled) throw badRequest('调价规则已停用');
      const l = requireRow(db, 'listings', r.listing_id);
      const competitor = r.competitor_id
        ? requireRow(db, 'competitors', r.competitor_id)
        : null;
      if (l.store_id !== r.store_id || (competitor && competitor.store_id !== r.store_id))
        throw badRequest('调价规则的 Listing 和竞品必须属于同一店铺');
      const target = Math.max(
        r.min_price,
        Math.min(r.max_price, competitor ? competitor.price - r.step : l.price),
      );
      const price = Math.round(target * 100) / 100;
      const log = db.insert('repricer_logs', {
        rule_id: r.id,
        listing_id: l.id,
        old_price: l.price,
        new_price: price,
        reason: competitor
          ? '依据已录入竞品价及价格上下限'
          : '按价格上下限校正',
        mode: 'local',
      });
      db.update('listings', l.id, { price });
      db.update('repricer_rules', r.id, {
        last_run_at: new Date().toISOString(),
      });
      return { ...log, note: '只更新本地 Listing，不会向平台提交价格。' };
    }),
  );
});
routes.post('/pricing', requirePerm('tools:pricing_calc:read'), async (c) => {
  const b = await parseBody(
    c,
    z.object({
      price: z.number().positive(),
      marketplace: z.string().default('US'),
      categoryKey: z.string().optional(),
      dims: z.object({
        weightGrams: z.number().positive(),
        lengthCm: z.number().positive(),
        widthCm: z.number().positive(),
        heightCm: z.number().positive(),
      }),
      landedCostCny: z.number().min(0),
      adRate: z.number().min(0).max(1).default(0.1),
      storageMonths: z.number().min(0).default(1),
      refundRate: z.number().min(0).max(1).default(0.03),
      otherCostRate: z.number().min(0).max(1).default(0),
    }),
  );
  return ok(c, {
    ...unitEconomics(b),
    basis: '透明估算模型，不等于平台实际账单；费用参数见 shared/fees.ts。',
  });
});
resource(routes, {
  path: '/patents',
  table: 'patent_records',
  perm: 'tools:patent',
  readOnly: true,
  search: ['number', 'title', 'applicant'],
  body: z.object({
    number: z.string(),
    title: z.string(),
    country: z.string(),
    applicant: z.string(),
    url: z.string(),
    status: z.string(),
    source: z.string(),
  }),
});
export default routes;
export const label = '运营工具';
export const description =
  '排名观察、竞品上新、跟卖提醒、本地自动调价、定价试算与已导入专利记录检索';
