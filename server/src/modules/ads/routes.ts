import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../lib/http.ts';
import {
  ok,
  paged,
  listQuery,
  parseBody,
  parseQuery,
  idParam,
  requirePerm,
  badRequest,
} from '../../lib/http.ts';
import {
  resource,
  checkStore,
  requireRow,
  allowedStores,
} from '../../lib/resource.ts';
import { exportData } from '../../core/transfer.ts';
import {
  advertisingReport,
  runAdRule,
  runDayparting,
  forgetDaypartPause,
  round,
  AMC_MODELS,
  AUDIENCE_MODELS,
  amcPeople,
} from './engine.ts';
const routes = new Hono<AppEnv>();
const campaignBody = z.object({
  store_id: z.number(),
  name: z.string().min(1),
  ad_type: z.enum(['SP', 'SB', 'SD', 'DSP']).default('SP'),
  account_type: z.enum(['SC', 'VC']).default('SC'),
  daily_budget: z.number().positive().default(20),
  currency: z.string().optional(),
  bidding_strategy: z
    .enum(['down_only', 'up_down', 'fixed'])
    .default('down_only'),
  status: z.enum(['enabled', 'paused', 'archived']).default('enabled'),
  portfolio: z.string().optional(),
});
resource(routes, {
  path: '/campaigns',
  table: 'ad_campaigns',
  perm: 'ads:campaign',
  storeScoped: true,
  search: ['name', 'portfolio'],
  body: campaignBody,
  beforeSave: (c, b, row) => {
    const store = requireRow(
      c.get('db'),
      'stores',
      b.store_id ?? row?.store_id,
    );
    if (row && b.store_id !== undefined && b.store_id !== row.store_id)
      throw badRequest('活动不能直接更换店铺，请使用跨店复制');
    const currency = b.currency ?? row?.currency ?? store.currency;
    if (currency !== store.currency) throw badRequest('活动币种必须与店铺一致');
    return { ...b, currency, mode: 'demo' };
  },
});
resource(routes, {
  path: '/groups',
  table: 'ad_groups',
  perm: 'ads:campaign',
  storeScoped: true,
  present: (c, row) => ({
    ...row,
    currency: requireRow(c.get('db'), 'stores', row.store_id).currency,
  }),
  search: ['name'],
  filters: ['status', 'campaign_id'],
  body: z.object({
    store_id: z.number(),
    campaign_id: z.number(),
    name: z.string().min(1),
    default_bid: z.number().positive().default(0.5),
    status: z.enum(['enabled', 'paused']).default('enabled'),
  }),
  beforeSave(c, b, row) {
    const r = requireRow(
      c.get('db'),
      'ad_campaigns',
      b.campaign_id ?? row?.campaign_id,
    );
    if (
      row &&
      ((b.campaign_id !== undefined && b.campaign_id !== row.campaign_id) ||
        (b.store_id !== undefined && b.store_id !== row.store_id))
    )
      throw badRequest('广告组不能直接移动到其他活动或店铺，请复制活动');
    if (r.store_id !== (b.store_id ?? row?.store_id))
      throw badRequest('活动店铺不匹配');
    return b;
  },
});
resource(routes, {
  path: '/targets',
  table: 'ad_targets',
  perm: 'ads:keyword',
  storeScoped: true,
  present: (c, row) => ({
    ...row,
    currency: requireRow(c.get('db'), 'stores', row.store_id).currency,
  }),
  search: ['target'],
  filters: ['status', 'campaign_id', 'target_type'],
  body: z.object({
    store_id: z.number(),
    campaign_id: z.number(),
    ad_group_id: z.number(),
    target: z.string().min(1),
    target_type: z
      .enum(['keyword', 'product', 'category', 'negative'])
      .default('keyword'),
    match_type: z.enum(['exact', 'phrase', 'broad', 'auto']).default('exact'),
    bid: z.number().positive().default(0.5),
    status: z.enum(['enabled', 'paused', 'archived']).default('enabled'),
    listing_id: z.number().optional(),
  }),
  beforeSave(c, b, row) {
    const merged = { ...row, ...b };
    const group = requireRow(c.get('db'), 'ad_groups', merged.ad_group_id);
    if (
      group.store_id !== merged.store_id ||
      group.campaign_id !== merged.campaign_id
    )
      throw badRequest('广告组、活动和店铺不匹配');
    if (
      row &&
      (merged.store_id !== row.store_id ||
        merged.campaign_id !== row.campaign_id ||
        merged.ad_group_id !== row.ad_group_id)
    )
      throw badRequest('投放不能直接移动到其他广告组，请复制活动');
    if (merged.listing_id) {
      const listing = requireRow(c.get('db'), 'listings', merged.listing_id);
      if (listing.store_id !== merged.store_id)
        throw badRequest('Listing必须属于同一店铺');
    }
    if (row && b.status !== undefined)
      forgetDaypartPause(c.get('db'), row.id, row.campaign_id);
    return { ...b, ...(b.bid ? { base_bid: b.bid } : {}) };
  },
});
routes.post(
  '/campaigns/:id/copy',
  requirePerm('ads:campaign:write'),
  async (c) => {
    const db = c.get('db');
    const source = requireRow(db, 'ad_campaigns', idParam(c));
    checkStore(c, source.store_id);
    const b = await parseBody(
      c,
      z.object({ store_id: z.number(), name: z.string().min(1) }),
    );
    checkStore(c, b.store_id);
    const targetStore = requireRow(db, 'stores', b.store_id);
    const sourceRate = db.findOne<any>('exchange_rates', {
      currency: source.currency,
    })?.rate;
    const destinationRate = db.findOne<any>('exchange_rates', {
      currency: targetStore.currency,
    })?.rate;
    if (!(sourceRate > 0) || !(destinationRate > 0))
      throw badRequest('复制前请配置来源与目标币种汇率');
    const convert = (value: number) =>
      round((value * sourceRate) / destinationRate);
    return ok(
      c,
      db.tx(() => {
        const { id, created_at, updated_at, ...old } = source;
        const dest = db.insert<any>('ad_campaigns', {
          ...old,
          store_id: b.store_id,
          name: b.name,
          currency: targetStore.currency,
          daily_budget: Math.max(0.01, convert(source.daily_budget)),
          status: 'paused',
        });
        for (const g of db.find<any>('ad_groups', {
          where: { campaign_id: source.id },
        })) {
          const { id: gid, created_at: gc, updated_at: gu, ...group } = g;
          const ng = db.insert<any>('ad_groups', {
            ...group,
            campaign_id: dest.id,
            store_id: b.store_id,
            default_bid: Math.max(0.02, convert(group.default_bid)),
          });
          for (const t of db.find<any>('ad_targets', {
            where: { ad_group_id: g.id },
          })) {
            const { id: tid, created_at: tc, updated_at: tu, ...target } = t;
            db.insert('ad_targets', {
              ...target,
              campaign_id: dest.id,
              ad_group_id: ng.id,
              store_id: b.store_id,
              listing_id: null,
              bid: Math.max(0.02, convert(target.bid)),
              base_bid: Math.max(0.02, convert(target.base_bid)),
              status: 'paused',
            });
          }
        }
        return dest;
      }),
      201,
    );
  },
);
routes.post('/targets/batch', requirePerm('ads:keyword:write'), async (c) => {
  const b = await parseBody(
    c,
    z.object({
      ids: z.array(z.number()).min(1).max(500),
      status: z.enum(['enabled', 'paused']).optional(),
      bid: z.number().positive().optional(),
    }),
  );
  const db = c.get('db');
  return ok(
    c,
    db.tx(() => {
      for (const id of b.ids) {
        const r = requireRow(db, 'ad_targets', id);
        checkStore(c, r.store_id);
        if (b.status) forgetDaypartPause(db, r.id, r.campaign_id);
        db.update('ad_targets', id, {
          ...(b.status ? { status: b.status } : {}),
          ...(b.bid ? { bid: b.bid, base_bid: b.bid } : {}),
        });
      }
      return { updated: b.ids.length };
    }),
  );
});
const reportQ = z.object({
  store_id: z.coerce.number().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  group: z
    .enum([
      'campaign',
      'target',
      'search_term',
      'day',
      'hour',
      'placement',
      'device',
      'ad_type',
      'ad_group',
    ])
    .default('campaign'),
});
routes.get('/report', requirePerm('ads:report:read'), (c) => {
  const q = parseQuery(c, reportQ);
  const result = advertisingReport(c.get('db'), {
    ...q,
    storeId: q.store_id,
    user: c.get('user'),
  });
  if (c.req.query('export'))
    return exportData(c, {
      filename: 'advertising-report',
      columns: [
        'name',
        'currency',
        'impressions',
        'clicks',
        'spend',
        'sales',
        'orders',
        'acos',
        'roas',
        'ctr',
        'cpc',
        'cvr',
      ],
      labels: [
        '维度',
        '币种',
        '曝光',
        '点击',
        '花费',
        '销售额',
        '订单',
        'ACOS',
        'ROAS',
        'CTR',
        'CPC',
        '转化率',
      ],
      rows: result.items,
    });
  const { page, pageSize } = listQuery(c);
  return paged(
    c,
    {
      items: result.items.slice((page - 1) * pageSize, page * pageSize),
      total: result.items.length,
      page,
      pageSize,
    },
    { summary: result.summary },
  );
});
routes.get('/analysis', requirePerm('ads:report:read'), (c) => {
  const q = parseQuery(c, reportQ);
  const r = advertisingReport(c.get('db'), {
    ...q,
    group: 'target',
    storeId: q.store_id,
    user: c.get('user'),
  });
  const avgSales = r.items.length
    ? r.items.reduce((a, x) => a + x.sales, 0) / r.items.length
    : 0;
  return ok(c, {
    items: r.items.map((x) => ({
      ...x,
      quadrant:
        x.sales >= avgSales
          ? x.acos <= 0.3
            ? '高销量高效率'
            : '高销量低效率'
          : x.acos <= 0.3
            ? '低销量高效率'
            : '低销量低效率',
    })),
    funnel: r.summary,
    summary: r.summary,
    total: r.items.length,
  });
});
resource(routes, {
  path: '/library',
  table: 'ad_keyword_library',
  perm: 'ads:library',
  storeScoped: true,
  search: ['keyword', 'category'],
  body: z.object({
    store_id: z.number(),
    keyword: z.string().min(1),
    category: z.string().optional(),
    search_volume: z.number().int().min(0).default(0),
    click_share: z.number().min(0).max(1).default(0),
    conversion_share: z.number().min(0).max(1).default(0),
  }),
  beforeSave: (_c, b) => ({ ...b, source: 'manual' }),
});
routes.get('/research', requirePerm('ads:research:read'), (c) => {
  const r = advertisingReport(c.get('db'), {
    group: 'search_term',
    storeId: Number(c.req.query('store_id')) || undefined,
    user: c.get('user'),
  });
  const roots = new Map<string, any>();
  for (const term of r.items)
    for (const word of new Set(
      String(term.name)
        .toLowerCase()
        .match(/[a-z]{2,}/g) ?? [],
    )) {
      const row = roots.get(word) ?? {
        id: word,
        name: word,
        spend: 0,
        sales: 0,
        clicks: 0,
        orders: 0,
      };
      for (const key of ['spend', 'sales', 'clicks', 'orders'])
        row[key] += term[key];
      roots.set(word, row);
    }
  return ok(c, {
    items: [...roots.values()].map((r) => ({
      ...r,
      acos: r.sales ? r.spend / r.sales : 0,
    })),
    total: roots.size,
    source: '本地搜索词报告的词根分析，不是实时 ABA 数据',
  });
});
routes.get('/budgets', requirePerm('ads:budget:read'), (c) => {
  const db = c.get('db');
  const ids = allowedStores(c);
  const items = db
    .find<any>('ad_campaigns', {
      where: ids ? [{ field: 'store_id', op: 'in', value: ids }] : [],
    })
    .map((r) => {
      const spend = db.get<{ v: number }>(
        "SELECT COALESCE(SUM(spend),0) AS v FROM ad_stats WHERE campaign_id=? AND date>=date('now','-6 day')",
        r.id,
      )!.v;
      return {
        ...r,
        suggested_budget: round((spend / 7) * 1.2),
        weekly_spend: round(spend),
      };
    });
  return ok(c, { items, total: items.length });
});
routes.post(
  '/budgets/:id/apply',
  requirePerm('ads:budget:write'),
  async (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'ad_campaigns', idParam(c));
    checkStore(c, r.store_id);
    const b = await parseBody(
      c,
      z.object({ daily_budget: z.number().positive() }),
    );
    return ok(c, db.update('ad_campaigns', r.id, b));
  },
);
resource(routes, {
  path: '/rules',
  table: 'ad_rules',
  perm: 'ads:rule',
  storeScoped: true,
  search: ['name'],
  filters: ['managed_by_ai', 'enabled'],
  body: z.object({
    store_id: z.number(),
    name: z.string(),
    metric: z.enum(['acos', 'spend', 'sales', 'clicks', 'orders', 'cvr']),
    operator: z.enum(['gt', 'lt', 'eq']),
    threshold: z.number(),
    action: z.enum(['pause', 'enable', 'adjust_bid']),
    change_pct: z.number().min(-0.9).max(1).default(0.1),
    min_clicks: z.number().int().min(0).default(10),
    lookback_days: z.number().int().min(1).max(90).default(7),
    min_bid: z.number().positive().default(0.02),
    max_bid: z.number().positive().default(5),
    enabled: z.boolean().default(false),
    managed_by_ai: z.boolean().default(false),
  }),
  beforeSave: (_c, b, row) => {
    const r = { ...row, ...b };
    if (r.min_bid > r.max_bid) throw badRequest('最低竞价不能超过最高竞价');
    return b;
  },
});
routes.post('/rules/:id/run', requirePerm('ads:rule:write'), (c) => {
  const r = requireRow(c.get('db'), 'ad_rules', idParam(c));
  checkStore(c, r.store_id);
  if (!r.enabled) throw badRequest('规则未启用');
  return ok(c, runAdRule(c.get('db'), r, c.get('user').id));
});
resource(routes, {
  path: '/dayparting',
  table: 'ad_dayparting',
  perm: 'ads:dayparting',
  storeScoped: true,
  search: ['name'],
  body: z.object({
    store_id: z.number(),
    campaign_id: z.number(),
    name: z.string(),
    multipliers: z.array(z.number().min(0).max(5)).length(24),
    enabled: z.boolean().default(false),
  }),
  beforeSave(c, b, row) {
    const r = { ...row, ...b };
    const campaign = requireRow(c.get('db'), 'ad_campaigns', r.campaign_id);
    if (campaign.store_id !== r.store_id) throw badRequest('活动店铺不匹配');
    if (
      r.enabled &&
      c
        .get('db')
        .find<any>('ad_dayparting', {
          where: { campaign_id: r.campaign_id, enabled: true },
        })
        .some((other) => other.id !== row?.id)
    )
      throw badRequest('同一活动只能启用一个分时策略');
    return b;
  },
});
routes.post(
  '/dayparting/:id/run',
  requirePerm('ads:dayparting:write'),
  async (c) => {
    const db = c.get('db');
    const b = await parseBody(
      c,
      z.object({ hour: z.number().int().min(0).max(23).optional() }),
    );
    const r = requireRow(db, 'ad_dayparting', idParam(c));
    checkStore(c, r.store_id);
    if (!r.enabled) throw badRequest('分时策略未启用');
    return ok(
      c,
      runDayparting(
        db,
        r,
        b.hour ?? new Date().getUTCHours(),
        c.get('user').id,
      ),
    );
  },
);
resource(routes, {
  path: '/rank-grabs',
  table: 'ad_rank_grabs',
  perm: 'ads:rank_grab',
  storeScoped: true,
  present: (c, row) => ({
    ...row,
    currency: requireRow(c.get('db'), 'stores', row.store_id).currency,
  }),
  search: ['name'],
  body: z.object({
    store_id: z.number(),
    target_id: z.number(),
    name: z.string(),
    desired_rank: z.number().int().positive().default(3),
    observed_rank: z.number().int().positive().optional(),
    step_pct: z.number().positive().max(1).default(0.1),
    max_bid: z.number().positive().default(3),
    enabled: z.boolean().default(false),
  }),
  beforeSave(c, b, row) {
    const r = { ...row, ...b };
    const target = requireRow(c.get('db'), 'ad_targets', r.target_id);
    if (target.store_id !== r.store_id) throw badRequest('投放店铺不匹配');
    return b;
  },
});
routes.post('/rank-grabs/:id/run', requirePerm('ads:rank_grab:write'), (c) => {
  const db = c.get('db');
  const r = requireRow(db, 'ad_rank_grabs', idParam(c));
  checkStore(c, r.store_id);
  if (!r.enabled || !r.observed_rank)
    throw badRequest('请启用策略并录入实际观察排名');
  const t = requireRow(db, 'ad_targets', r.target_id);
  const bid = Math.min(
    r.max_bid,
    round(t.bid * (r.observed_rank > r.desired_rank ? 1 + r.step_pct : 1)),
  );
  db.update('ad_targets', t.id, { bid });
  db.insert('ad_logs', {
    store_id: r.store_id,
    object_type: 'target',
    object_id: t.id,
    action: 'rank_grab',
    before_json: { bid: t.bid },
    after_json: { bid },
    created_by: c.get('user').id,
  });
  return ok(c, { bid, mode: 'local' });
});
resource(routes, {
  path: '/logs',
  table: 'ad_logs',
  perm: 'ads:ad_log',
  storeScoped: true,
  search: ['action', 'object_type'],
  readOnly: true,
  body: z.object({
    object_type: z.string(),
    object_id: z.number(),
    action: z.string(),
    before_json: z.record(z.string(), z.unknown()),
    after_json: z.record(z.string(), z.unknown()),
    mode: z.string(),
  }),
});
routes.get('/amc/models', requirePerm('ads:amc:read'), (c) =>
  ok(c, { analysis: AMC_MODELS, audiences: AUDIENCE_MODELS }),
);
routes.get('/amc/report', requirePerm('ads:amc:read'), (c) => {
  const storeId = Number(c.req.query('store_id'));
  if (!Number.isInteger(storeId) || storeId <= 0)
    throw badRequest('请先选择店铺');
  checkStore(c, storeId);
  const store = requireRow(c.get('db'), 'stores', storeId);
  const { model } = parseQuery(
    c,
    z.object({ model: z.enum(AMC_MODELS).default('reach_frequency') }),
  );
  const people = amcPeople(c.get('db'), storeId);
  const buckets = new Map<
    string,
    { name: string; people: number; purchases: number; revenue: number }
  >();
  for (const p of people) {
    const purchase = p.events.find((e) => e.event_type === 'purchase');
    const first = p.events[0];
    const touches = p.events.filter(
      (e) =>
        e.event_type !== 'purchase' &&
        (!purchase || e.occurred_at <= purchase.occurred_at),
    );
    const conversionPath = [...new Set(touches.map((e) => e.ad_type))];
    const key =
      model === 'reach_frequency'
        ? String(p.exposures)
        : model === 'conversion_paths'
          ? purchase
            ? conversionPath.join(' → ') || '无触点'
            : '未转化'
          : model === 'time_to_convert'
            ? purchase && first
              ? `${Math.floor((Date.parse(purchase.occurred_at) - Date.parse(first.occurred_at)) / 86400000)} 天`
              : '未转化'
            : model === 'new_to_brand'
              ? p.new_to_brand
                ? '品牌新客'
                : '已有顾客'
              : model === 'channel_overlap'
                ? [...p.channels].sort().join(' + ')
                : purchase
                  ? (touches.at(-1)?.ad_type ?? '无触点')
                  : '未转化';
    const r = buckets.get(key) ?? {
      name: key,
      people: 0,
      purchases: 0,
      revenue: 0,
    };
    r.people++;
    r.purchases += p.purchases;
    r.revenue += p.revenue;
    buckets.set(key, r);
  }
  const items = [...buckets.values()].map((r, i) => ({
    ...r,
    id: i + 1,
    revenue: round(r.revenue),
    currency: store.currency,
    conversion: r.people ? r.purchases / r.people : 0,
  }));
  return ok(c, {
    items,
    total: items.length,
    model,
    mode: '本地匿名事件分析，未连接 Amazon AMC',
    attribution_basis:
      '转化路径与末次触点按匿名用户首次购买前事件分组；购买次数和收入包含该用户全部购买记录。',
  });
});
resource(routes, {
  path: '/amc/audiences',
  table: 'amc_audiences',
  perm: 'ads:ai_manage',
  storeScoped: true,
  search: ['name'],
  body: z.object({
    store_id: z.number(),
    name: z.string(),
    model: z.enum(AUDIENCE_MODELS),
    min_events: z.number().int().min(1).default(1),
  }),
});
routes.post(
  '/amc/audiences/:id/build',
  requirePerm('ads:ai_manage:write'),
  (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'amc_audiences', idParam(c));
    checkStore(c, r.store_id);
    const people = amcPeople(db, r.store_id);
    const filters: Record<string, (p: any) => boolean> = {
      exposed_no_purchase: (p) => p.exposures > 0 && !p.purchases,
      clicked_no_purchase: (p) => p.clicks > 0 && !p.purchases,
      high_frequency: (p) => p.exposures >= Math.max(3, r.min_events),
      purchased: (p) => p.purchases > 0,
      new_to_brand: (p) => p.new_to_brand,
      repeat_purchase: (p) => p.purchases > 1,
      sp_exposed: (p) => p.channels.includes('SP'),
      sb_exposed: (p) => p.channels.includes('SB'),
      sd_exposed: (p) => p.channels.includes('SD'),
    };
    return ok(
      c,
      db.update('amc_audiences', r.id, {
        people_count: people.filter(
          (p) => p.events.length >= r.min_events && filters[r.model]!(p),
        ).length,
        status: 'built',
        mode: 'local',
      }),
    );
  },
);
export default routes;
export const label = '广告';
export const description =
  'SP/SB/SD/DSP、SC/VC、本地规则、预算、分时与 AMC 事件分析；平台执行需独立连接器';
