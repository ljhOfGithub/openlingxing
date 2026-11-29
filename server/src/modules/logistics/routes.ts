import { safeSort } from '../../lib/resource.ts';
/**
 * 物流管理：物流商 / 渠道运价 / 运费模板 / 运费试算与比价 / 头程物流单（费用分摊）/ 轨迹 / 对账表.
 * Mounted at /api/logistics.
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

export const CHANNEL_KINDS: Record<string, string> = {
  parcel: '邮政小包',
  express: '商业快递',
  air: '空运专线',
  sea: '海运',
  truck: '陆运',
  postal: '邮政',
};
export const CARRIER_TYPES: Record<string, string> = {
  parcel: '自发货小包',
  first_leg: '头程物流',
  overseas: '海外仓',
  custom: '清关行',
};
export const FL_STATUS: Record<string, string> = {
  quoted: '已报价',
  booked: '已订舱',
  picked_up: '已提货',
  in_transit: '运输中',
  delivered: '已签收',
  closed: '已结算',
  cancelled: '已取消',
};
const FL_FLOW: Record<string, string[]> = {
  quoted: ['booked', 'cancelled'],
  booked: ['picked_up', 'cancelled'],
  picked_up: ['in_transit'],
  in_transit: ['delivered'],
  delivered: ['closed'],
  closed: [],
  cancelled: [],
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const freightRule = z.object({
  max_weight_kg: z.number().positive().optional(),
  country: z.string().optional(),
  countries: z.array(z.string()).optional(),
  surcharge: z.number().min(0).optional(),
  discount: z.number().min(0).max(1).optional(),
});
type FreightRule = z.infer<typeof freightRule>;
interface FreightTemplate {
  id: number;
  name: string;
  channel_id: number | null;
  enabled: boolean;
  rules: string | FreightRule[];
}

// ── pricing engine ───────────────────────────────────────────────────────

export interface QuoteInput {
  weight_g: number;
  length_cm?: number;
  width_cm?: number;
  height_cm?: number;
  declared_value?: number; // CNY
  country?: string;
  mode?: 'parcel' | 'first_leg';
}

export interface ChannelRow {
  id: number;
  carrier_id: number;
  name: string;
  code: string | null;
  kind: string;
  mode: string;
  regions: string[] | string;
  transit_min: number;
  transit_max: number;
  first_weight_kg: number;
  first_weight_fee: number;
  continued_weight_fee: number;
  registration_fee: number;
  fuel_surcharge_rate: number;
  volumetric_divisor: number;
  value_rate: number;
  max_weight_kg: number;
  aging_score: number;
  carrier_name?: string;
  carrier_code?: string;
}

export function volumetricWeightKg(input: QuoteInput, divisor: number): number {
  if (!input.length_cm || !input.width_cm || !input.height_cm || divisor <= 0)
    return 0;
  return (input.length_cm * input.width_cm * input.height_cm) / divisor;
}

/** 单个渠道报价：计费重 = max(实重, 体积重)，费用 = 首重 + 续重 + 挂号 + 燃油 + 保价 */
export function quoteChannel(
  ch: ChannelRow,
  input: QuoteInput,
): {
  chargeable_kg: number;
  volumetric_kg: number;
  base_fee: number;
  continued_fee: number;
  registration_fee: number;
  fuel_fee: number;
  insurance_fee: number;
  total: number;
  transit_days: number;
  available: boolean;
  reason?: string;
} {
  const actual = input.weight_g / 1000;
  const volumetric = volumetricWeightKg(input, ch.volumetric_divisor);
  const chargeable = Math.max(actual, volumetric);
  const regions = Array.isArray(ch.regions)
    ? ch.regions
    : maybeJson<string[]>(ch.regions, []);
  if (
    input.country &&
    regions.length &&
    !regions.includes(input.country) &&
    !regions.includes('ALL')
  )
    return {
      chargeable_kg: chargeable,
      volumetric_kg: volumetric,
      base_fee: 0,
      continued_fee: 0,
      registration_fee: 0,
      fuel_fee: 0,
      insurance_fee: 0,
      total: 0,
      transit_days: ch.transit_max,
      available: false,
      reason: `不支持 ${input.country}`,
    };
  if (chargeable > ch.max_weight_kg)
    return {
      chargeable_kg: chargeable,
      volumetric_kg: volumetric,
      base_fee: 0,
      continued_fee: 0,
      registration_fee: 0,
      fuel_fee: 0,
      insurance_fee: 0,
      total: 0,
      transit_days: ch.transit_max,
      available: false,
      reason: `超过渠道限重 ${ch.max_weight_kg}kg`,
    };
  const chargeableRounded = Math.ceil(chargeable * 10) / 10;
  const base = ch.first_weight_fee;
  const continued =
    Math.max(0, chargeableRounded - ch.first_weight_kg) *
    ch.continued_weight_fee;
  const fuel = (base + continued) * ch.fuel_surcharge_rate;
  const insurance = (input.declared_value ?? 0) * ch.value_rate;
  const total = round2(
    base + continued + ch.registration_fee + fuel + insurance,
  );
  return {
    chargeable_kg: round2(chargeableRounded),
    volumetric_kg: round2(volumetric),
    base_fee: round2(base),
    continued_fee: round2(continued),
    registration_fee: round2(ch.registration_fee),
    fuel_fee: round2(fuel),
    insurance_fee: round2(insurance),
    total,
    transit_days: Math.round((ch.transit_min + ch.transit_max) / 2),
    available: true,
  };
}

/** 对所有可用渠道报价并排序（by: price | days | score） */
export function quoteAll(
  db: Db,
  input: QuoteInput,
  opts: {
    by?: 'price' | 'days' | 'score';
    kind?: string;
    mode?: string;
    templateId?: number;
  } = {},
): Array<
  ReturnType<typeof quoteChannel> & {
    channel: ChannelRow;
    original_total?: number;
    template_name?: string;
    template_id?: number;
  }
> {
  const template = opts.templateId
    ? db.findById<FreightTemplate>('freight_templates', opts.templateId)
    : null;
  if (opts.templateId && (!template || !template.enabled))
    throw badRequest('运费模板不存在或已停用');
  const channels = db.all<ChannelRow>(
    `SELECT c.*, k.name AS carrier_name, k.code AS carrier_code FROM shipping_channels c JOIN carriers k ON k.id = c.carrier_id WHERE c.status = 'active' AND k.status = 'active' ${opts.kind ? 'AND c.kind = ?' : ''} ${opts.mode ? 'AND c.mode = ?' : ''} ORDER BY c.id`,
    ...(opts.kind ? [opts.kind] : []),
    ...(opts.mode ? [opts.mode] : []),
  );
  const rows = channels
    .filter((ch) => !template?.channel_id || ch.id === template.channel_id)
    .map((ch) => {
      const quote = quoteChannel(ch, input);
      const channel = { ...ch, regions: maybeJson<string[]>(ch.regions, []) };
      if (!template || !quote.available) return { channel, ...quote };
      const rules = maybeJson<FreightRule[]>(template.rules, []);
      const rule = rules.find(
        (r) =>
          (!r.country || r.country === input.country) &&
          (!r.countries?.length ||
            r.countries.includes(input.country ?? '') ||
            r.countries.includes('ALL')) &&
          (r.max_weight_kg === undefined ||
            quote.chargeable_kg <= r.max_weight_kg),
      );
      const context = {
        template_id: template.id,
        template_name: template.name,
        original_total: quote.total,
      };
      if (rules.length && !rule)
        return {
          channel,
          ...quote,
          ...context,
          available: false,
          reason: '模板无匹配的国家或重量规则',
        };
      return {
        channel,
        ...quote,
        ...context,
        total: round2(
          quote.total * (1 - (rule?.discount ?? 0)) + (rule?.surcharge ?? 0),
        ),
      };
    });
  const sorted = rows.sort((a, b) =>
    opts.by === 'days'
      ? a.transit_days - b.transit_days || a.total - b.total
      : opts.by === 'score'
        ? b.channel.aging_score - a.channel.aging_score || a.total - b.total
        : a.total - b.total,
  );
  return [
    ...sorted.filter((r) => r.available),
    ...sorted.filter((r) => !r.available),
  ];
}

// ── carriers ─────────────────────────────────────────────────────────────

routes.get('/carriers', requirePerm('logistics:carrier:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['id'] });
  const q = parseQuery(
    c,
    z.object({
      keyword: z.string().optional(),
      type: z.string().optional(),
      status: z.string().optional(),
    }),
  );
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword)
    (parts.push('(k.name LIKE ? OR k.code LIKE ?)'),
      params.push(`%${q.keyword}%`, `%${q.keyword}%`));
  if (q.type) (parts.push('k.type = ?'), params.push(q.type));
  if (q.status) (parts.push('k.status = ?'), params.push(q.status));
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM carriers k${where}`,
    ...params,
  )!.n;
  const items = db.all(
    `SELECT k.*, (SELECT COUNT(*) FROM shipping_channels c WHERE c.carrier_id = k.id) AS channel_count, (SELECT COUNT(*) FROM first_leg_orders f WHERE f.carrier_id = k.id) AS order_count, (SELECT COALESCE(SUM(actual_cost), 0) FROM first_leg_orders f WHERE f.carrier_id = k.id AND f.status <> 'cancelled') AS total_cost FROM carriers k${where} ORDER BY ${safeSort(db, 'carriers', 'k', sort)} LIMIT ? OFFSET ?`,
    ...params,
    pageSize,
    (page - 1) * pageSize,
  );
  return paged(c, { items, total, page, pageSize });
});
routes.get('/carriers/options', (c) =>
  ok(
    c,
    c
      .get('db')
      .all(
        "SELECT id, code, name, type FROM carriers WHERE status = 'active' ORDER BY id",
      ),
  ),
);
routes.get(
  '/carriers/:id/performance',
  requirePerm('logistics:carrier:read'),
  (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const carrier = db.findById('carriers', id);
    if (!carrier) throw notFound('物流商不存在');
    const byStatus = db.all<{ status: string; n: number }>(
      'SELECT status, COUNT(*) AS n FROM first_leg_orders WHERE carrier_id = ? GROUP BY status',
      id,
    );
    const delivered = db.all<{
      picked_up_at: string | null;
      delivered_at: string | null;
      channel_id: number;
    }>(
      "SELECT picked_up_at, delivered_at, channel_id FROM first_leg_orders WHERE carrier_id = ? AND status IN ('delivered','closed') AND delivered_at IS NOT NULL AND picked_up_at IS NOT NULL",
      id,
    );
    const channels = db.all<{
      id: number;
      name: string;
      transit_min: number;
      transit_max: number;
    }>(
      'SELECT id, name, transit_min, transit_max FROM shipping_channels WHERE carrier_id = ?',
      id,
    );
    const onTime = delivered.filter((d) => {
      const ch = channels.find((x) => x.id === d.channel_id);
      const days =
        (new Date(d.delivered_at!).getTime() -
          new Date(d.picked_up_at!).getTime()) /
        86400000;
      return ch ? days <= ch.transit_max : true;
    }).length;
    const est = db.get<{ e: number; a: number }>(
      "SELECT COALESCE(SUM(estimated_cost),0) AS e, COALESCE(SUM(actual_cost),0) AS a FROM first_leg_orders WHERE carrier_id = ? AND status <> 'cancelled'",
      id,
    )!;
    return ok(c, {
      carrier,
      by_status: Object.fromEntries(byStatus.map((r) => [r.status, r.n])),
      delivered: delivered.length,
      on_time_rate: delivered.length
        ? Math.round((onTime / delivered.length) * 1000) / 10
        : null,
      avg_days: delivered.length
        ? Math.round(
            (delivered.reduce(
              (a, d) =>
                a +
                (new Date(d.delivered_at!).getTime() -
                  new Date(d.picked_up_at!).getTime()) /
                  86400000,
              0,
            ) /
              delivered.length) *
              10,
          ) / 10
        : null,
      estimated_total: est.e,
      actual_total: est.a,
      cost_variance: est.e
        ? Math.round(((est.a - est.e) / est.e) * 1000) / 10
        : 0,
      channels,
    });
  },
);
const carrierBody = z.object({
  code: z.string().min(1).max(20),
  name: z.string().min(1),
  type: z.enum(['parcel', 'first_leg', 'overseas', 'custom']).default('parcel'),
  website: z.string().optional(),
  contact: z.string().optional(),
  phone: z.string().optional(),
  api_enabled: z.boolean().optional(),
  on_time_rate: z.number().min(0).max(100).optional(),
  status: z.string().optional(),
  notes: z.string().optional(),
});
routes.post('/carriers', requirePerm('logistics:carrier:write'), async (c) =>
  ok(
    c,
    c.get('db').insert('carriers', {
      ...(await parseBody(c, carrierBody)),
      status: 'active',
    }),
    201,
  ),
);
routes.put('/carriers/:id', requirePerm('logistics:carrier:write'), async (c) =>
  ok(
    c,
    c
      .get('db')
      .update(
        'carriers',
        idParam(c),
        await parseBody(c, carrierBody.partial()),
      ),
  ),
);
routes.delete('/carriers/:id', requirePerm('logistics:carrier:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (db.count('shipping_channels', { carrier_id: id }))
    throw badRequest('该物流商下仍有渠道，不能删除');
  db.delete('carriers', id);
  return ok(c, null);
});

// ── channels ─────────────────────────────────────────────────────────────

routes.get('/channels', requirePerm('logistics:channel:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['carrier_id', 'id'] });
  const q = parseQuery(
    c,
    z.object({
      keyword: z.string().optional(),
      carrier_id: z.coerce.number().optional(),
      kind: z.string().optional(),
      mode: z.string().optional(),
      status: z.string().optional(),
    }),
  );
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword)
    (parts.push('(c.name LIKE ? OR c.code LIKE ? OR k.name LIKE ?)'),
      params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`));
  if (q.carrier_id) (parts.push('c.carrier_id = ?'), params.push(q.carrier_id));
  if (q.kind) (parts.push('c.kind = ?'), params.push(q.kind));
  if (q.mode) (parts.push('c.mode = ?'), params.push(q.mode));
  if (q.status) (parts.push('c.status = ?'), params.push(q.status));
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM shipping_channels c JOIN carriers k ON k.id = c.carrier_id${where}`,
    ...params,
  )!.n;
  const items = db
    .all(
      `SELECT c.*, k.name AS carrier_name, k.code AS carrier_code FROM shipping_channels c JOIN carriers k ON k.id = c.carrier_id${where} ORDER BY ${safeSort(db, 'shipping_channels', 'c', sort)}, c.id LIMIT ? OFFSET ?`,
      ...params,
      pageSize,
      (page - 1) * pageSize,
    )
    .map((ch) => ({ ...ch, regions: maybeJson<string[]>(ch.regions, []) }));
  return paged(c, { items, total, page, pageSize });
});
routes.get('/channels/options', (c) => {
  const db = c.get('db');
  const rows = db.all(
    "SELECT c.id, c.name, c.kind, c.mode, c.transit_min, c.transit_max, c.carrier_id, k.name AS carrier_name FROM shipping_channels c JOIN carriers k ON k.id = c.carrier_id WHERE c.status = 'active' ORDER BY c.mode, c.kind, c.id",
  );
  return ok(
    c,
    rows.map((ch) => ({
      ...ch,
      label: `${ch.carrier_name} · ${ch.name}（${CHANNEL_KINDS[ch.kind] ?? ch.kind}，${ch.transit_min}-${ch.transit_max} 天）`,
    })),
  );
});
const channelBody = z.object({
  carrier_id: z.number(),
  name: z.string().min(1),
  code: z.string().optional(),
  kind: z
    .enum(['parcel', 'express', 'air', 'sea', 'truck', 'postal'])
    .default('parcel'),
  mode: z.enum(['parcel', 'first_leg']).default('parcel'),
  regions: z.array(z.string()).default([]),
  transit_min: z.number().int().min(0).default(7),
  transit_max: z.number().int().min(0).default(14),
  first_weight_kg: z.number().min(0).default(0.1),
  first_weight_fee: z.number().min(0).default(0),
  continued_weight_fee: z.number().min(0).default(0),
  registration_fee: z.number().min(0).default(0),
  fuel_surcharge_rate: z.number().min(0).max(1).default(0),
  volumetric_divisor: z.number().min(1).default(8000),
  value_rate: z.number().min(0).max(1).default(0),
  max_weight_kg: z.number().min(0.1).default(30),
  aging_score: z.number().int().min(0).max(100).default(90),
  status: z.string().optional(),
  effective_from: z.string().optional(),
  notes: z.string().optional(),
});
routes.post('/channels', requirePerm('logistics:channel:write'), async (c) => {
  const body = await parseBody(c, channelBody);
  if (!c.get('db').findById('carriers', body.carrier_id))
    throw badRequest('物流商不存在');
  return ok(
    c,
    c.get('db').insert('shipping_channels', {
      ...body,
      status: body.status ?? 'active',
    }),
    201,
  );
});
routes.put('/channels/:id', requirePerm('logistics:channel:write'), async (c) =>
  ok(
    c,
    c
      .get('db')
      .update(
        'shipping_channels',
        idParam(c),
        await parseBody(c, channelBody.partial()),
      ),
  ),
);
routes.delete('/channels/:id', requirePerm('logistics:channel:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (db.count('first_leg_orders', { channel_id: id }))
    throw badRequest('该渠道已有头程单，不能删除');
  db.delete('shipping_channels', id);
  return ok(c, null);
});

// ── freight templates ────────────────────────────────────────────────────

routes.get(
  '/freight-templates',
  requirePerm('logistics:freight_template:read'),
  (c) => {
    const db = c.get('db');
    const items = db
      .all(
        'SELECT f.*, c.name AS channel_name, k.name AS carrier_name FROM freight_templates f LEFT JOIN shipping_channels c ON c.id = f.channel_id LEFT JOIN carriers k ON k.id = c.carrier_id ORDER BY f.id',
      )
      .map((t) => ({ ...t, rules: maybeJson(t.rules, []) }));
    return ok(c, items);
  },
);
routes.post(
  '/freight-templates',
  requirePerm('logistics:freight_template:write'),
  async (c) => {
    const db = c.get('db');
    const body = await parseBody(
      c,
      z.object({
        name: z.string().min(1),
        channel_id: z.number().nullable().optional(),
        description: z.string().optional(),
        rules: z.array(freightRule).default([]),
        is_default: z.boolean().optional(),
        enabled: z.boolean().optional(),
      }),
    );
    if (body.channel_id && !db.findById('shipping_channels', body.channel_id))
      throw badRequest('物流渠道不存在');
    return db.tx(() => {
      if (body.is_default)
        db.run('UPDATE freight_templates SET is_default = 0');
      return ok(
        c,
        db.insert('freight_templates', {
          ...body,
          channel_id: body.channel_id ?? null,
          is_default: body.is_default ?? false,
          enabled: body.enabled ?? true,
        }),
        201,
      );
    });
  },
);
routes.put(
  '/freight-templates/:id',
  requirePerm('logistics:freight_template:write'),
  async (c) => {
    const db = c.get('db'),
      id = idParam(c);
    if (!db.findById('freight_templates', id)) throw notFound('运费模板不存在');
    const body = await parseBody(
      c,
      z.object({
        name: z.string().min(1).optional(),
        channel_id: z.number().int().positive().nullable().optional(),
        description: z.string().optional(),
        rules: z.array(freightRule).optional(),
        is_default: z.boolean().optional(),
        enabled: z.boolean().optional(),
      }),
    );
    if (body.channel_id && !db.findById('shipping_channels', body.channel_id))
      throw badRequest('物流渠道不存在');
    return db.tx(() => {
      if (body.is_default)
        db.run('UPDATE freight_templates SET is_default = 0');
      return ok(c, db.update('freight_templates', id, body));
    });
  },
);
routes.delete(
  '/freight-templates/:id',
  requirePerm('logistics:freight_template:write'),
  (c) => ok(c, c.get('db').delete('freight_templates', idParam(c)), 200),
);

// ── freight trial / comparison ───────────────────────────────────────────

const trialBody = z.object({
  weight_g: z.number().positive(),
  length_cm: z.number().optional(),
  width_cm: z.number().optional(),
  height_cm: z.number().optional(),
  declared_value: z.number().min(0).default(0),
  country: z.string().optional(),
  by: z.enum(['price', 'days', 'score']).default('price'),
  mode: z.enum(['parcel', 'first_leg']).default('parcel'),
  save: z.boolean().default(true),
  template_id: z.number().int().positive().optional(),
});

routes.post(
  '/trial',
  requirePerm('logistics:freight_trial:read'),
  async (c) => {
    const db = c.get('db');
    const body = await parseBody(c, trialBody);
    const results = quoteAll(db, body, {
      by: body.by,
      mode: body.mode,
      templateId: body.template_id,
    });
    const best = results.find((r) => r.available);
    if (body.save)
      db.insert('freight_trials', {
        country: body.country ?? null,
        weight_g: body.weight_g,
        length_cm: body.length_cm ?? null,
        width_cm: body.width_cm ?? null,
        height_cm: body.height_cm ?? null,
        declared_value: body.declared_value,
        best_channel_id: best?.channel.id ?? null,
        results: results.map((r) => ({
          channel_id: r.channel.id,
          channel: r.channel.name,
          carrier: r.channel.carrier_name,
          ...Object.fromEntries(
            Object.entries(r).filter(([k]) => k !== 'channel'),
          ),
        })),
        created_by: c.get('user').id,
      });
    return ok(c, { input: body, results });
  },
);
routes.get('/trials', requirePerm('logistics:freight_trial:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize } = listQuery(c, { sort: ['-id'] });
  const result = db.paginate('freight_trials', page, pageSize, {
    orderBy: ['-id'],
  });
  const items = result.items.map((t) => ({
    ...t,
    best_channel:
      db.get<{ name: string }>(
        'SELECT name FROM shipping_channels WHERE id = ?',
        t.best_channel_id,
      )?.name ?? null,
    best_price:
      maybeJson<Array<{ total: number; available: boolean }>>(
        t.results,
        [],
      ).find((r) => r.available)?.total ?? null,
  }));
  return paged(c, { ...result, items });
});

// ── first-leg orders ─────────────────────────────────────────────────────

const FL_SELECT = `SELECT f.*, k.name AS carrier_name, k.code AS carrier_code, c.name AS channel_name, c.kind AS channel_kind, c.transit_min, c.transit_max FROM first_leg_orders f LEFT JOIN carriers k ON k.id = f.carrier_id LEFT JOIN shipping_channels c ON c.id = f.channel_id`;

const flOut = (db: Db, row: Record<string, unknown>) => ({
  ...row,
  box_details: maybeJson(row.box_details, []),
  allocations: db.all(
    'SELECT a.*, s.sku, s.name AS sku_name FROM first_leg_allocations a JOIN skus s ON s.id = a.sku_id WHERE a.order_id = ?',
    row.id,
  ),
  tracking_events: db.all(
    'SELECT * FROM tracking_events WHERE tracking_no = ? ORDER BY occurred_at',
    row.tracking_no ?? '',
  ),
});

routes.get(
  '/first-leg-orders',
  requirePerm('logistics:first_leg:read'),
  (c) => {
    const db = c.get('db');
    const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
    const q = parseQuery(
      c,
      z.object({
        keyword: z.string().optional(),
        status: z.string().optional(),
        carrier_id: z.coerce.number().optional(),
        shipment_type: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
      }),
    );
    const parts: string[] = [];
    const params: unknown[] = [];
    if (q.keyword)
      (parts.push(
        '(f.order_no LIKE ? OR f.tracking_no LIKE ? OR f.destination LIKE ?)',
      ),
        params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`));
    if (q.status) (parts.push('f.status = ?'), params.push(q.status));
    if (q.carrier_id)
      (parts.push('f.carrier_id = ?'), params.push(q.carrier_id));
    if (q.shipment_type)
      (parts.push('f.shipment_type = ?'), params.push(q.shipment_type));
    if (q.from)
      (parts.push('f.created_at >= ?'), params.push(`${q.from}T00:00:00`));
    if (q.to)
      (parts.push('f.created_at <= ?'), params.push(`${q.to}T23:59:59`));
    const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
    const allowed = new Set([
      'id',
      'status',
      'chargeable_weight_kg',
      'estimated_cost',
      'actual_cost',
      'created_at',
      'delivered_at',
    ]);
    const order = sort
      .filter((s) => allowed.has(s.replace(/^-/, '')))
      .map(
        (s) => `f.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`,
      );
    if (c.req.query('export')) {
      const rows = db
        .all(`${FL_SELECT}${where} ORDER BY f.id DESC`, ...params)
        .map((f) => ({
          order_no: f.order_no,
          status: f.status,
          carrier_name: f.carrier_name,
          channel_name: f.channel_name,
          shipment_type: f.shipment_type,
          origin: f.origin,
          destination: f.destination,
          boxes: f.boxes,
          actual_weight_kg: f.actual_weight_kg,
          volumetric_weight_kg: f.volumetric_weight_kg,
          chargeable_weight_kg: f.chargeable_weight_kg,
          estimated_cost: f.estimated_cost,
          actual_cost: f.actual_cost,
          tracking_no: f.tracking_no,
          created_at: f.created_at,
          delivered_at: f.delivered_at,
          remarks: f.remarks,
        }));
      return exportData(c, {
        filename: 'first-leg-orders',
        columns: Object.keys(rows[0] ?? { order_no: '' }),
        labels: [
          '单号',
          '状态',
          '物流商',
          '渠道',
          '类型',
          '起运地',
          '目的地',
          '箱数',
          '实重(kg)',
          '体积重(kg)',
          '计费重(kg)',
          '预估费用',
          '实际费用',
          '跟踪号',
          '创建时间',
          '签收时间',
          '备注',
        ],
        rows,
      });
    }
    const total = db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM first_leg_orders f LEFT JOIN carriers k ON k.id = f.carrier_id LEFT JOIN shipping_channels c ON c.id = f.channel_id${where}`,
      ...params,
    )!.n;
    const items = db.all(
      `${FL_SELECT}${where} ORDER BY ${order.length ? order.join(', ') : 'f.id DESC'} LIMIT ? OFFSET ?`,
      ...params,
      pageSize,
      (page - 1) * pageSize,
    );
    const counts = db.all<{ status: string; n: number }>(
      'SELECT status, COUNT(*) AS n FROM first_leg_orders GROUP BY status',
    );
    const costs = db.get<{ e: number; a: number }>(
      "SELECT COALESCE(SUM(estimated_cost),0) AS e, COALESCE(SUM(actual_cost),0) AS a FROM first_leg_orders WHERE status <> 'cancelled'",
    )!;
    return paged(
      c,
      { items, total, page, pageSize },
      {
        summary: {
          by_status: Object.fromEntries(counts.map((r) => [r.status, r.n])),
          estimated: costs.e,
          actual: costs.a,
        },
      },
    );
  },
);

routes.get(
  '/first-leg-orders/:id',
  requirePerm('logistics:first_leg:read'),
  (c) => {
    const db = c.get('db');
    const row = db.get<Record<string, unknown>>(
      `${FL_SELECT} WHERE f.id = ?`,
      idParam(c),
    );
    if (!row) throw notFound('头程单不存在');
    const shipmentItems = row.shipment_id
      ? db.has('fba_shipment_items')
        ? db.all(
            'SELECT i.*, s.sku, s.name AS sku_name, s.weight_g, s.length_cm, s.width_cm, s.height_cm, s.unit_cost FROM fba_shipment_items i JOIN skus s ON s.id = i.sku_id WHERE i.shipment_id = ?',
            row.shipment_id,
          )
        : db.has('overseas_stocking_items')
          ? db.all(
              'SELECT i.*, s.sku, s.name AS sku_name, s.weight_g, s.length_cm, s.width_cm, s.height_cm, s.unit_cost FROM overseas_stocking_items i JOIN skus s ON s.id = i.sku_id WHERE i.order_id = ?',
              row.shipment_id,
            )
          : []
      : [];
    return ok(c, { ...flOut(db, row), shipment_items: shipmentItems });
  },
);

/** 报价：根据关联发货单的 SKU 重量体积（或手填）对所有头程渠道报价 */
routes.post(
  '/first-leg-orders/quote',
  requirePerm('logistics:first_leg:read'),
  async (c) => {
    const db = c.get('db');
    const body = await parseBody(
      c,
      z.object({
        shipment_id: z.number().optional(),
        shipment_type: z.enum(['fba', 'overseas']).default('fba'),
        country: z.string().optional(),
        declared_value: z.number().optional(),
        weight_g: z.number().optional(),
        length_cm: z.number().optional(),
        width_cm: z.number().optional(),
        height_cm: z.number().optional(),
      }),
    );
    let weight = body.weight_g ?? 0;
    let volume = 0;
    let value = body.declared_value ?? 0;
    if (body.shipment_id) {
      const table =
        body.shipment_type === 'fba'
          ? 'fba_shipment_items'
          : 'overseas_stocking_items';
      const key = body.shipment_type === 'fba' ? 'shipment_id' : 'order_id';
      const header = db.findById<{ shipped_at: string | null }>(
        body.shipment_type === 'fba'
          ? 'fba_shipments'
          : 'overseas_stocking_orders',
        body.shipment_id,
      );
      if (!header) throw notFound('关联发货单不存在');
      if (db.has(table)) {
        const items = db.all<{
          qty: number;
          weight_g: number;
          length_cm: number;
          width_cm: number;
          height_cm: number;
          unit_cost: number;
        }>(
          `SELECT i.${header.shipped_at ? 'qty_shipped' : 'qty_planned'} AS qty, s.weight_g, s.length_cm, s.width_cm, s.height_cm, i.unit_cost FROM ${table} i JOIN skus s ON s.id = i.sku_id WHERE i.${key} = ?`,
          body.shipment_id,
        );
        weight = items.reduce((a, it) => a + it.qty * it.weight_g, 0);
        volume =
          items.reduce(
            (a, it) => a + it.qty * it.length_cm * it.width_cm * it.height_cm,
            0,
          ) / 6000;
        value = items.reduce((a, it) => a + it.qty * it.unit_cost, 0);
      }
    }
    if (weight <= 0) throw badRequest('请输入正数重量，或先维护发货商品重量');
    const hasDimensions = !!(body.length_cm && body.width_cm && body.height_cm);
    const results = quoteAll(
      db,
      {
        weight_g: weight,
        declared_value: value,
        country: body.country,
        mode: 'first_leg',
        length_cm: hasDimensions ? body.length_cm : volume * 6000,
        width_cm: hasDimensions ? body.width_cm : 1,
        height_cm: hasDimensions ? body.height_cm : 1,
      },
      { mode: 'first_leg', by: 'price' },
    );
    return ok(c, {
      weight_g: weight,
      volumetric_hint_kg: volume,
      declared_value: value,
      results,
    });
  },
);

const flBody = z.object({
  shipment_id: z.number().nullable().optional(),
  shipment_type: z.enum(['fba', 'overseas']).default('fba'),
  carrier_id: z.number().nullable().optional(),
  channel_id: z.number().nullable().optional(),
  origin: z.string().optional(),
  destination: z.string().optional(),
  boxes: z.number().int().min(1).default(1),
  box_details: z
    .array(
      z.object({
        length_cm: z.number(),
        width_cm: z.number(),
        height_cm: z.number(),
        weight_kg: z.number(),
      }),
    )
    .default([]),
  declared_value: z.number().default(0),
  customs_value_cny: z.number().default(0),
  currency: z.string().default('CNY'),
  vat_no: z.string().optional(),
  incoterm: z.string().default('DDP'),
  estimated_cost: z.number().optional(),
  remarks: z.string().optional(),
});

function computeWeights(
  db: Db,
  boxes: Array<{
    length_cm: number;
    width_cm: number;
    height_cm: number;
    weight_kg: number;
  }>,
  divisor: number,
): { actual: number; volumetric: number; chargeable: number } {
  const actual = boxes.reduce((a, b) => a + b.weight_kg, 0);
  const volumetric = boxes.reduce(
    (a, b) => a + (b.length_cm * b.width_cm * b.height_cm) / divisor,
    0,
  );
  return {
    actual: round2(actual),
    volumetric: round2(volumetric),
    chargeable: round2(Math.ceil(Math.max(actual, volumetric) * 10) / 10),
  };
}

routes.post(
  '/first-leg-orders',
  requirePerm('logistics:first_leg:write'),
  async (c) => {
    const db = c.get('db');
    const body = await parseBody(c, flBody);
    const channel = body.channel_id
      ? db.findById<ChannelRow>('shipping_channels', body.channel_id)
      : null;
    if (body.channel_id && !channel) throw badRequest('渠道不存在');
    if (channel?.carrier_id && !body.carrier_id)
      body.carrier_id = channel.carrier_id;
    const w = computeWeights(
      db,
      body.box_details,
      channel?.volumetric_divisor ?? 6000,
    );
    let estimated = body.estimated_cost ?? 0;
    if (!estimated && channel)
      estimated =
        quoteChannel(channel, {
          weight_g: w.actual * 1000,
          declared_value: body.declared_value,
        }).total * Math.max(1, body.boxes);
    const row = db.insert('first_leg_orders', {
      order_no: nextNo(db, 'first_leg', 'TC'),
      ...body,
      shipment_id: body.shipment_id ?? null,
      carrier_id: body.carrier_id ?? null,
      channel_id: body.channel_id ?? null,
      box_details: body.box_details,
      actual_weight_kg: w.actual,
      volumetric_weight_kg: w.volumetric,
      chargeable_weight_kg: w.chargeable,
      estimated_cost: round2(estimated),
      status: 'quoted',
      remarks: body.remarks ?? null,
    });
    return ok(c, flOut(db, row), 201);
  },
);

routes.put(
  '/first-leg-orders/:id',
  requirePerm('logistics:first_leg:write'),
  async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.findById<{ status: string; channel_id: number | null }>(
      'first_leg_orders',
      id,
    );
    if (!row) throw notFound('头程单不存在');
    if (!['quoted', 'cancelled'].includes(row.status))
      throw badRequest('只有已报价的单据可以修改');
    const body = await parseBody(c, flBody.partial());
    const channelId = body.channel_id ?? row.channel_id;
    const channel = channelId
      ? db.findById<ChannelRow>('shipping_channels', channelId)
      : null;
    const boxes = db.has('first_leg_orders')
      ? (body.box_details ??
        maybeJson<
          Array<{
            length_cm: number;
            width_cm: number;
            height_cm: number;
            weight_kg: number;
          }>
        >(
          db.findById<{ box_details: unknown }>('first_leg_orders', id)!
            .box_details,
          [],
        ))
      : [];
    const w = body.box_details
      ? computeWeights(
          db,
          body.box_details,
          channel?.volumetric_divisor ?? 6000,
        )
      : null;
    return ok(
      c,
      flOut(
        db,
        db.update('first_leg_orders', id, {
          ...body,
          shipment_id: body.shipment_id ?? undefined,
          channel_id: channelId,
          ...(w
            ? {
                actual_weight_kg: w.actual,
                volumetric_weight_kg: w.volumetric,
                chargeable_weight_kg: w.chargeable,
              }
            : {}),
        }),
      ),
    );
  },
);

routes.delete(
  '/first-leg-orders/:id',
  requirePerm('logistics:first_leg:write'),
  (c) => {
    const db = c.get('db');
    const row = db.findById<{ id: number; status: string }>(
      'first_leg_orders',
      idParam(c),
    );
    if (!row) throw notFound('头程单不存在');
    if (!['quoted', 'cancelled'].includes(row.status))
      throw badRequest('只有已报价 / 已取消的单据可以删除');
    db.delete('first_leg_orders', row.id);
    return ok(c, null);
  },
);

routes.post(
  '/first-leg-orders/:id/status',
  requirePerm('logistics:first_leg:write'),
  async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.findById<Record<string, unknown>>('first_leg_orders', id);
    if (!row) throw notFound('头程单不存在');
    const body = await parseBody(
      c,
      z.object({
        status: z.string(),
        tracking_no: z.string().optional(),
        actual_cost: z.number().optional(),
        box_count: z.number().optional(),
      }),
    );
    if (!FL_FLOW[String(row.status)]?.includes(body.status))
      throw badRequest(`头程单不能从 ${row.status} 变为 ${body.status}`);
    const patch: Record<string, unknown> = { status: body.status };
    if (body.tracking_no) patch.tracking_no = body.tracking_no;
    if (body.actual_cost !== undefined)
      patch.actual_cost = round2(body.actual_cost);
    if (body.status === 'booked') patch.booked_at = new Date().toISOString();
    if (body.status === 'picked_up')
      patch.picked_up_at = new Date().toISOString();
    if (body.status === 'in_transit' || body.status === 'delivered') {
      const tracking = (body.tracking_no ?? row.tracking_no) as string | null;
      if (tracking && !db.count('tracking_events', { tracking_no: tracking }))
        generateTracking(
          db,
          tracking,
          row.origin as string | null,
          row.destination as string | null,
          body.status === 'delivered' ? 'complete' : 'in_transit',
        );
    }
    if (body.status === 'delivered') {
      patch.delivered_at = new Date().toISOString();
      // arrival of the linked shipment is handled in the shipping module (receive)
    }
    if (body.status === 'closed') patch.closed_at = new Date().toISOString();
    db.update('first_leg_orders', id, patch);
    return ok(c, flOut(db, db.findById('first_leg_orders', id)!));
  },
);

/** 费用分摊：按 计费重 / 实重 / 体积重 / 货值 把实际费用分摊到 SKU */
routes.post(
  '/first-leg-orders/:id/allocate',
  requirePerm('logistics:first_leg:write'),
  async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.get<Record<string, unknown>>(
      `${FL_SELECT} WHERE f.id = ?`,
      id,
    );
    if (!row) throw notFound('头程单不存在');
    if (!Number(row.actual_cost)) throw badRequest('请先录入实际费用');
    const body = await parseBody(
      c,
      z
        .object({
          basis: z
            .enum(['chargeable_weight', 'actual_weight', 'volume', 'value'])
            .default('chargeable_weight'),
          update_sku_cost: z.boolean().default(true),
        })
        .optional(),
    );
    const basis = body?.basis ?? 'chargeable_weight';
    const table =
      row.shipment_type === 'fba'
        ? 'fba_shipment_items'
        : 'overseas_stocking_items';
    const key = row.shipment_type === 'fba' ? 'shipment_id' : 'order_id';
    if (!row.shipment_id || !db.has(table))
      throw badRequest('该头程单未关联发货单，无法按 SKU 分摊');
    const items = db.all<{
      sku_id: number;
      qty_shipped: number;
      weight_g: number;
      length_cm: number;
      width_cm: number;
      height_cm: number;
      unit_cost: number;
    }>(
      `SELECT i.sku_id, i.qty_shipped, s.weight_g, s.length_cm, s.width_cm, s.height_cm, s.unit_cost FROM ${table} i JOIN skus s ON s.id = i.sku_id WHERE i.${key} = ?`,
      row.shipment_id,
    );
    if (!items.length) throw badRequest('发货单没有明细');
    const actualKg = (it: (typeof items)[number]) =>
      (it.qty_shipped * it.weight_g) / 1000;
    const volumeKg = (it: (typeof items)[number]) =>
      (it.qty_shipped * it.length_cm * it.width_cm * it.height_cm) / 6000;
    const metric = (it: (typeof items)[number]) =>
      basis === 'value'
        ? it.qty_shipped * it.unit_cost
        : basis === 'actual_weight'
          ? actualKg(it)
          : basis === 'volume'
            ? volumeKg(it)
            : Math.max(actualKg(it), volumeKg(it));
    const totalMetric = items.reduce((a, it) => a + metric(it), 0);
    const cost = Number(row.actual_cost);
    db.tx(() => {
      db.run('DELETE FROM first_leg_allocations WHERE order_id = ?', id);
      for (const it of items) {
        const share = totalMetric ? metric(it) / totalMetric : 1 / items.length;
        const amount = round2(cost * share);
        db.insert('first_leg_allocations', {
          order_id: id,
          sku_id: it.sku_id,
          basis,
          weight_kg: round2(basis === 'value' ? actualKg(it) : metric(it)),
          amount,
          qty: it.qty_shipped,
        });
        if (db.has('fba_shipment_items') && row.shipment_type === 'fba')
          db.run(
            'UPDATE fba_shipment_items SET allocated_cost = ? WHERE shipment_id = ? AND sku_id = ?',
            round2(amount / Math.max(1, it.qty_shipped)),
            row.shipment_id,
            it.sku_id,
          );
        if (
          db.has('overseas_stocking_items') &&
          row.shipment_type === 'overseas'
        )
          db.run(
            'UPDATE overseas_stocking_items SET allocated_cost = ? WHERE order_id = ? AND sku_id = ?',
            round2(amount / Math.max(1, it.qty_shipped)),
            row.shipment_id,
            it.sku_id,
          );
        if (body?.update_sku_cost) {
          const perUnit = round2(amount / Math.max(1, it.qty_shipped));
          const rate = cnyRate(db, String(row.currency ?? 'CNY'));
          db.run(
            'UPDATE skus SET first_leg_cost = ROUND(? * ?, 2) WHERE id = ?',
            perUnit,
            rate,
            it.sku_id,
          );
        }
      }
      db.update('first_leg_orders', id, { allocated: true });
    });
    return ok(c, {
      allocated: true,
      basis,
      total: cost,
      lines: db.all(
        'SELECT a.*, s.sku FROM first_leg_allocations a JOIN skus s ON s.id = a.sku_id WHERE a.order_id = ?',
        id,
      ),
    });
  },
);

function cnyRate(db: Db, currency: string): number {
  if (currency === 'CNY') return 1;
  return (
    db.get<{ rate: number }>(
      'SELECT rate FROM exchange_rates WHERE currency = ?',
      currency,
    )?.rate ?? 1
  );
}

// ── tracking ─────────────────────────────────────────────────────────────

const TRACK_STEPS: Array<[string, string]> = [
  ['picked_up', '已揽收'],
  ['departed', '已离开起运地处理中心'],
  ['in_transit', '运输中 - 国际干线'],
  ['arrived', '已到达目的地国家'],
  ['customs', '清关中'],
  ['customs_cleared', '清关完成'],
  ['out_for_delivery', '派送中'],
  ['delivered', '已签收'],
];

/** 演示轨迹：按起运地 / 目的地生成 6–8 个节点 */
export function generateTracking(
  db: Db,
  trackingNo: string,
  origin: string | null,
  destination: string | null,
  upTo: 'in_transit' | 'complete' = 'complete',
): void {
  const now = Date.now();
  const steps = upTo === 'complete' ? TRACK_STEPS : TRACK_STEPS.slice(0, 5);
  steps.forEach(([status, description], i) => {
    const at = new Date(
      now - (steps.length - i) * 86400000 * 1.3,
    ).toISOString();
    const place =
      i < 2
        ? (origin ?? 'Shenzhen, CN')
        : i < 4
          ? `${origin ?? 'Shenzhen'} → ${destination ?? 'Los Angeles'}`
          : (destination ?? 'Los Angeles, US');
    db.insert('tracking_events', {
      tracking_no: trackingNo,
      occurred_at: at,
      location: place,
      status,
      description,
      source: 'demo',
    });
  });
}

routes.get(
  '/tracking/:trackingNo',
  requirePerm('logistics:tracking:read'),
  (c) => {
    const db = c.get('db');
    const no = c.req.param('trackingNo').trim();
    const fl = db.get(`${FL_SELECT} WHERE f.tracking_no = ?`, no);
    const order = db.get(
      'SELECT o.id, o.order_no, o.status, st.name AS store_name FROM orders o JOIN stores st ON st.id = o.store_id WHERE o.tracking_no = ? OR o.logistics_order_no = ? LIMIT 1',
      no,
      no,
    );
    let events = db.all(
      'SELECT * FROM tracking_events WHERE tracking_no = ? ORDER BY occurred_at',
      no,
    );
    if (!events.length && (fl || order || c.req.query('generate') === '1')) {
      generateTracking(
        db,
        no,
        fl?.origin ?? 'China',
        fl?.destination ?? 'United States',
        order && !['shipped', 'delivered'].includes(order.status)
          ? 'in_transit'
          : 'complete',
      );
      events = db.all(
        'SELECT * FROM tracking_events WHERE tracking_no = ? ORDER BY occurred_at',
        no,
      );
    }
    return ok(c, {
      tracking_no: no,
      type: fl ? 'first_leg' : order ? 'order' : 'unknown',
      first_leg: fl ? flOut(db, fl) : null,
      order: order ?? null,
      events,
      latest: events.at(-1) ?? null,
    });
  },
);

routes.post(
  '/tracking/sync',
  requirePerm('logistics:tracking:read'),
  async (c) => {
    const db = c.get('db');
    const body = await parseBody(
      c,
      z
        .object({
          tracking_no: z.string().min(1),
          status: z.string().optional(),
          location: z.string().optional(),
          description: z.string().optional(),
        })
        .optional(),
    );
    if (!body?.tracking_no) {
      // bulk: append the next step for every in-transit order that has a tracking number
      const inflight = db.all<{
        id: number;
        tracking_no: string;
        origin: string | null;
        destination: string | null;
      }>(
        "SELECT id, tracking_no, origin, destination FROM first_leg_orders WHERE status IN ('booked','picked_up','in_transit') AND tracking_no IS NOT NULL",
      );
      let updated = 0;
      for (const f of inflight) {
        const events = db.all<{ status: string }>(
          'SELECT status FROM tracking_events WHERE tracking_no = ? ORDER BY occurred_at DESC LIMIT 1',
          f.tracking_no,
        );
        const idx = events[0]
          ? TRACK_STEPS.findIndex(([s]) => s === events[0]!.status)
          : -1;
        const next = TRACK_STEPS[Math.min(idx + 1, TRACK_STEPS.length - 1)]!;
        if (idx >= 0 && idx < TRACK_STEPS.length - 1) {
          db.insert('tracking_events', {
            tracking_no: f.tracking_no,
            occurred_at: new Date().toISOString(),
            location: f.destination ?? '',
            status: next[0],
            description: next[1],
            source: 'demo',
          });
          if (next[0] === 'in_transit' && idx < 2)
            db.run(
              "UPDATE first_leg_orders SET status = 'in_transit' WHERE id = ? AND status IN ('booked','picked_up')",
              f.id,
            );
          if (next[0] === 'out_for_delivery')
            db.run(
              "UPDATE orders SET status = 'shipping', platform_status = 'shipping' WHERE tracking_no = ? AND status IN ('awaiting_shipment','awaiting_label','shipping')",
              f.tracking_no,
            );
          updated++;
        }
      }
      return ok(c, { updated, message: `已同步 ${updated} 个包裹的最新轨迹` });
    }
    const ev = db.insert('tracking_events', {
      tracking_no: body.tracking_no,
      occurred_at: new Date().toISOString(),
      location: body.location ?? null,
      status: body.status ?? 'in_transit',
      description: body.description ?? '轨迹更新',
      source: 'manual',
    });
    return ok(c, ev, 201);
  },
);

// ── reconciliations ──────────────────────────────────────────────────────

const RECON_SELECT = `SELECT r.*, k.name AS carrier_name, k.code AS carrier_code FROM logistics_reconciliations r JOIN carriers k ON k.id = r.carrier_id`;
const reconOut = (r: Record<string, unknown>) => ({
  ...r,
  lines: maybeJson(r.lines, []),
});

routes.get(
  '/reconciliations',
  requirePerm('logistics:reconciliation:read'),
  (c) => {
    const db = c.get('db');
    const { page, pageSize, sort } = listQuery(c, { sort: ['-period'] });
    const q = parseQuery(
      c,
      z.object({
        keyword: z.string().optional(),
        status: z.string().optional(),
        carrier_id: z.coerce.number().optional(),
      }),
    );
    const parts: string[] = [];
    const params: unknown[] = [];
    if (q.keyword)
      (parts.push('(r.reconcil_no LIKE ? OR k.name LIKE ? OR r.period LIKE ?)'),
        params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`));
    if (q.status) (parts.push('r.status = ?'), params.push(q.status));
    if (q.carrier_id)
      (parts.push('r.carrier_id = ?'), params.push(q.carrier_id));
    const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
    const total = db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM logistics_reconciliations r JOIN carriers k ON k.id = r.carrier_id${where}`,
      ...params,
    )!.n;
    const items = db
      .all(
        `${RECON_SELECT}${where} ORDER BY ${safeSort(db, 'logistics_reconciliations', 'r', sort)} LIMIT ? OFFSET ?`,
        ...params,
        pageSize,
        (page - 1) * pageSize,
      )
      .map(reconOut);
    const totals = db.get<{ e: number; a: number; d: number }>(
      "SELECT COALESCE(SUM(estimated_total),0) AS e, COALESCE(SUM(actual_total),0) AS a, COALESCE(SUM(diff_total),0) AS d FROM logistics_reconciliations WHERE status <> 'cancelled'",
    )!;
    return paged(
      c,
      { items, total, page, pageSize },
      {
        summary: {
          ...totals,
          pending: db.count('logistics_reconciliations', { status: 'pending' }),
          disputed: db.count('logistics_reconciliations', {
            status: 'disputed',
          }),
        },
      },
    );
  },
);
routes.get(
  '/reconciliations/:id',
  requirePerm('logistics:reconciliation:read'),
  (c) => {
    const db = c.get('db');
    const row = db.get<Record<string, unknown>>(
      `${RECON_SELECT} WHERE r.id = ?`,
      idParam(c),
    );
    if (!row) throw notFound('对账单不存在');
    return ok(c, reconOut(row));
  },
);
/** 生成对账单：汇总物流商在某月的头程单（预估 vs 实际），物流商账单金额可手填以产生差异 */
routes.post(
  '/reconciliations/generate',
  requirePerm('logistics:reconciliation:write'),
  async (c) => {
    const db = c.get('db');
    const body = await parseBody(
      c,
      z.object({
        carrier_id: z.number(),
        period: z.string().regex(/^\d{4}-\d{2}$/),
        billed_total: z.number().optional(),
      }),
    );
    if (
      db.get(
        'SELECT id FROM logistics_reconciliations WHERE carrier_id = ? AND period = ?',
        body.carrier_id,
        body.period,
      )
    )
      throw badRequest('该物流商在此期间已有对账单');
    const orders = db.all(
      'SELECT id, order_no, chargeable_weight_kg, estimated_cost, actual_cost, tracking_no, status FROM first_leg_orders WHERE carrier_id = ? AND substr(created_at, 1, 7) = ? AND status <> ? ORDER BY id',
      body.carrier_id,
      body.period,
      'cancelled',
    );
    if (!orders.length) throw badRequest('该期间没有头程单');
    const lines = orders.map((o) => ({
      order_id: o.id,
      order_no: o.order_no,
      chargeable_weight_kg: o.chargeable_weight_kg,
      estimated: o.estimated_cost,
      actual: o.actual_cost || o.estimated_cost,
      tracking_no: o.tracking_no,
      status: o.status,
    }));
    const estimated = round2(lines.reduce((a, l) => a + l.estimated, 0));
    const actual = round2(
      body.billed_total ?? lines.reduce((a, l) => a + l.actual, 0),
    );
    const row = db.insert<{ id: number }>('logistics_reconciliations', {
      reconcil_no: nextNo(db, 'reconciliation', 'DZ'),
      carrier_id: body.carrier_id,
      period: body.period,
      status: 'pending',
      line_count: lines.length,
      estimated_total: estimated,
      actual_total: actual,
      diff_total: round2(actual - estimated),
      lines,
      notes: null,
    });
    return ok(
      c,
      reconOut(db.get(`${RECON_SELECT} WHERE r.id = ?`, row.id)!),
      201,
    );
  },
);
routes.put(
  '/reconciliations/:id',
  requirePerm('logistics:reconciliation:write'),
  async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.findById<{ status: string }>(
      'logistics_reconciliations',
      id,
    );
    if (!row) throw notFound('对账单不存在');
    if (row.status !== 'pending')
      throw badRequest('只有待确认的对账单可以修改');
    const body = await parseBody(
      c,
      z.object({ actual_total: z.number(), notes: z.string().optional() }),
    );
    const r = db.get<{ estimated_total: number }>(
      'SELECT estimated_total FROM logistics_reconciliations WHERE id = ?',
      id,
    )!;
    return ok(
      c,
      reconOut(
        db.update('logistics_reconciliations', id, {
          actual_total: body.actual_total,
          diff_total: round2(body.actual_total - r.estimated_total),
          notes: body.notes ?? null,
        }),
      ),
    );
  },
);
routes.post(
  '/reconciliations/:id/status',
  requirePerm('logistics:reconciliation:write'),
  async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.findById<{ status: string }>(
      'logistics_reconciliations',
      id,
    );
    if (!row) throw notFound('对账单不存在');
    const body = await parseBody(
      c,
      z.object({ status: z.enum(['confirmed', 'disputed', 'closed']) }),
    );
    if (row.status === 'pending' && body.status === 'closed')
      throw badRequest('请先确认或有异议后再关闭');
    if (row.status !== 'pending' && body.status !== 'closed')
      throw badRequest('该对账单已处理');
    return ok(
      c,
      reconOut(
        db.update('logistics_reconciliations', id, {
          status: body.status,
          confirmed_by: c.get('user').id,
          confirmed_at: new Date().toISOString(),
        }),
      ),
    );
  },
);
routes.delete(
  '/reconciliations/:id',
  requirePerm('logistics:reconciliation:write'),
  (c) => {
    const db = c.get('db');
    const row = db.findById<{ id: number; status: string }>(
      'logistics_reconciliations',
      idParam(c),
    );
    if (!row) throw notFound('对账单不存在');
    if (row.status !== 'pending') throw badRequest('已处理的对账单不能删除');
    db.delete('logistics_reconciliations', row.id);
    return ok(c, null);
  },
);

export default routes;
export const label = '物流';
export const description = '物流商、渠道运价、运费试算、头程单、轨迹与对账';
