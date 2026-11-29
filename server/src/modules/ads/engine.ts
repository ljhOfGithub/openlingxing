import type { Db } from '../../db/db.ts';
import type { AuthUser } from '../../lib/http.ts';
import { dateField } from '../../lib/resource.ts';
import { badRequest } from '../../lib/http.ts';
import { storeScopeSql } from '../../core/middleware.ts';
export const round = (v: number) => Math.round(v * 100) / 100;
export function advertisingReport(
  db: Db,
  opts: {
    storeId?: number;
    from?: string;
    to?: string;
    group?: string;
    user?: AuthUser;
  } = {},
) {
  const groups: Record<string, string> = {
    campaign: 'c.name',
    target: 't.target',
    search_term: 'd.search_term',
    day: 'd.date',
    hour: 'd.hour',
    placement: 'd.placement',
    device: 'd.device',
    ad_type: 'c.ad_type',
    ad_group: 'g.name',
  };
  const expression = groups[opts.group ?? 'campaign'] ?? groups.campaign;
  const to = opts.to ?? new Date().toISOString().slice(0, 10);
  if (
    !dateField.safeParse(to).success ||
    (opts.from && !dateField.safeParse(opts.from).success)
  )
    throw badRequest('日期格式或日期值不正确');
  const from =
    opts.from ??
    new Date(Date.parse(to) - 29 * 86400000).toISOString().slice(0, 10);
  if (from > to) throw badRequest('开始日期不能晚于结束日期');
  const scope = opts.user ? storeScopeSql(opts.user, 'd.store_id') : null;
  const items = db
    .all<any>(
      `SELECT ${expression} AS name,MIN(d.target_id) AS id,MIN(d.store_id) AS store_id,SUM(d.impressions) AS impressions,SUM(d.clicks) AS clicks,SUM(d.spend) AS spend,SUM(d.sales) AS sales,SUM(d.orders) AS orders,MIN(c.currency) AS currency FROM ad_stats d JOIN ad_campaigns c ON c.id=d.campaign_id JOIN ad_targets t ON t.id=d.target_id JOIN ad_groups g ON g.id=d.ad_group_id WHERE d.date BETWEEN ? AND ? ${opts.storeId ? 'AND d.store_id=?' : ''} ${scope ? `AND ${scope.sql}` : ''} GROUP BY d.store_id,${expression} ORDER BY sales DESC`,
      from,
      to,
      ...(opts.storeId ? [opts.storeId] : []),
      ...(scope?.params ?? []),
    )
    .map((r) => ({
      ...r,
      key: `${r.store_id}:${r.name}`,
      id: `${r.store_id}:${r.name}`,
      spend: round(r.spend),
      sales: round(r.sales),
      acos: r.sales ? r.spend / r.sales : 0,
      roas: r.spend ? r.sales / r.spend : 0,
      ctr: r.impressions ? r.clicks / r.impressions : 0,
      cpc: r.clicks ? r.spend / r.clicks : 0,
      cvr: r.clicks ? r.orders / r.clicks : 0,
    }));
  // 不跨币种直接加金额；summary 先按实际汇率折算 CNY。
  const rates = new Map(
    db.find<any>('exchange_rates').map((r) => [r.currency, r.rate]),
  );
  const summary = items.reduce(
    (a, r) => ({
      impressions: a.impressions + r.impressions,
      clicks: a.clicks + r.clicks,
      orders: a.orders + r.orders,
      spend: a.spend + r.spend * (rates.get(r.currency) ?? 1),
      sales: a.sales + r.sales * (rates.get(r.currency) ?? 1),
    }),
    { impressions: 0, clicks: 0, orders: 0, spend: 0, sales: 0 },
  );
  return {
    items,
    from,
    to,
    summary: {
      ...summary,
      spend: round(summary.spend),
      sales: round(summary.sales),
      acos: summary.sales ? summary.spend / summary.sales : 0,
      currency: 'CNY',
    },
  };
}
/** 手动或规则状态变更优先于分时恢复记录。 */
export function forgetDaypartPause(
  db: Db,
  targetId: number,
  campaignId: number,
) {
  for (const strategy of db.find<any>('ad_dayparting', {
    where: { campaign_id: campaignId },
  })) {
    if ((strategy.paused_targets ?? []).includes(targetId))
      db.update('ad_dayparting', strategy.id, {
        paused_targets: strategy.paused_targets.filter(
          (id: number) => id !== targetId,
        ),
      });
  }
}
export function runDayparting(
  db: Db,
  strategy: any,
  hour = new Date().getUTCHours(),
  userId?: number,
) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23)
    throw badRequest('UTC小时应在0至23之间');
  const factor = strategy.multipliers[hour];
  if (!Number.isFinite(factor) || factor < 0 || factor > 5)
    throw badRequest('该时段倍率无效');
  return db.tx(() => {
    const paused = new Set<number>(strategy.paused_targets ?? []);
    let changed = 0;
    for (const target of db.find<any>('ad_targets', {
      where: { campaign_id: strategy.campaign_id },
    })) {
      if (target.target_type === 'negative' || target.status === 'archived')
        continue;
      let next: { bid: number; status: string };
      if (factor === 0) {
        if (target.status === 'enabled') paused.add(target.id);
        next = { bid: target.bid, status: 'paused' };
      } else {
        if (target.status === 'paused' && !paused.has(target.id)) continue;
        next = {
          bid: Math.max(0.02, round(target.base_bid * factor)),
          status: paused.has(target.id) ? 'enabled' : target.status,
        };
        paused.delete(target.id);
      }
      if (next.bid === target.bid && next.status === target.status) continue;
      db.update('ad_targets', target.id, next);
      db.insert('ad_logs', {
        store_id: target.store_id,
        object_type: 'target',
        object_id: target.id,
        action: 'dayparting',
        before_json: { bid: target.bid, status: target.status },
        after_json: next,
        created_by: userId ?? null,
        mode: 'local',
      });
      changed++;
    }
    db.update('ad_dayparting', strategy.id, { paused_targets: [...paused] });
    return {
      changed,
      hour,
      time_basis: 'UTC；自动任务每分钟检查当前小时',
      mode: 'local',
    };
  });
}
export function runAdRule(db: Db, rule: any, userId?: number) {
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.parse(today) - (rule.lookback_days - 1) * 86400000)
    .toISOString()
    .slice(0, 10);
  const targets = db.find<any>('ad_targets', {
    where: { store_id: rule.store_id },
  });
  let changed = 0;
  return db.tx(() => {
    for (const target of targets) {
      if (target.target_type === 'negative') continue;
      const stats = db.get<any>(
        'SELECT COALESCE(SUM(clicks),0) AS clicks,COALESCE(SUM(spend),0) AS spend,COALESCE(SUM(sales),0) AS sales,COALESCE(SUM(orders),0) AS orders FROM ad_stats WHERE target_id=? AND date BETWEEN ? AND ?',
        target.id,
        from,
        today,
      );
      if (stats.clicks < rule.min_clicks) continue;
      const value =
        rule.metric === 'acos'
          ? stats.sales
            ? stats.spend / stats.sales
            : null
          : rule.metric === 'cvr'
            ? stats.clicks
              ? stats.orders / stats.clicks
              : 0
            : stats[rule.metric];
      if (value === null || value === undefined) continue;
      const hit =
        rule.operator === 'gt'
          ? value > rule.threshold
          : rule.operator === 'lt'
            ? value < rule.threshold
            : value === rule.threshold;
      if (!hit) continue;
      const patch =
        rule.action === 'pause'
          ? { status: 'paused' }
          : rule.action === 'enable'
            ? { status: 'enabled' }
            : {
                bid: round(
                  Math.max(
                    rule.min_bid,
                    Math.min(rule.max_bid, target.bid * (1 + rule.change_pct)),
                  ),
                ),
              };
      if (
        JSON.stringify(patch) === JSON.stringify({ bid: target.bid }) ||
        ('status' in patch && patch.status === target.status)
      )
        continue;
      if ('status' in patch)
        forgetDaypartPause(db, target.id, target.campaign_id);
      db.update('ad_targets', target.id, patch);
      db.insert('ad_logs', {
        store_id: target.store_id,
        object_type: 'target',
        object_id: target.id,
        action: rule.action,
        before_json: { bid: target.bid, status: target.status },
        after_json: patch,
        rule_id: rule.id,
        created_by: userId ?? null,
        mode: 'local',
      });
      changed++;
    }
    return { changed, mode: 'local' };
  });
}
export const AMC_MODELS = [
  'reach_frequency',
  'conversion_paths',
  'time_to_convert',
  'new_to_brand',
  'channel_overlap',
  'last_touch',
] as const;
export const AUDIENCE_MODELS = [
  'exposed_no_purchase',
  'clicked_no_purchase',
  'high_frequency',
  'purchased',
  'new_to_brand',
  'repeat_purchase',
  'sp_exposed',
  'sb_exposed',
  'sd_exposed',
] as const;
export function amcPeople(db: Db, storeId: number) {
  const groups = new Map<string, any[]>();
  for (const e of db.find<any>('amc_events', {
    where: { store_id: storeId },
    orderBy: ['occurred_at'],
  }))
    groups.set(e.person_key, [...(groups.get(e.person_key) ?? []), e]);
  return [...groups].map(([key, events]) => ({
    key,
    events,
    exposures: events.filter((e) => e.event_type === 'impression').length,
    clicks: events.filter((e) => e.event_type === 'click').length,
    purchases: events.filter((e) => e.event_type === 'purchase').length,
    new_to_brand: events.some((e) => e.new_to_brand),
    revenue: events.reduce((a, e) => a + e.revenue, 0),
    channels: [...new Set(events.map((e) => e.ad_type))],
  }));
}
