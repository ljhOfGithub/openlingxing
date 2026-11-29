import type { Db } from '../../db/db.ts';
import type { AuthUser } from '../../lib/http.ts';
import { badRequest } from '../../lib/http.ts';
import { storeScopeSql } from '../../core/middleware.ts';
import { round2 } from '../../../../shared/fees.ts';

export type CostMethod = 'fifo' | 'moving_avg' | 'month_avg';
export interface ProfitRow {
  key: string;
  date: string;
  store_id: number;
  store: string;
  orders: number;
  units: number;
  sales: number;
  refunds: number;
  commission: number;
  fulfillment: number;
  purchase_cost: number;
  first_leg: number;
  ad_spend: number;
  expenses: number;
  profit: number;
  margin: number;
}
export interface ReportOptions {
  from?: string;
  to?: string;
  storeId?: number;
  method?: CostMethod;
  group?: 'date' | 'store' | 'order';
  user?: AuthUser;
}

/** 加权法从收发存流水重放，先进先出使用订单记录的实际历史成本。 */
function costReader(db: Db, method: CostMethod) {
  const cache = new Map<string, number>();
  return (skuId: number, date: string, fallback: number) => {
    if (method === 'fifo' || !db.has('stock_movements')) return fallback;
    const key = `${skuId}:${method === 'month_avg' ? date.slice(0, 7) : date}`;
    if (cache.has(key)) return cache.get(key)!;
    const until =
      method === 'month_avg'
        ? `${date.slice(0, 7)}-31T23:59:59.999Z`
        : `${date}T23:59:59.999Z`;
    const rows = db.all<{
      qty: number;
      unit_cost: number;
      occurred_at: string;
    }>(
      'SELECT qty, unit_cost, occurred_at FROM stock_movements WHERE sku_id = ? AND occurred_at <= ? ORDER BY occurred_at,id',
      skuId,
      until,
    );
    let qty = 0;
    let value = 0;
    let cost = fallback;
    if (method === 'moving_avg') {
      for (const r of rows) {
        if (r.qty > 0) {
          value += r.qty * r.unit_cost;
          qty += r.qty;
          cost = qty > 0 ? value / qty : cost;
        } else {
          const out = Math.min(qty, -r.qty);
          qty -= out;
          value = Math.max(0, value - out * cost);
        }
      }
    } else {
      const month = date.slice(0, 7);
      let monthReceipts = 0;
      let monthValue = 0;
      for (const r of rows) {
        if (r.occurred_at.slice(0, 7) === month) {
          if (r.qty > 0) {
            monthReceipts += r.qty;
            monthValue += r.qty * r.unit_cost;
          }
        } else if (r.qty > 0) {
          qty += r.qty;
          value += r.qty * r.unit_cost;
        } else {
          const out = Math.min(qty, -r.qty);
          const avg = qty ? value / qty : fallback;
          qty -= out;
          value = Math.max(0, value - out * avg);
        }
      }
      if (qty + monthReceipts > 0)
        cost = (value + monthValue) / (qty + monthReceipts);
    }
    cache.set(key, cost);
    return cost;
  };
}

export function profitReport(db: Db, opts: ReportOptions = {}) {
  const to = opts.to ?? new Date().toISOString().slice(0, 10);
  const from =
    opts.from ??
    new Date(new Date(`${to}T00:00:00Z`).getTime() - 29 * 86400000)
      .toISOString()
      .slice(0, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
    from > to
  )
    throw badRequest('日期范围不正确');
  const method = opts.method ?? 'fifo';
  const group = opts.group ?? 'date';
  const scope = opts.user ? storeScopeSql(opts.user, 'o.store_id') : null;
  const params: unknown[] = [
    from,
    to,
    ...(opts.storeId ? [opts.storeId] : []),
    ...(scope?.params ?? []),
  ];
  const orders = db.all<any>(
    `SELECT o.*, s.name AS store_name FROM orders o JOIN stores s ON s.id=o.store_id WHERE o.purchase_date BETWEEN ? AND ? AND o.status NOT IN ('cancelled','canceled') ${opts.storeId ? 'AND o.store_id=?' : ''} ${scope ? `AND ${scope.sql}` : ''} ORDER BY o.purchase_date,o.id`,
    ...params,
  );
  const costs = costReader(db, method);
  const groups = new Map<string, ProfitRow>();
  const storeScope = opts.user ? storeScopeSql(opts.user, 'id') : null;
  const stores = new Map(
    db
      .all<{
        id: number;
        name: string;
      }>(`SELECT id,name FROM stores WHERE 1=1 ${opts.storeId ? 'AND id=?' : ''} ${storeScope ? `AND ${storeScope.sql}` : ''}`, ...(opts.storeId ? [opts.storeId] : []), ...(storeScope?.params ?? []))
      .map((r) => [r.id, r.name]),
  );
  const dailyRevenue = new Map<string, number>();
  const dailyUnits = new Map<string, number>();
  const dailyOrders = new Map<string, number>();
  for (const o of orders) {
    const key = `${o.store_id}:${o.purchase_date}`;
    dailyUnits.set(key, (dailyUnits.get(key) ?? 0) + o.qty);
    dailyOrders.set(key, (dailyOrders.get(key) ?? 0) + 1);
    dailyRevenue.set(
      key,
      (dailyRevenue.get(key) ?? 0) + o.total * o.exchange_rate,
    );
  }
  const ads = new Map(
    db
      .all<{
        store_id: number;
        date: string;
        amount: number;
      }>(
        'SELECT l.store_id,d.date,SUM(d.ad_spend*COALESCE(e.rate,1)) AS amount FROM listing_daily_stats d JOIN listings l ON l.id=d.listing_id LEFT JOIN exchange_rates e ON e.currency=l.currency WHERE d.date BETWEEN ? AND ? GROUP BY l.store_id,d.date',
        from,
        to,
      )
      .map((r) => [`${r.store_id}:${r.date}`, r.amount]),
  );
  const expenses = db.has('expenses')
    ? db.all<any>(
        "SELECT x.*,COALESCE(e.rate,1) AS rate FROM expenses x LEFT JOIN exchange_rates e ON e.currency=x.currency WHERE x.date BETWEEN ? AND ? AND x.status='approved'",
        from,
        to,
      )
    : [];
  for (const o of orders) {
    const key =
      group === 'order'
        ? o.order_no
        : group === 'store'
          ? String(o.store_id)
          : o.purchase_date;
    const r = groups.get(key) ?? {
      key,
      date: o.purchase_date,
      store_id: o.store_id,
      store: group === 'date' ? '全部店铺' : o.store_name,
      orders: 0,
      units: 0,
      sales: 0,
      refunds: 0,
      commission: 0,
      fulfillment: 0,
      purchase_cost: 0,
      first_leg: 0,
      ad_spend: 0,
      expenses: 0,
      profit: 0,
      margin: 0,
    };
    r.orders++;
    r.units += o.qty;
    const sales = o.total * o.exchange_rate;
    r.sales += sales;
    const items = db.find<any>('order_items', { where: { order_id: o.id } });
    for (const it of items) {
      r.refunds += it.refund_qty * it.price * o.exchange_rate;
      r.commission += it.commission * o.exchange_rate;
      r.fulfillment += it.fba_fee * o.exchange_rate;
      r.purchase_cost +=
        it.qty * costs(it.sku_id, o.purchase_date, it.unit_cost_cny);
      r.first_leg += it.qty * it.first_leg_cny;
    }
    const dayKey = `${o.store_id}:${o.purchase_date}`;
    const quantityWeight = dailyUnits.get(dayKey)
      ? o.qty / dailyUnits.get(dayKey)!
      : 1 / (dailyOrders.get(dayKey) || 1);
    const revenueWeight = dailyRevenue.get(dayKey)
      ? sales / dailyRevenue.get(dayKey)!
      : quantityWeight;
    r.ad_spend += (ads.get(dayKey) ?? 0) * revenueWeight;
    r.expenses += expenses
      .filter((e) => e.store_id === o.store_id && e.date === o.purchase_date)
      .reduce(
        (sum, e) =>
          sum +
          e.amount *
            e.rate *
            (e.allocation_basis === 'units' ? quantityWeight : revenueWeight),
        0,
      );
    groups.set(key, r);
  }
  // 零订单日也发生广告费和经营费用；保留独立调整行，不能因没有分摊对象漏记。
  const costDays = new Set([
    ...ads.keys(),
    ...expenses.map((e) => `${e.store_id}:${e.date}`),
  ]);
  for (const dayKey of costDays) {
    if (dailyOrders.get(dayKey)) continue;
    const [storeText, date] = dayKey.split(':');
    const storeId = Number(storeText);
    if (!date || !stores.has(storeId)) continue;
    const adCost = ads.get(dayKey) ?? 0;
    const expenseCost = expenses
      .filter((e) => e.store_id === storeId && e.date === date)
      .reduce((sum, e) => sum + e.amount * e.rate, 0);
    if (!adCost && !expenseCost) continue;
    const key =
      group === 'store'
        ? String(storeId)
        : group === 'order'
          ? `未分摊费用:${dayKey}`
          : date;
    const row = groups.get(key) ?? {
      key,
      date,
      store_id: storeId,
      store: group === 'date' ? '全部店铺' : stores.get(storeId)!,
      orders: 0,
      units: 0,
      sales: 0,
      refunds: 0,
      commission: 0,
      fulfillment: 0,
      purchase_cost: 0,
      first_leg: 0,
      ad_spend: 0,
      expenses: 0,
      profit: 0,
      margin: 0,
    };
    row.ad_spend += adCost;
    row.expenses += expenseCost;
    groups.set(key, row);
  }
  const items = [...groups.values()].map((r) => {
    r.profit =
      r.sales -
      r.refunds -
      r.commission -
      r.fulfillment -
      r.purchase_cost -
      r.first_leg -
      r.ad_spend -
      r.expenses;
    r.margin = r.sales ? r.profit / r.sales : 0;
    return Object.fromEntries(
      Object.entries({ ...r, id: r.key }).map(([k, v]) => [
        k,
        typeof v === 'number' &&
        !['store_id', 'orders', 'units', 'margin'].includes(k)
          ? round2(v)
          : v,
      ]),
    ) as unknown as ProfitRow;
  });
  const summary = {
    sales: round2(items.reduce((a, r) => a + r.sales, 0)),
    profit: round2(items.reduce((a, r) => a + r.profit, 0)),
    orders: orders.length,
    units: orders.reduce((a, o) => a + o.qty, 0),
    margin: 0,
  };
  summary.margin = summary.sales ? summary.profit / summary.sales : 0;
  return {
    from,
    to,
    method,
    group,
    currency: 'CNY',
    items,
    summary,
    basis:
      '订单收入与费用、历史商品成本、日度广告支出、已审批费用；平台费用缺失时不自动补造。月末加权在月结前会变化。',
  };
}
