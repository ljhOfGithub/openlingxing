import { z } from 'zod';
import type { Db } from '../../db/db.ts';
import type { AuthUser } from '../../lib/http.ts';
import { storeScopeSql } from '../../core/middleware.ts';
import { badRequest } from '../../lib/http.ts';
import { round2 } from '../../../../shared/fees.ts';

export const analysisSchema = z.object({
  dimension: z
    .enum([
      'day',
      'store',
      'platform',
      'listing',
      'asin',
      'parent_asin',
      'sku',
      'owner',
    ])
    .default('day'),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  store_id: z.coerce.number().optional(),
  keyword: z.string().optional(),
});
export type AnalysisConfig = z.input<typeof analysisSchema>;
const DIMENSIONS: Record<string, string> = {
  day: 'd.date',
  store: 's.name',
  platform: 's.platform',
  listing: 'l.msku',
  asin: 'l.asin',
  parent_asin: 'COALESCE(l.parent_asin,l.asin)',
  sku: 'k.sku',
  owner: "COALESCE(u.name,'未分配')",
};
function rawSales(db: Db, q: z.output<typeof analysisSchema>, user?: AuthUser) {
  const to = q.to ?? new Date().toISOString().slice(0, 10);
  const from =
    q.from ??
    new Date(new Date(`${to}T00:00:00Z`).getTime() - 29 * 86400000)
      .toISOString()
      .slice(0, 10);
  if (from > to) throw badRequest('开始日期不能晚于结束日期');
  const scope = user ? storeScopeSql(user, 'l.store_id') : null;
  const params: unknown[] = [
    from,
    to,
    ...(q.store_id ? [q.store_id] : []),
    ...(q.keyword ? [`%${q.keyword}%`, `%${q.keyword}%`] : []),
    ...(scope?.params ?? []),
  ];
  const rows = db.all<any>(
    `SELECT ${DIMENSIONS[q.dimension]} AS name,MIN(l.id) AS id,SUM(d.units_ordered) AS units,SUM(d.orders_count) AS orders,SUM(d.sales_amount*COALESCE(e.rate,1)) AS sales,SUM(d.sessions) AS sessions,SUM(d.page_views) AS views,SUM(d.refunds) AS refunds,SUM(d.refund_amount*COALESCE(e.rate,1)) AS refund_amount,SUM(d.ad_spend*COALESCE(e.rate,1)) AS ad_spend,SUM(d.ad_sales*COALESCE(e.rate,1)) AS ad_sales,SUM(d.ad_clicks) AS clicks,SUM(d.ad_impressions) AS impressions,AVG(d.rating) AS rating FROM listing_daily_stats d JOIN listings l ON l.id=d.listing_id JOIN stores s ON s.id=l.store_id JOIN skus k ON k.id=l.sku_id LEFT JOIN users u ON u.id=l.owner_id LEFT JOIN exchange_rates e ON e.currency=l.currency WHERE d.date BETWEEN ? AND ? ${q.store_id ? 'AND l.store_id=?' : ''} ${q.keyword ? 'AND (l.asin LIKE ? OR k.sku LIKE ?)' : ''} ${scope ? `AND ${scope.sql}` : ''} GROUP BY ${DIMENSIONS[q.dimension]} ORDER BY ${q.dimension === 'day' ? 'name' : 'sales DESC'} LIMIT 5000`,
    ...params,
  );
  return {
    from,
    to,
    items: rows.map((r) => ({
      ...r,
      sales: round2(r.sales),
      ad_spend: round2(r.ad_spend),
      ad_sales: round2(r.ad_sales),
      conversion: r.sessions ? r.units / r.sessions : 0,
      acos: r.ad_sales ? r.ad_spend / r.ad_sales : 0,
      tacos: r.sales ? r.ad_spend / r.sales : 0,
      ctr: r.impressions ? r.clicks / r.impressions : 0,
      cpc: r.clicks ? r.ad_spend / r.clicks : 0,
      refund_rate: r.units ? r.refunds / r.units : 0,
    })),
  };
}
export function salesAnalysis(db: Db, input: AnalysisConfig, user?: AuthUser) {
  const q = analysisSchema.parse(input);
  const current = rawSales(db, q, user);
  const days =
    Math.round((Date.parse(current.to) - Date.parse(current.from)) / 86400000) +
    1;
  const shift = (d: string, n: number) =>
    new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000)
      .toISOString()
      .slice(0, 10);
  const previous = rawSales(
    db,
    { ...q, from: shift(current.from, -days), to: shift(current.to, -days) },
    user,
  );
  const yearFrom = new Date(`${current.from}T00:00:00Z`);
  yearFrom.setUTCFullYear(yearFrom.getUTCFullYear() - 1);
  const yearTo = new Date(`${current.to}T00:00:00Z`);
  yearTo.setUTCFullYear(yearTo.getUTCFullYear() - 1);
  const year = rawSales(
    db,
    {
      ...q,
      from: yearFrom.toISOString().slice(0, 10),
      to: yearTo.toISOString().slice(0, 10),
    },
    user,
  );
  const total = (rows: any[], k: string) =>
    round2(rows.reduce((a, r) => a + Number(r[k] ?? 0), 0));
  const sales = total(current.items, 'sales');
  const prevSales = total(previous.items, 'sales');
  const yearSales = total(year.items, 'sales');
  return {
    ...current,
    dimension: q.dimension,
    currency: 'CNY',
    items: current.items.map((r, i) => ({
      ...r,
      id: q.dimension === 'day' ? r.name : r.id,
      key: r.name,
    })),
    summary: {
      sales,
      units: total(current.items, 'units'),
      orders: total(current.items, 'orders'),
      ad_spend: total(current.items, 'ad_spend'),
      refunds: total(current.items, 'refunds'),
      previous_sales: prevSales,
      mom: prevSales ? (sales - prevSales) / prevSales : null,
      year_sales: yearSales,
      yoy: yearSales ? (sales - yearSales) / yearSales : null,
    },
    previous: { from: previous.from, to: previous.to },
    year: { from: year.from, to: year.to },
    note: year.items.length ? '' : '同比期间没有数据，未填写推测增长率。',
  };
}
