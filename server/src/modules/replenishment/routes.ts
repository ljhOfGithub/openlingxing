import { safeSort } from '../../lib/resource.ts';
/**
 * 补货建议：按 SKU × 渠道（FBA 店铺 / 本地仓 / 海外仓）计算建议补货量，分快递/空运/海运给出时效与运费，
 * 支持补货试算（未来 90 天库存走势）与补货计划（一键生成采购单 / 发货单）.
 * Mounted at /api/replenishment.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import {
  badRequest,
  idParam,
  listQuery,
  notFound,
  ok,
  paged,
  parseBody,
  parseQuery,
  requirePerm,
} from '../../lib/http.ts';
import type { AppEnv } from '../../lib/http.ts';
import type { Db } from '../../db/db.ts';
import { exportData } from '../../core/transfer.ts';
import { maybeJson } from '../../lib/json.ts';
import { nextNo } from '../../db/seed.ts';

const routes = new Hono<AppEnv>();

/** 渠道参数：头程时效（天）与参考运费（CNY/kg） */
export const CHANNELS = [
  {
    code: 'express',
    name: '快递',
    transit_days: 7,
    rate_per_kg: 48,
    max_kg: 30,
  },
  {
    code: 'air',
    name: '空运',
    transit_days: 14,
    rate_per_kg: 26,
    max_kg: 1000,
  },
  {
    code: 'sea',
    name: '海运',
    transit_days: 38,
    rate_per_kg: 7.5,
    max_kg: 20000,
  },
] as const;

export type Scope = 'fba' | 'local' | 'overseas';

export interface SalesPoint {
  day: string;
  units: number;
}

export interface SuggestionInput {
  sku_id: number;
  scope: Scope;
  /** FBA: store id, local/overseas: warehouse id */
  target_id: number;
  target_name: string;
  sales: SalesPoint[];
  available: number;
  inbound: number;
  on_order?: number;
  lead_time_days: number;
  safety_stock_days: number;
  target_cover_days: number;
  min_order_qty: number;
  order_multiple: number;
  weight_g: number;
}

export interface ChannelSuggestion {
  channel: string;
  channel_name: string;
  transit_days: number;
  lead_total_days: number;
  suggest_qty: number;
  est_freight_cny: number;
}

export interface Suggestion {
  sku_id: number;
  scope: Scope;
  target_id: number;
  target_name: string;
  velocity: {
    d7: number;
    d14: number;
    d30: number;
    d90: number;
    weighted: number;
  };
  available: number;
  inbound: number;
  on_order: number;
  lead_time_days: number;
  safety_stock_days: number;
  target_cover_days: number;
  days_of_cover: number | null;
  stockout_risk: 'none' | 'low' | 'medium' | 'high';
  base_qty: number;
  channels: ChannelSuggestion[];
  recommended_channel: string;
  weight_g: number;
  sku?: string;
  sku_name?: string;
  category?: string | null;
}

/** 加权日均销量：7 天 0.4、14 天 0.3、30 天 0.2、90 天 0.1（窗口不足时按可用窗口重新归一化） */
export function velocity(
  sales: SalesPoint[],
  today: string,
): Suggestion['velocity'] {
  const avg = (days: number) => {
    const cutoff = new Date(
      new Date(`${today}T00:00:00Z`).getTime() - (days - 1) * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    const rows = sales.filter((s) => s.day >= cutoff && s.day <= today);
    return rows.length
      ? round4(rows.reduce((a, s) => a + s.units, 0) / days)
      : 0;
  };
  const d7 = avg(7);
  const d14 = avg(14);
  const d30 = avg(30);
  const d90 = avg(90);
  const weights: Array<[number, number]> = [
    [d7, 0.4],
    [d14, 0.3],
    [d30, 0.2],
    [d90, 0.1],
  ];
  const usable = weights.filter(([v]) => v > 0);
  const wsum = usable.reduce((a, [, w]) => a + w, 0) || 1;
  return {
    d7: round2(d7),
    d14: round2(d14),
    d30: round2(d30),
    d90: round2(d90),
    weighted: round2(usable.reduce((a, [v, w]) => a + v * w, 0) / wsum),
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10000) / 10000;

export function computeSuggestion(
  input: SuggestionInput,
  today: string,
): Suggestion {
  const v = velocity(input.sales, today);
  const coverDays =
    v.weighted > 0 ? Math.floor(input.available / v.weighted) : null;
  const risk: Suggestion['stockout_risk'] =
    coverDays === null
      ? 'none'
      : coverDays <= 0
        ? 'high'
        : coverDays <= 7
          ? 'high'
          : coverDays <= input.lead_time_days
            ? 'medium'
            : coverDays <= input.lead_time_days + input.safety_stock_days
              ? 'low'
              : 'none';
  const roundTo = (qty: number) => {
    const mult = Math.max(1, input.order_multiple);
    const q = Math.ceil(Math.max(qty, 0) / mult) * mult;
    return q > 0 ? Math.max(q, input.min_order_qty) : 0;
  };
  const channels: ChannelSuggestion[] = CHANNELS.map((ch) => {
    const leadTotal = input.lead_time_days + ch.transit_days;
    const target =
      v.weighted *
      (leadTotal + input.safety_stock_days + input.target_cover_days);
    const raw =
      target - input.available - input.inbound - (input.on_order ?? 0);
    const qty = roundTo(raw);
    return {
      channel: ch.code,
      channel_name: ch.name,
      transit_days: ch.transit_days,
      lead_total_days: leadTotal,
      suggest_qty: qty,
      est_freight_cny: round2(((qty * input.weight_g) / 1000) * ch.rate_per_kg),
    };
  });
  // 快递时效最短但运费最高；海运最便宜但时效最长。推荐：高风险用快递，低风险用海运，其余空运
  const recommended =
    risk === 'high' || risk === 'medium'
      ? 'express'
      : risk === 'low'
        ? 'air'
        : 'sea';
  const base = channels.find((c) => c.channel === 'air')!;
  return {
    sku_id: input.sku_id,
    scope: input.scope,
    target_id: input.target_id,
    target_name: input.target_name,
    velocity: v,
    available: input.available,
    inbound: input.inbound,
    on_order: input.on_order ?? 0,
    lead_time_days: input.lead_time_days,
    safety_stock_days: input.safety_stock_days,
    target_cover_days: input.target_cover_days,
    days_of_cover: coverDays,
    stockout_risk: risk,
    base_qty: base.suggest_qty,
    channels,
    recommended_channel: recommended,
    weight_g: input.weight_g,
  };
}

/** FBA：按店铺 × SKU（同店多 Listing 合并），库存取最新日度行 */
function fbaInputs(
  db: Db,
  today: string,
  storeId?: number,
  skuId?: number,
): SuggestionInput[] {
  const latest = db.get<{ date: string }>(
    'SELECT MAX(date) AS date FROM listing_daily_stats',
  )!.date;
  const rows = db.all<{
    sku_id: number;
    store_id: number;
    store_name: string;
    available: number;
    inbound: number;
    lead_time_days: number;
    safety_stock_days: number;
    target_cover_days: number;
    min_order_qty: number;
    order_multiple: number;
    weight_g: number;
  }>(
    `SELECT l.sku_id, l.store_id, st.name AS store_name, SUM(d.fba_available) AS available, SUM(d.fba_inbound) AS inbound, k.lead_time_days, k.safety_stock_days, k.target_cover_days, k.min_order_qty, k.order_multiple, k.weight_g
     FROM listing_daily_stats d JOIN listings l ON l.id = d.listing_id JOIN stores st ON st.id = l.store_id JOIN skus k ON k.id = l.sku_id
     WHERE d.date = ? AND st.platform = 'amazon' ${storeId ? 'AND l.store_id = ?' : ''} ${skuId ? 'AND l.sku_id = ?' : ''}
     GROUP BY l.sku_id, l.store_id ORDER BY l.sku_id, l.store_id`,
    latest,
    ...(storeId ? [storeId] : []),
    ...(skuId ? [skuId] : []),
  );
  const overrides = new Map(
    db
      .all<{
        sku_id: number;
        lead_time_days: number | null;
        safety_stock_days: number | null;
        target_cover_days: number | null;
        min_order_qty: number | null;
        order_multiple: number | null;
      }>("SELECT * FROM sku_replenish_settings WHERE scope_key = 'fba'")
      .map((o) => [o.sku_id, o]),
  );
  return rows.map((r) => {
    const o = overrides.get(r.sku_id);
    return {
      sku_id: r.sku_id,
      scope: 'fba',
      target_id: r.store_id,
      target_name: r.store_name,
      sales: salesFor(db, r.sku_id, today, r.store_id),
      available: r.available,
      inbound: r.inbound,
      lead_time_days: o?.lead_time_days ?? r.lead_time_days,
      safety_stock_days: o?.safety_stock_days ?? r.safety_stock_days,
      target_cover_days: o?.target_cover_days ?? r.target_cover_days,
      min_order_qty: o?.min_order_qty ?? r.min_order_qty,
      order_multiple: o?.order_multiple ?? r.order_multiple,
      weight_g: r.weight_g,
    };
  });
}

function salesFor(
  db: Db,
  skuId: number,
  today: string,
  storeId?: number,
): SalesPoint[] {
  return db
    .all<SalesPoint>(
      `SELECT d.date AS day, SUM(d.units_ordered) AS units FROM listing_daily_stats d JOIN listings l ON l.id = d.listing_id WHERE l.sku_id = ? AND d.date >= date(?, '-90 day') AND d.date <= ? ${storeId ? 'AND l.store_id = ?' : ''} GROUP BY d.date`,
      skuId,
      today,
      today,
      ...(storeId ? [storeId] : []),
    )
    .map((s) => ({ day: s.day, units: Number(s.units) }));
}

/** 本地仓 / 海外仓：按仓库 × SKU，库存取 stock 表；在途 = in_transit + 未到货采购（本地）*/
function warehouseInputs(
  db: Db,
  today: string,
  scope: 'local' | 'overseas',
  warehouseId?: number,
  skuId?: number,
): SuggestionInput[] {
  const rows = db.all<{
    sku_id: number;
    warehouse_id: number;
    warehouse_name: string;
    available: number;
    in_transit: number;
    lead_time_days: number;
    safety_stock_days: number;
    target_cover_days: number;
    min_order_qty: number;
    order_multiple: number;
    weight_g: number;
  }>(
    `SELECT s.sku_id, s.warehouse_id, w.name AS warehouse_name, s.available, s.in_transit, k.lead_time_days, k.safety_stock_days, k.target_cover_days, k.min_order_qty, k.order_multiple, k.weight_g
     FROM stock s JOIN warehouses w ON w.id = s.warehouse_id JOIN skus k ON k.id = s.sku_id
     WHERE w.type = ? AND (s.available + s.in_transit + s.locked + s.damaged) > 0 ${warehouseId ? 'AND w.id = ?' : ''} ${skuId ? 'AND s.sku_id = ?' : ''}
     ORDER BY s.sku_id, s.warehouse_id`,
    scope,
    ...(warehouseId ? [warehouseId] : []),
    ...(skuId ? [skuId] : []),
  );
  const overrides = new Map(
    db
      .all<{
        sku_id: number;
        lead_time_days: number | null;
        safety_stock_days: number | null;
        target_cover_days: number | null;
        min_order_qty: number | null;
        order_multiple: number | null;
      }>('SELECT * FROM sku_replenish_settings WHERE scope_key = ?', scope)
      .map((o) => [o.sku_id, o]),
  );
  const onOrder = db.has('purchase_order_items')
    ? new Map(
        db
          .all<{
            sku_id: number;
            qty: number;
          }>(
            "SELECT i.sku_id, SUM(i.qty - i.received_qty) AS qty FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.po_id WHERE po.status IN ('approved','partially_received') GROUP BY i.sku_id",
          )
          .map((r) => [r.sku_id, Number(r.qty)]),
      )
    : new Map<number, number>();
  return rows.map((r) => {
    const o = overrides.get(r.sku_id);
    return {
      sku_id: r.sku_id,
      scope,
      target_id: r.warehouse_id,
      target_name: r.warehouse_name,
      sales: salesFor(db, r.sku_id, today),
      available: r.available,
      inbound: r.in_transit,
      on_order: scope === 'local' ? (onOrder.get(r.sku_id) ?? 0) : 0,
      lead_time_days: o?.lead_time_days ?? r.lead_time_days,
      safety_stock_days: o?.safety_stock_days ?? r.safety_stock_days,
      target_cover_days: o?.target_cover_days ?? r.target_cover_days,
      min_order_qty: o?.min_order_qty ?? r.min_order_qty,
      order_multiple: o?.order_multiple ?? r.order_multiple,
      weight_g: r.weight_g,
    };
  });
}

export function buildSuggestions(
  db: Db,
  today: string,
  scope: Scope,
  opts: { storeId?: number; warehouseId?: number; skuId?: number } = {},
): Suggestion[] {
  const inputs =
    scope === 'fba'
      ? fbaInputs(db, today, opts.storeId, opts.skuId)
      : warehouseInputs(db, today, scope, opts.warehouseId, opts.skuId);
  return inputs
    .map((i) => computeSuggestion(i, today))
    .map((s) => ({
      ...s,
      sku: db.get<{ sku: string }>(
        'SELECT sku FROM skus WHERE id = ?',
        s.sku_id,
      )?.sku,
      sku_name: db.get<{ name: string }>(
        'SELECT name FROM skus WHERE id = ?',
        s.sku_id,
      )?.name,
      category: db.get<{ name: string }>(
        'SELECT c.name FROM skus k JOIN products p ON p.id = k.product_id LEFT JOIN categories c ON c.id = p.category_id WHERE k.id = ?',
        s.sku_id,
      )?.name,
    }));
}

routes.get('/suggestions', requirePerm('supply:replenishment:read'), (c) => {
  const db = c.get('db');
  const q = parseQuery(
    c,
    z.object({
      scope: z.enum(['fba', 'local', 'overseas']).default('fba'),
      store_id: z.coerce.number().optional(),
      warehouse_id: z.coerce.number().optional(),
      sku_id: z.coerce.number().optional(),
      risk: z.string().optional(),
      only_shortage: z.string().optional(),
      keyword: z.string().optional(),
      channel: z.string().optional(),
    }),
  );
  const today = new Date().toISOString().slice(0, 10);
  let rows = buildSuggestions(db, today, q.scope, {
    storeId: q.store_id,
    warehouseId: q.warehouse_id,
    skuId: q.sku_id,
  });
  if (q.risk && q.risk !== 'all')
    rows = rows.filter((r) => r.stockout_risk === q.risk);
  if (q.only_shortage !== '0')
    rows = rows.filter((r) => r.channels.some((ch) => ch.suggest_qty > 0));
  if (q.keyword) {
    const kw = String(q.keyword).toLowerCase();
    rows = rows.filter((r) =>
      `${r.sku} ${r.sku_name}`.toLowerCase().includes(kw),
    );
  }
  const riskOrder: Record<string, number> = {
    high: 0,
    medium: 1,
    low: 2,
    none: 3,
  };
  const sortKey = q.channel ?? 'air';
  rows.sort(
    (a, b) =>
      riskOrder[a.stockout_risk] - riskOrder[b.stockout_risk] ||
      (b.channels.find((x) => x.channel === sortKey)?.suggest_qty ?? 0) *
        b.weight_g -
        (a.channels.find((x) => x.channel === sortKey)?.suggest_qty ?? 0) *
          a.weight_g,
  );
  const summary = {
    total: rows.length,
    shortage: rows.filter((r) => r.base_qty > 0).length,
    high_risk: rows.filter((r) => r.stockout_risk === 'high').length,
    medium_risk: rows.filter((r) => r.stockout_risk === 'medium').length,
    qty_by_channel: Object.fromEntries(
      CHANNELS.map((ch) => [
        ch.code,
        rows.reduce(
          (a, r) =>
            a +
            (r.channels.find((x) => x.channel === ch.code)?.suggest_qty ?? 0),
          0,
        ),
      ]),
    ),
    freight_by_channel: Object.fromEntries(
      CHANNELS.map((ch) => [
        ch.code,
        round2(
          rows.reduce(
            (a, r) =>
              a +
              (r.channels.find((x) => x.channel === ch.code)?.est_freight_cny ??
                0),
            0,
          ),
        ),
      ]),
    ),
    stockout: rows.filter((r) => r.available <= 0 && r.velocity.weighted > 0)
      .length,
  };
  if (c.req.query('export')) {
    const flat = rows.flatMap((r) =>
      r.channels.map((ch) => ({
        scope: r.scope,
        target: r.target_name,
        sku: r.sku,
        sku_name: r.sku_name,
        category: r.category,
        velocity_7: r.velocity.d7,
        velocity_30: r.velocity.d30,
        velocity_weighted: r.velocity.weighted,
        available: r.available,
        inbound: r.inbound,
        on_order: r.on_order,
        days_of_cover: r.days_of_cover,
        risk: r.stockout_risk,
        channel: ch.channel_name,
        lead_total_days: ch.lead_total_days,
        suggest_qty: ch.suggest_qty,
        est_freight_cny: ch.est_freight_cny,
        recommended: r.recommended_channel === ch.channel ? '推荐' : '',
      })),
    );
    return exportData(c, {
      filename: `replenishment-${q.scope}`,
      columns: [
        'scope',
        'target',
        'sku',
        'sku_name',
        'category',
        'velocity_7',
        'velocity_30',
        'velocity_weighted',
        'available',
        'inbound',
        'on_order',
        'days_of_cover',
        'risk',
        'channel',
        'lead_total_days',
        'suggest_qty',
        'est_freight_cny',
        'recommended',
      ],
      labels: [
        '范围',
        '店铺/仓库',
        'SKU',
        '名称',
        '分类',
        '近7天日均',
        '近30天日均',
        '加权日均',
        '可用',
        '在途',
        '未到货采购',
        '可售天数',
        '风险',
        '渠道',
        '总时效(天)',
        '建议补货',
        '预估运费(CNY)',
        '推荐',
      ],
      rows: flat,
    });
  }
  return ok(c, { scope: q.scope, date: today, items: rows, summary });
});

/** 补货试算：未来 90 天库存走势（按加权日均销量消耗；补货在 采购周期 + 头程时效 后到达） */
routes.post(
  '/simulate',
  requirePerm('supply:replenishment:read'),
  async (c) => {
    const db = c.get('db');
    const body = await parseBody(
      c,
      z.object({
        sku_id: z.number(),
        scope: z.enum(['fba', 'local', 'overseas']).default('fba'),
        target_id: z.number().optional(),
        plan_qty: z.number().min(0),
        channel: z.enum(['express', 'air', 'sea']).default('air'),
        plan_date: z.string().optional(),
        days: z.number().int().min(1).max(180).default(90),
      }),
    );
    const today = body.plan_date ?? new Date().toISOString().slice(0, 10);
    const sug = buildSuggestions(db, today, body.scope, {
      storeId: body.target_id,
      warehouseId: body.target_id,
      skuId: body.sku_id,
    })[0];
    if (!sug) throw notFound('未找到该 SKU 在此范围的库存与销量记录');
    const ch = CHANNELS.find((x) => x.code === body.channel)!;
    const arriveDay = sug.lead_time_days + ch.transit_days;
    const series: Array<{
      day: string;
      stock: number;
      inbound_arrived: boolean;
    }> = [];
    let stock = sug.available;
    let stockoutDays = 0;
    let firstStockout: number | null = null;
    for (let d = 0; d < body.days; d++) {
      if (d === arriveDay) stock += body.plan_qty;
      stock = Math.max(0, stock - sug.velocity.weighted);
      if (stock <= 0) {
        stockoutDays++;
        if (firstStockout === null) firstStockout = d;
      }
      series.push({
        day: new Date(
          new Date(`${today}T00:00:00Z`).getTime() + (d + 1) * 86400000,
        )
          .toISOString()
          .slice(0, 10),
        stock: round2(stock),
        inbound_arrived: d === arriveDay,
      });
    }
    // compare with the suggested quantity
    let alt = sug.available;
    let altStockout = 0;
    const suggestQty = sug.channels.find(
      (x) => x.channel === body.channel,
    )!.suggest_qty;
    for (let d = 0; d < body.days; d++) {
      if (d === arriveDay) alt += suggestQty;
      alt = Math.max(0, alt - sug.velocity.weighted);
      if (alt <= 0) altStockout++;
    }
    return ok(c, {
      suggestion: sug,
      plan: { qty: body.plan_qty, channel: ch.code, arrive_day: arriveDay },
      series,
      stockout_days: stockoutDays,
      first_stockout_day: firstStockout,
      suggested_qty_stockout_days: altStockout,
      suggestion_qty: suggestQty,
      safety_days: sug.safety_stock_days,
      cover_days: sug.target_cover_days,
    });
  },
);

// ── per-sku replenish settings ───────────────────────────────────────────

routes.put(
  '/settings/:skuId',
  requirePerm('supply:replenishment:write'),
  async (c) => {
    const db = c.get('db');
    const skuId = idParam(c, 'skuId');
    const body = await parseBody(
      c,
      z.object({
        scope_key: z.string().default('fba'),
        lead_time_days: z.number().int().min(0).nullable().optional(),
        safety_stock_days: z.number().int().min(0).nullable().optional(),
        target_cover_days: z.number().int().min(0).nullable().optional(),
        min_order_qty: z.number().int().min(1).nullable().optional(),
        order_multiple: z.number().int().min(1).nullable().optional(),
        replenish_enabled: z.boolean().optional(),
        notes: z.string().optional(),
      }),
    );
    if (!db.findById('skus', skuId)) throw badRequest('SKU 不存在');
    const existing = db.get<{ id: number }>(
      'SELECT id FROM sku_replenish_settings WHERE sku_id = ? AND scope_key = ?',
      skuId,
      body.scope_key,
    );
    if (existing)
      return ok(c, db.update('sku_replenish_settings', existing.id, body));
    return ok(
      c,
      db.insert('sku_replenish_settings', { sku_id: skuId, ...body }),
      201,
    );
  },
);
routes.get('/settings/:skuId', requirePerm('supply:replenishment:read'), (c) =>
  ok(
    c,
    c
      .get('db')
      .all(
        'SELECT * FROM sku_replenish_settings WHERE sku_id = ?',
        idParam(c, 'skuId'),
      ),
  ),
);

// ── plans ────────────────────────────────────────────────────────────────

const planOut = (db: Db, row: Record<string, unknown>) => {
  const items = maybeJson<
    Array<{
      sku_id: number;
      target_id: number;
      target_name: string;
      qty: number;
      channel: string;
      sku?: string;
    }>
  >(row.items, []);
  return {
    ...row,
    items: items.map((it) => ({
      ...it,
      sku:
        it.sku ??
        db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', it.sku_id)
          ?.sku,
      sku_name: db.get<{ name: string }>(
        'SELECT name FROM skus WHERE id = ?',
        it.sku_id,
      )?.name,
    })),
    total_qty: items.reduce((a, it) => a + it.qty, 0),
    skus: new Set(items.map((it) => it.sku_id)).size,
  };
};

routes.get('/plans', requirePerm('supply:replenishment:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(
    c,
    z.object({
      keyword: z.string().optional(),
      status: z.string().optional(),
      scope: z.string().optional(),
    }),
  );
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword)
    (parts.push('(p.plan_no LIKE ? OR p.name LIKE ?)'),
      params.push(`%${q.keyword}%`, `%${q.keyword}%`));
  if (q.status) (parts.push('p.status = ?'), params.push(q.status));
  if (q.scope) (parts.push('p.scope = ?'), params.push(q.scope));
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM replenishment_plans p${where}`,
    ...params,
  )!.n;
  const items = db
    .all(
      `SELECT * FROM replenishment_plans p${where} ORDER BY ${safeSort(db, 'replenishment_plans', 'p', sort)} LIMIT ? OFFSET ?`,
      ...params,
      pageSize,
      (page - 1) * pageSize,
    )
    .map((p) => planOut(db, p));
  return paged(
    c,
    { items, total, page, pageSize },
    {
      summary: {
        open: db.count('replenishment_plans', { status: 'open' }),
        converted: db.count('replenishment_plans', { status: 'converted' }),
      },
    },
  );
});
routes.get('/plans/:id', requirePerm('supply:replenishment:read'), (c) => {
  const db = c.get('db');
  const row = db.findById('replenishment_plans', idParam(c));
  if (!row) throw notFound('补货计划不存在');
  return ok(c, planOut(db, row));
});
routes.post('/plans', requirePerm('supply:replenishment:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(
    c,
    z.object({
      name: z.string().min(1),
      scope: z.enum(['fba', 'local', 'overseas']).default('fba'),
      channel: z.enum(['express', 'air', 'sea']).default('express'),
      items: z
        .array(
          z.object({
            sku_id: z.number(),
            target_id: z.number(),
            qty: z.number().positive(),
          }),
        )
        .min(1),
      notes: z.string().optional(),
    }),
  );
  if (
    new Set(body.items.map((it) => `${it.sku_id}:${it.target_id}`)).size !==
    body.items.length
  )
    throw badRequest('同一目标的 SKU 不能重复');
  for (const it of body.items) {
    if (!db.findById('skus', it.sku_id)) throw badRequest('补货商品不存在');
    if (
      !db.findById(body.scope === 'fba' ? 'stores' : 'warehouses', it.target_id)
    )
      throw badRequest('补货目标不存在');
  }
  const row = db.insert('replenishment_plans', {
    plan_no: nextNo(db, 'replenishment_plan', 'BH'),
    ...body,
    items: body.items.map((it) => ({
      ...it,
      channel: body.channel,
      target_name: it.target_id
        ? String(
            db.get<{ name: string }>(
              'SELECT name FROM stores WHERE id = ?',
              it.target_id,
            )?.name ??
              db.get<{ name: string }>(
                'SELECT name FROM warehouses WHERE id = ?',
                it.target_id,
              )?.name ??
              it.target_id,
          )
        : '',
    })),
    status: 'open',
    created_by: c.get('user').id,
    notes: body.notes ?? null,
  });
  return ok(c, planOut(db, row), 201);
});
routes.delete('/plans/:id', requirePerm('supply:replenishment:write'), (c) => {
  const db = c.get('db');
  const row = db.findById<{ id: number; status: string }>(
    'replenishment_plans',
    idParam(c),
  );
  if (!row) throw notFound('补货计划不存在');
  if (row.status !== 'open') throw badRequest('已转换的计划不能删除');
  db.delete('replenishment_plans', row.id);
  return ok(c, null);
});

/** 本地仓补货计划 → 草稿采购单（按供应商拆分） */
routes.post(
  '/plans/:id/to-purchase',
  requirePerm('supply:replenishment:write'),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    if (!db.has('purchase_orders')) throw badRequest('采购模块未加载');
    const plan = db.findById<{ id: number; status: string; scope: string }>(
      'replenishment_plans',
      idParam(c),
    );
    if (!plan) throw notFound('补货计划不存在');
    if (plan.status !== 'open') throw badRequest('该计划已转换');
    if (plan.scope !== 'local')
      throw badRequest('只有本地仓补货计划可以转采购单');
    const items = maybeJson<
      Array<{ sku_id: number; target_id: number; qty: number }>
    >(
      db.findById<{ items: unknown }>('replenishment_plans', plan.id)!.items,
      [],
    );
    const bySupplier = new Map<string, typeof items>();
    for (const it of items) {
      if (!db.findById('warehouses', it.target_id))
        throw badRequest('目标收货仓不存在');
      const supplier =
        db.get<{ supplier_id: number | null }>(
          'SELECT supplier_id FROM skus WHERE id = ?',
          it.sku_id,
        )?.supplier_id ?? null;
      if (!supplier) throw badRequest(`SKU#${it.sku_id} 尚未配置供应商`);
      const key = `${supplier}:${it.target_id}`;
      bySupplier.set(key, [...(bySupplier.get(key) ?? []), it]);
    }
    const created: number[] = [];
    db.tx(() => {
      for (const [key, list] of bySupplier) {
        const supplier = Number(key.split(':')[0]);
        const sid =
          supplier ??
          db.get<{ id: number }>(
            "SELECT id FROM suppliers WHERE status = 'active' ORDER BY id LIMIT 1",
          )?.id;
        if (!sid) continue;
        const po = db.insert<{ id: number }>('purchase_orders', {
          po_no: nextNo(db, 'purchase_order', 'PO'),
          supplier_id: sid,
          warehouse_id: list[0]!.target_id,
          status: 'draft',
          source: 'replenishment',
          buyer_id: user.id,
          created_by: user.id,
          remarks: `由补货计划 ${plan.id} 生成`,
        });
        db.insertMany(
          'purchase_order_items',
          list.map((it) => ({
            po_id: po.id,
            sku_id: it.sku_id,
            qty: it.qty,
            price:
              db.get<{ unit_cost: number }>(
                'SELECT unit_cost FROM skus WHERE id = ?',
                it.sku_id,
              )?.unit_cost ?? 0,
          })),
        );
        const agg = db.get<{ qty: number; amount: number }>(
          'SELECT SUM(qty) AS qty, SUM(qty * price) AS amount FROM purchase_order_items WHERE po_id = ?',
          po.id,
        )!;
        db.update('purchase_orders', po.id, {
          total_qty: agg.qty ?? 0,
          total_amount: round2(agg.amount ?? 0),
        });
        created.push(po.id);
      }
      db.update('replenishment_plans', plan.id, {
        status: 'converted',
        converted_at: new Date().toISOString(),
        converted_to: 'purchase',
      });
    });
    return ok(c, { created });
  },
);

/** FBA 补货计划 → 草稿 FBA 发货单（按店铺） */
routes.post(
  '/plans/:id/to-shipment',
  requirePerm('supply:replenishment:write'),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    if (!db.has('fba_shipments')) throw badRequest('发货模块未加载');
    const plan = db.findById<{ id: number; status: string; scope: string }>(
      'replenishment_plans',
      idParam(c),
    );
    if (!plan) throw notFound('补货计划不存在');
    if (plan.status !== 'open') throw badRequest('该计划已转换');
    if (plan.scope !== 'fba')
      throw badRequest('只有 FBA 补货计划可以转 FBA 发货单');
    const body = await parseBody(
      c,
      z.object({ warehouse_id: z.number().optional() }).optional(),
    );
    const wh =
      body?.warehouse_id ??
      db.get<{ id: number }>(
        'SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1',
      )?.id;
    if (!wh) throw badRequest('请指定发货仓');
    const items = maybeJson<
      Array<{ sku_id: number; target_id: number; qty: number }>
    >(
      db.findById<{ items: unknown }>('replenishment_plans', plan.id)!.items,
      [],
    );
    const byStore = new Map<number, typeof items>();
    for (const it of items)
      byStore.set(it.target_id, [...(byStore.get(it.target_id) ?? []), it]);
    const created: number[] = [];
    db.tx(() => {
      for (const [storeId, list] of byStore) {
        const weight =
          list.reduce(
            (a, it) =>
              a +
              (db.get<{ weight_g: number }>(
                'SELECT weight_g FROM skus WHERE id = ?',
                it.sku_id,
              )?.weight_g ?? 0) *
                it.qty,
            0,
          ) / 1000;
        const sh = db.insert<{ id: number }>('fba_shipments', {
          shipment_no: nextNo(db, 'shipment', 'FBA'),
          store_id: storeId,
          warehouse_id: wh,
          boxes: Math.max(1, Math.ceil(weight / 20)),
          total_weight_kg: round2(weight),
          status: 'draft',
          created_by: user.id,
          remarks: `由补货计划 ${plan.id} 生成`,
        });
        db.insertMany(
          'fba_shipment_items',
          list.map((it) => ({
            shipment_id: sh.id,
            sku_id: it.sku_id,
            qty_planned: it.qty,
            unit_cost:
              db.get<{ unit_cost: number }>(
                'SELECT unit_cost FROM skus WHERE id = ?',
                it.sku_id,
              )?.unit_cost ?? 0,
            box_no: 1,
          })),
        );
        created.push(sh.id);
      }
      db.update('replenishment_plans', plan.id, {
        status: 'converted',
        converted_at: new Date().toISOString(),
        converted_to: 'shipment',
      });
    });
    return ok(c, { created });
  },
);

/** 海外仓补货计划 → 按目标仓拆分草稿备货单。 */
routes.post(
  '/plans/:id/to-overseas',
  requirePerm('supply:replenishment:write'),
  requirePerm('supply:overseas_stocking:write'),
  async (c) => {
    const db = c.get('db');
    const plan = db.findById<{
      id: number;
      scope: string;
      status: string;
      channel: string;
      items: unknown;
    }>('replenishment_plans', idParam(c));
    if (!plan) throw notFound('补货计划不存在');
    if (plan.status !== 'open' || plan.scope !== 'overseas')
      throw badRequest('只有待执行的海外仓补货计划可以转备货单');
    const body = await parseBody(
      c,
      z.object({ source_warehouse_id: z.number().optional() }).optional(),
    );
    const source =
      body?.source_warehouse_id ??
      db.get<{ id: number }>(
        'SELECT id FROM warehouses WHERE is_default=1 LIMIT 1',
      )?.id;
    if (!source || !db.findById('warehouses', source))
      throw badRequest('请指定有效发货仓');
    const groups = new Map<number, Array<{ sku_id: number; qty: number }>>();
    for (const it of maybeJson<
      Array<{ sku_id: number; target_id: number; qty: number }>
    >(plan.items, [])) {
      const target = db.findById<{ type: string }>('warehouses', it.target_id);
      if (!target || target.type !== 'overseas' || it.target_id === source)
        throw badRequest('补货目标必须是不同于发货仓的海外仓');
      if (!db.findById('skus', it.sku_id)) throw badRequest('补货商品不存在');
      groups.set(it.target_id, [...(groups.get(it.target_id) ?? []), it]);
    }
    if (!groups.size) throw badRequest('补货计划没有有效明细');
    return db.tx(() => {
      const created: number[] = [];
      for (const [warehouse, items] of groups) {
        const rows = items.map((it) => {
          const sku = db.findById<{ unit_cost: number; weight_g: number }>(
            'skus',
            it.sku_id,
          )!;
          return {
            sku_id: it.sku_id,
            qty_planned: it.qty,
            unit_cost: sku.unit_cost,
            weight: (sku.weight_g * it.qty) / 1000,
          };
        });
        const weight = rows.reduce((sum, it) => sum + it.weight, 0);
        const order = db.insert<{ id: number }>('overseas_stocking_orders', {
          order_no: nextNo(db, 'overseas_stocking', 'HW'),
          warehouse_id: warehouse,
          source_warehouse_id: source,
          channel_kind: plan.channel,
          boxes: Math.max(1, Math.ceil(weight / 20)),
          actual_weight_kg: round2(weight),
          chargeable_weight_kg: round2(weight),
          status: 'draft',
          created_by: c.get('user').id,
          remarks: `由补货计划 ${plan.id} 生成`,
        });
        db.insertMany(
          'overseas_stocking_items',
          rows.map(({ weight, ...it }) => ({ ...it, order_id: order.id })),
        );
        created.push(order.id);
      }
      db.update('replenishment_plans', plan.id, {
        status: 'converted',
        converted_at: new Date().toISOString(),
        converted_to: 'overseas',
      });
      return ok(c, { created });
    });
  },
);

export default routes;
export const label = '补货';
export const description = '补货建议、试算与补货计划';
