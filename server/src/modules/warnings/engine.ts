import type { Db } from '../../db/db.ts';
import { profitReport } from '../finance/report.ts';
export const MODELS = [
  ['stockout', 'FBA 库存断货', 'listing', 'available', 'lte', 0],
  ['cover_low', 'FBA 可售天数过低', 'listing', 'cover', 'lt', 7],
  ['rating_low', '评分过低', 'listing', 'rating', 'lt', 3.5],
  ['rating_drop', '评分下降', 'listing', 'rating_drop', 'gt', 0.3],
  ['bsr_high', 'BSR 排名落后', 'listing', 'bsr', 'gt', 100000],
  ['bsr_drop', 'BSR 排名下滑', 'listing', 'bsr_growth', 'gt', 0.5],
  ['buybox_low', 'Buy Box 占比偏低', 'listing', 'buybox_pct', 'lt', 90],
  ['hijacker', '出现跟卖', 'listing', 'seller_count', 'gt', 1],
  ['hijacked', '跟卖标记命中', 'listing', 'hijacked', 'gt', 0],
  ['price_drop', '价格下降过快', 'listing', 'price_drop', 'gt', 0.2],
  ['units_drop', '销量下降', 'listing', 'units_drop', 'gt', 0.3],
  ['sessions_drop', '访客下降', 'listing', 'sessions_drop', 'gt', 0.3],
  ['conversion_low', '转化率偏低', 'listing', 'conversion', 'lt', 0.05],
  ['refund_high', '退款率偏高', 'listing', 'refund_rate', 'gt', 0.1],
  ['acos_high', 'ACOS 偏高', 'listing', 'acos', 'gt', 0.5],
  ['tacos_high', '广告花费占比偏高', 'listing', 'tacos', 'gt', 0.25],
  ['cpc_high', '点击成本偏高', 'listing', 'cpc', 'gt', 2],
  ['damaged', '仓库存在破损库存', 'stock', 'damaged', 'gt', 0],
  ['locked', '待质检库存积压', 'stock', 'locked', 'gt', 10],
  ['over_reserved', '库存占用超过库存', 'stock', 'over_reserved', 'gt', 0],
  ['inbound_high', '在途量明显高于可用量', 'stock', 'inbound_ratio', 'gt', 3],
  ['aged', '存在超龄批次', 'stock', 'age_days', 'gt', 180],
  ['negative_stock', '库存为负', 'stock', 'available', 'lt', 0],
  ['late_delivery', '订单超过预计送达日', 'order', 'late', 'gt', 0],
  ['unshipped', '订单待发货时间过长', 'order', 'unshipped_days', 'gt', 3],
  ['no_tracking', '已发货订单缺少跟踪号', 'order', 'missing_tracking', 'gt', 0],
  ['negative_profit', '店铺利润为负', 'finance', 'profit', 'lt', 0],
  ['low_margin', '店铺利润率偏低', 'finance', 'margin', 'lt', 0.05],
  ['overdue_payout', '结算回款逾期', 'settlement', 'overdue', 'gt', 0],
  ['expense_pending', '费用审批滞留', 'expense', 'pending_days', 'gt', 7],
  ['token_expiry', '店铺授权即将过期', 'store', 'expiry_days', 'lt', 7],
  ['email_unbound', '店铺未绑定邮件', 'store', 'email_bound', 'lt', 1],
  ['ads_unauthorized', '广告未授权', 'store', 'ads_authorized', 'lt', 1],
  ['auth_disconnected', '店铺授权已失效', 'store', 'disconnected', 'gt', 0],
  ['inactive_store', '店铺已停用', 'store', 'inactive', 'gt', 0],
].map(([code, label, source, field, op, threshold]) => ({
  code: String(code),
  label: String(label),
  source: String(source),
  field: String(field),
  op: String(op),
  threshold: Number(threshold),
}));
type Observation = {
  key: string;
  store_id: number | null;
  label: string;
  [key: string]: unknown;
};
function observations(db: Db): Record<string, Observation[]> {
  const today = new Date().toISOString().slice(0, 10);
  const now = Date.now();
  const listing = db.has('listings')
    ? db
        .all<any>(
          `SELECT l.*,COALESCE(d.fba_available,0) AS available,d.units_ordered,COALESCE(d.hijacked,0) AS hijacked,d.sessions,d.ad_spend,d.ad_sales,d.ad_clicks,d.refunds,d.price AS last_price FROM listings l LEFT JOIN listing_daily_stats d ON d.listing_id=l.id AND d.date=(SELECT MAX(date) FROM listing_daily_stats)`,
        )
        .map((l) => {
          const recent = db.get<any>(
            "SELECT SUM(units_ordered) AS units,SUM(sessions) AS sessions,SUM(ad_spend) AS spend,SUM(ad_sales) AS ad_sales,SUM(ad_clicks) AS clicks,SUM(refunds) AS refunds FROM listing_daily_stats WHERE listing_id=? AND date>=date(?,'-6 day')",
            l.id,
            today,
          );
          const prior = db.get<any>(
            "SELECT SUM(units_ordered) AS units,SUM(sessions) AS sessions,AVG(rating) AS rating,AVG(bsr) AS bsr,AVG(price) AS price FROM listing_daily_stats WHERE listing_id=? AND date BETWEEN date(?,'-13 day') AND date(?,'-7 day')",
            l.id,
            today,
            today,
          );
          return {
            ...l,
            key: `listing:${l.id}`,
            label: l.msku,
            cover: recent.units ? l.available / (recent.units / 7) : null,
            rating_drop: prior.rating ? prior.rating - l.rating : null,
            bsr_growth: prior.bsr ? (l.bsr - prior.bsr) / prior.bsr : null,
            price_drop: prior.price
              ? (prior.price - l.price) / prior.price
              : null,
            units_drop: prior.units
              ? (prior.units - recent.units) / prior.units
              : null,
            sessions_drop: prior.sessions
              ? (prior.sessions - recent.sessions) / prior.sessions
              : null,
            conversion: recent.sessions ? recent.units / recent.sessions : null,
            refund_rate: recent.units ? recent.refunds / recent.units : null,
            acos: recent.ad_sales ? recent.spend / recent.ad_sales : null,
            tacos:
              recent.units && l.price
                ? recent.spend / (recent.units * l.price)
                : null,
            cpc: recent.clicks ? recent.spend / recent.clicks : null,
          };
        })
    : [];
  const stock = db.has('stock')
    ? db
        .all<any>(
          "SELECT s.*,k.sku,(SELECT MAX(julianday('now')-julianday(received_at)) FROM stock_lots x WHERE x.sku_id=s.sku_id AND x.warehouse_id=s.warehouse_id AND qty>0) AS age_days FROM stock s JOIN skus k ON k.id=s.sku_id",
        )
        .map((s) => ({
          ...s,
          key: `stock:${s.sku_id}:${s.warehouse_id}`,
          store_id: null,
          label: `${s.sku} / 仓库 ${s.warehouse_id}`,
          over_reserved: s.reserved - s.available,
          inbound_ratio: s.in_transit / Math.max(1, s.available),
        }))
    : [];
  const order = db.has('orders')
    ? db
        .find<any>('orders')
        .map((o) => ({
          ...o,
          key: `order:${o.id}`,
          label: o.order_no,
          late:
            o.delivery_date &&
            o.delivery_date < today &&
            !['delivered', 'cancelled'].includes(o.status)
              ? 1
              : 0,
          unshipped_days: ['pending', 'unshipped'].includes(o.status)
            ? (now - Date.parse(o.purchase_at)) / 86400000
            : 0,
          missing_tracking: o.status === 'shipped' && !o.tracking_no ? 1 : 0,
        }))
    : [];
  const finance =
    db.has('expenses') && db.has('orders')
      ? profitReport(db, { group: 'store' }).items.map((r) => ({
          ...r,
          key: `finance:${r.store_id}`,
          label: r.store,
        }))
      : [];
  const settlement = db.has('settlements')
    ? db
        .find<any>('settlements')
        .map((r) => ({
          ...r,
          key: `settlement:${r.id}`,
          label: r.settlement_no,
          overdue:
            r.expected_date && r.expected_date < today && r.net > r.paid
              ? r.net - r.paid
              : 0,
        }))
    : [];
  const expense = db.has('expenses')
    ? db
        .find<any>('expenses')
        .map((r) => ({
          ...r,
          key: `expense:${r.id}`,
          label: r.name,
          pending_days:
            r.status === 'pending_approval'
              ? (now - Date.parse(r.created_at)) / 86400000
              : 0,
        }))
    : [];
  const store = db
    .find<any>('stores')
    .map((s) => ({
      ...s,
      store_id: s.id,
      key: `store:${s.id}`,
      label: s.name,
      expiry_days: s.token_expires_at
        ? (Date.parse(s.token_expires_at) - now) / 86400000
        : null,
      email_bound: Number(s.email_bound),
      ads_authorized: Number(s.ads_authorized),
      disconnected: s.auth_status !== 'connected' ? 1 : 0,
      inactive: s.status !== 'active' ? 1 : 0,
    }));
  return { listing, stock, order, finance, settlement, expense, store };
}
export function scanWarnings(db: Db, storeIds: number[] | null = null) {
  const data = observations(db);
  const now = new Date().toISOString();
  let created = 0,
    active = 0;
  return db.tx(() => {
    for (const rule of db.find<any>('warning_rules', {
      where: { enabled: true },
    })) {
      const model = MODELS.find((m) => m.code === rule.model_code);
      if (!model) continue;
      const seen = new Set<string>();
      for (const o of data[model.source] ?? []) {
        if (storeIds && (o.store_id === null || !storeIds.includes(o.store_id)))
          continue;
        if (rule.store_id && rule.store_id !== o.store_id) continue;
        const raw = o[model.field];
        if (raw === null || raw === undefined) continue;
        const value = Number(raw);
        if (!Number.isFinite(value)) continue;
        const threshold = rule.threshold ?? model.threshold;
        const hit =
          model.op === 'lt'
            ? value < threshold
            : model.op === 'lte'
              ? value <= threshold
              : value > threshold;
        if (!hit) continue;
        const fingerprint = `${rule.id}:${o.key}`;
        seen.add(fingerprint);
        active++;
        const old = db.findOne<any>('warning_events', { fingerprint });
        const patch = {
          value,
          threshold,
          last_seen: now,
          title: `${model.label}：${o.label}`,
          status: old && old.status !== 'resolved' ? old.status : 'open',
          resolved_at: null,
        };
        if (old) db.update('warning_events', old.id, patch);
        else {
          db.insert('warning_events', {
            ...patch,
            rule_id: rule.id,
            store_id: o.store_id,
            fingerprint,
            object_key: o.key,
            model_code: model.code,
            level: rule.level,
            first_seen: now,
          });
          created++;
        }
      }
      for (const event of db.find<any>('warning_events', {
        where: { rule_id: rule.id },
      })) {
        if (
          storeIds &&
          (event.store_id === null || !storeIds.includes(event.store_id))
        )
          continue;
        if (!seen.has(event.fingerprint) && event.status !== 'resolved')
          db.update('warning_events', event.id, {
            status: 'resolved',
            resolved_at: now,
          });
      }
    }
    return { created, active, models: MODELS.length };
  });
}
