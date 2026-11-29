import { z } from 'zod';
import type { Db } from '../../db/db.ts';
import type { AuthUser } from '../../lib/http.ts';
import { storeScopeSql } from '../../core/middleware.ts';
import { dateField } from '../../lib/resource.ts';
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
  from: dateField.optional(),
  to: dateField.optional(),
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
const GROUP_KEYS: Record<string, string> = {
  day: 'd.date',
  store: 's.id',
  platform: 's.platform',
  listing: 'l.id',
  asin: 'l.asin',
  parent_asin: 'COALESCE(l.parent_asin,l.asin)',
  sku: 'k.id',
  owner: 'u.id',
};
export interface OrderSalesQuery {
  from: string;
  to: string;
  dimension?: string;
  store_id?: number;
  keyword?: string;
  listing_id?: number;
}
/** 订单作为销售与退款来源；一张多商品订单在每组内及汇总中分别去重。 */
export function orderSalesRows(
  db: Db,
  q: OrderSalesQuery,
  user?: AuthUser,
): { items: any[]; orders: number } {
  const dimension = q.dimension ?? 'day';
  if (!Object.hasOwn(DIMENSIONS, dimension)) throw badRequest('统计维度无效');
  if (
    !dateField.safeParse(q.from).success ||
    !dateField.safeParse(q.to).success ||
    q.from > q.to
  )
    throw badRequest('日期范围不正确');
  const names: Record<string, string> = {
    ...DIMENSIONS,
    day: 'o.purchase_date',
    listing: "COALESCE(l.msku,i.msku,'未关联Listing')",
    asin: "COALESCE(l.asin,i.asin,'未关联ASIN')",
    parent_asin: "COALESCE(l.parent_asin,l.asin,i.asin,'未关联ASIN')",
    sku: "COALESCE(k.sku,'未关联SKU')",
  };
  const groups: Record<string, string> = {
    ...GROUP_KEYS,
    day: 'o.purchase_date',
    listing: "COALESCE(l.id,i.listing_id,i.msku,'未关联Listing')",
    asin: names.asin!,
    parent_asin: names.parent_asin!,
  };
  const scope = user ? storeScopeSql(user, 'o.store_id') : null;
  const params: unknown[] = [
    q.from,
    q.to,
    ...(q.store_id ? [q.store_id] : []),
    ...(q.keyword ? [`%${q.keyword}%`, `%${q.keyword}%`] : []),
    ...(q.listing_id ? [q.listing_id] : []),
    ...(scope?.params ?? []),
  ];
  const where = `o.status NOT IN ('cancelled','canceled') AND o.purchase_date BETWEEN ? AND ? ${q.store_id ? 'AND o.store_id=?' : ''} ${q.keyword ? 'AND (COALESCE(l.asin,i.asin) LIKE ? OR k.sku LIKE ?)' : ''} ${q.listing_id ? 'AND i.listing_id=?' : ''} ${scope ? `AND ${scope.sql}` : ''}`;
  const joins =
    'FROM orders o JOIN order_items i ON i.order_id=o.id JOIN stores s ON s.id=o.store_id LEFT JOIN listings l ON l.id=i.listing_id LEFT JOIN skus k ON k.id=i.sku_id LEFT JOIN users u ON u.id=l.owner_id';
  const value =
    '(CASE WHEN totals.amount<>0 THEN i.total/totals.amount WHEN totals.units<>0 THEN i.qty*1.0/totals.units ELSE 1.0/totals.lines END)*o.total';
  const items = db.all<any>(
    `SELECT ${names[dimension]} AS name,${groups[dimension]} AS group_key,MIN(o.store_id) AS store_id,MIN(l.id) AS listing_id,MIN(k.id) AS sku_id,COUNT(DISTINCT o.id) AS orders,SUM(i.qty) AS units,SUM((${value})*o.exchange_rate) AS sales,SUM(${value}) AS sales_native,SUM(i.refund_qty) AS refunds,SUM(i.refund_qty*i.price*o.exchange_rate) AS refund_amount,SUM(i.refund_qty*i.price) AS refund_amount_native ${joins} JOIN (SELECT order_id,SUM(total) AS amount,SUM(qty) AS units,COUNT(*) AS lines FROM order_items GROUP BY order_id) totals ON totals.order_id=o.id WHERE ${where} GROUP BY ${groups[dimension]}`,
    ...params,
  );
  const orders = db.get<{ orders: number }>(
    `SELECT COUNT(DISTINCT o.id) AS orders ${joins} WHERE ${where}`,
    ...params,
  )!.orders;
  return { items, orders };
}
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
    `SELECT ${DIMENSIONS[q.dimension]} AS name,${GROUP_KEYS[q.dimension]} AS group_key,MIN(l.id) AS id,SUM(d.sessions) AS sessions,SUM(d.page_views) AS views,SUM(d.ad_spend*COALESCE(e.rate,1)) AS ad_spend,SUM(d.ad_sales*COALESCE(e.rate,1)) AS ad_sales,SUM(d.ad_clicks) AS clicks,SUM(d.ad_impressions) AS impressions,AVG(d.rating) AS rating FROM listing_daily_stats d JOIN listings l ON l.id=d.listing_id JOIN stores s ON s.id=l.store_id JOIN skus k ON k.id=l.sku_id LEFT JOIN users u ON u.id=l.owner_id LEFT JOIN exchange_rates e ON e.currency=l.currency WHERE d.date BETWEEN ? AND ? ${q.store_id ? 'AND l.store_id=?' : ''} ${q.keyword ? 'AND (l.asin LIKE ? OR k.sku LIKE ?)' : ''} ${scope ? `AND ${scope.sql}` : ''} GROUP BY ${GROUP_KEYS[q.dimension]}`,
    ...params,
  );
  const actual = orderSalesRows(db, { ...q, from, to }, user);
  const merged = new Map(
    rows.map((row) => [
      String(row.group_key),
      { ...row, units: 0, orders: 0, sales: 0, refunds: 0, refund_amount: 0 },
    ]),
  );
  for (const row of actual.items) {
    const traffic = merged.get(String(row.group_key)) ?? {
      sessions: 0,
      views: 0,
      ad_spend: 0,
      ad_sales: 0,
      clicks: 0,
      impressions: 0,
      rating: null,
    };
    merged.set(String(row.group_key), { ...traffic, ...row });
  }
  const combined = [...merged.values()].sort((a, b) =>
    q.dimension === 'day'
      ? String(a.name).localeCompare(String(b.name))
      : b.sales - a.sales,
  );

  return {
    from,
    to,
    distinctOrders: actual.orders,
    items: combined.map((r) => ({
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
      id: q.dimension === 'day' ? r.name : `${q.dimension}:${r.group_key}`,
      key: `${q.dimension}:${r.group_key}`,
    })),
    summary: {
      sales,
      units: total(current.items, 'units'),
      orders: current.distinctOrders,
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
