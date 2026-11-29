import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { nextNo } from '../../db/seed.ts';
import { generateTracking, quoteAll } from './routes.ts';

/**
 * 物流商 / 渠道运价 / 运费模板 / 运费试算 / 头程单（关联 FBA 发货单）/ 轨迹 / 对账表.
 * Runs after the shipping seed (order 58) so first-leg orders can link to FBA shipments.
 */
const CARRIERS = [
  {
    code: 'YT',
    name: '云途物流',
    type: 'parcel',
    website: 'https://www.yunexpress.com',
    contact: '客户经理-李',
    phone: '400-888-0001',
    api_enabled: true,
    on_time_rate: 95.2,
  },
  {
    code: 'YW',
    name: '燕文物流',
    type: 'parcel',
    website: 'https://www.yw56.com.cn',
    contact: '客户经理-张',
    phone: '400-888-0002',
    api_enabled: true,
    on_time_rate: 94.1,
  },
  {
    code: '4PX',
    name: '递四方',
    type: 'parcel',
    website: 'https://www.4px.com',
    contact: '客户经理-王',
    phone: '400-888-0003',
    api_enabled: true,
    on_time_rate: 93.5,
  },
  {
    code: 'UBI',
    name: 'UBI 利通',
    type: 'parcel',
    website: 'https://www.ubiservices.com',
    contact: '在线客服',
    phone: '400-888-0004',
    api_enabled: false,
    on_time_rate: 91.8,
  },
  {
    code: 'DHL',
    name: 'DHL eCommerce',
    type: 'express',
    website: 'https://www.dhl.com',
    contact: '销售-陈',
    phone: '400-888-0005',
    api_enabled: true,
    on_time_rate: 96.4,
  },
  {
    code: 'YH',
    name: '云海头程（空运）',
    type: 'first_leg',
    website: 'https://www.yunhaifreight.example',
    contact: '操作-刘',
    phone: '400-888-0006',
    api_enabled: false,
    on_time_rate: 92.3,
  },
  {
    code: 'OSEAN',
    name: '远洋海运',
    type: 'first_leg',
    website: 'https://www.oceanfreight.example',
    contact: '操作-周',
    phone: '400-888-0007',
    api_enabled: false,
    on_time_rate: 88.6,
  },
  {
    code: 'USW',
    name: '美西海外仓派送',
    type: 'overseas',
    website: 'https://www.usw.example',
    contact: 'Kevin',
    phone: '+1 908 555 0101',
    api_enabled: false,
    on_time_rate: 97.0,
  },
];

/** [carrierCode, name, kind, mode, regions, transitMin, transitMax, firstKg, firstFee, continuedFee, registration, fuelRate, divisor, valueRate, maxKg, score] */
type ChannelSpec = [
  string,
  string,
  string,
  string,
  string[],
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
const CHANNELS: ChannelSpec[] = [
  [
    'YT',
    '云途专线小包 (标准)',
    'parcel',
    'parcel',
    ['US', 'CA', 'MX', 'GB', 'DE', 'FR', 'IT', 'ES', 'AU', 'JP'],
    8,
    14,
    0.1,
    12.5,
    68,
    0,
    0.08,
    8000,
    0,
    2,
    92,
  ],
  [
    'YT',
    '云途专线小包 (经济)',
    'postal',
    'parcel',
    ['US', 'CA', 'GB', 'DE', 'FR', 'AU'],
    12,
    22,
    0.1,
    8.5,
    52,
    0,
    0.08,
    8000,
    0,
    2,
    85,
  ],
  [
    'YT',
    '云途美国小包 (带电)',
    'parcel',
    'parcel',
    ['US'],
    9,
    15,
    0.1,
    15.8,
    82,
    0,
    0.08,
    8000,
    0,
    2,
    90,
  ],
  [
    'YW',
    '燕文航空专线 (标准)',
    'parcel',
    'parcel',
    ['US', 'CA', 'GB', 'DE', 'FR', 'IT', 'ES', 'NL', 'AU'],
    9,
    16,
    0.1,
    11.8,
    66,
    0,
    0.06,
    8000,
    0,
    2,
    91,
  ],
  [
    'YW',
    '燕文航空挂号',
    'postal',
    'parcel',
    ['US', 'GB', 'DE', 'FR', 'BR'],
    11,
    20,
    0.1,
    9.9,
    58,
    1.5,
    0.06,
    8000,
    0,
    2,
    88,
  ],
  [
    '4PX',
    '递四方联邮easy',
    'postal',
    'parcel',
    ['US', 'CA', 'GB', 'DE', 'FR', 'AU', 'JP'],
    10,
    18,
    0.1,
    10.2,
    60,
    0,
    0.05,
    8000,
    0,
    2,
    89,
  ],
  [
    '4PX',
    '递四方美国海外仓派送',
    'express',
    'parcel',
    ['US'],
    2,
    5,
    0.5,
    18,
    28,
    0,
    0.05,
    6000,
    0,
    20,
    97,
  ],
  [
    'UBI',
    'UBI 全球经济小包',
    'postal',
    'parcel',
    ['US', 'GB', 'DE', 'FR', 'AU', 'BR', 'MX'],
    14,
    25,
    0.1,
    7.8,
    48,
    0,
    0.05,
    8000,
    0,
    2,
    82,
  ],
  [
    'DHL',
    'DHL eCommerce Standard',
    'express',
    'parcel',
    ['US', 'CA', 'GB', 'DE', 'FR', 'AU', 'JP'],
    5,
    9,
    0.5,
    42,
    72,
    0,
    0.12,
    5000,
    0.005,
    30,
    96,
  ],
  [
    'DHL',
    'DHL Express Worldwide',
    'express',
    'parcel',
    ['US', 'CA', 'GB', 'DE', 'FR', 'IT', 'AU', 'JP', 'SG', 'AE'],
    2,
    4,
    0.5,
    128,
    198,
    0,
    0.15,
    5000,
    0.01,
    70,
    98,
  ],
  [
    'YH',
    '空运专线 (美西直飞)',
    'air',
    'first_leg',
    ['US', 'CA'],
    12,
    16,
    1,
    26,
    26,
    0,
    0.05,
    6000,
    0,
    1000,
    93,
  ],
  [
    'YH',
    '空运专线 (欧洲)',
    'air',
    'first_leg',
    ['GB', 'DE', 'FR', 'IT', 'ES', 'NL'],
    14,
    18,
    1,
    28.5,
    28.5,
    0,
    0.05,
    6000,
    0,
    1000,
    92,
  ],
  [
    'YH',
    '空运快线 (带电/敏感货)',
    'air',
    'first_leg',
    ['US', 'CA', 'GB', 'DE', 'FR'],
    10,
    14,
    1,
    34,
    34,
    0,
    0.05,
    6000,
    0,
    500,
    91,
  ],
  [
    'YH',
    '空运专线 (日本)',
    'air',
    'first_leg',
    ['JP'],
    8,
    12,
    1,
    22,
    22,
    0,
    0.05,
    6000,
    0,
    1000,
    94,
  ],
  [
    'OSEAN',
    '海运整柜/拼箱 (美西)',
    'sea',
    'first_leg',
    ['US', 'CA'],
    32,
    42,
    1,
    7.5,
    7.5,
    0,
    0,
    6000,
    0,
    20000,
    88,
  ],
  [
    'OSEAN',
    '海运拼箱 (欧洲基本港)',
    'sea',
    'first_leg',
    ['GB', 'DE', 'FR', 'IT', 'ES', 'NL'],
    38,
    48,
    1,
    8.2,
    8.2,
    0,
    0,
    6000,
    0,
    20000,
    87,
  ],
  [
    'OSEAN',
    '海运快船 (美森快线)',
    'sea',
    'first_leg',
    ['US'],
    18,
    24,
    1,
    16,
    16,
    0,
    0,
    6000,
    0,
    20000,
    90,
  ],
  [
    'USW',
    '海外仓尾程派送 (UPS Ground)',
    'truck',
    'first_leg',
    ['US'],
    1,
    4,
    0.5,
    14,
    20,
    0,
    0.06,
    6000,
    0,
    30,
    96,
  ],
];

const round2 = (v: number) => Math.round(v * 100) / 100;
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function monthOf(date: string, offset: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - offset);
  return d.toISOString().slice(0, 7);
}

const seed: SeedDef = {
  order: 60,
  description: '物流：物流商 / 渠道 / 头程单 / 对账',
  ensure(db) {
    for (const c of CARRIERS)
      if (!db.get('SELECT id FROM carriers WHERE code = ?', c.code))
        db.insert('carriers', { ...c, status: 'active', notes: '' });
  },
  run(ctx) {
    const { db, rng, today } = ctx;
    const carrierId = (code: string) =>
      db.get<{ id: number }>('SELECT id FROM carriers WHERE code = ?', code)!
        .id;
    const zhao = db.get<{ id: number }>(
      "SELECT id FROM users WHERE username = 'zhaoqiang'",
    )!.id;
    const at = (daysAgo: number) =>
      `${addDays(today, -daysAgo)}T${String(rng.int(8, 18)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:00.000Z`;

    const channelIds: Record<string, number[]> = { parcel: [], first_leg: [] };
    for (const [
      code,
      name,
      kind,
      mode,
      regions,
      tmin,
      tmax,
      firstKg,
      firstFee,
      cont,
      reg,
      fuel,
      div,
      valRate,
      maxKg,
      score,
    ] of CHANNELS) {
      const row = db.insert<{ id: number }>('shipping_channels', {
        carrier_id: carrierId(code),
        name,
        code: `${code}-${kind.toUpperCase()}`,
        kind,
        mode,
        regions,
        transit_min: tmin,
        transit_max: tmax,
        first_weight_kg: firstKg,
        first_weight_fee: firstFee,
        continued_weight_fee: cont,
        registration_fee: reg,
        fuel_surcharge_rate: fuel,
        volumetric_divisor: div,
        value_rate: valRate,
        max_weight_kg: maxKg,
        aging_score: score,
        status: 'active',
        effective_from: `${today.slice(0, 4)}-01-01`,
        notes: '',
      });
      channelIds[mode]!.push(row.id);
    }
    const byName = (needle: string, mode: 'parcel' | 'first_leg') =>
      db
        .all<{
          id: number;
        }>('SELECT id FROM shipping_channels WHERE mode = ? AND name LIKE ?', mode, `%${needle}%`)
        .map((r) => r.id);
    const cloudStd = byName('云途专线小包 (标准)', 'parcel')[0]!;
    const yanwenStd = byName('燕文航空专线 (标准)', 'parcel')[0]!;
    const ubiEco = byName('UBI 全球经济小包', 'parcel')[0]!;
    const cloudBattery = byName('云途美国小包 (带电)', 'parcel')[0]!;
    db.insertMany('freight_templates', [
      {
        name: '美国站默认（云途标准）',
        channel_id: cloudStd,
        description: '美国站自发货默认渠道',
        rules: [{ countries: ['US'] }],
        is_default: true,
        enabled: true,
      },
      {
        name: '欧洲站默认（燕文标准）',
        channel_id: yanwenStd,
        description: '欧洲站自发货默认渠道',
        rules: [{ countries: ['GB', 'DE', 'FR', 'IT', 'ES'] }],
        is_default: false,
        enabled: true,
      },
      {
        name: '低价值订单经济小包',
        channel_id: ubiEco,
        description: '订单金额 < $25 走经济渠道',
        rules: [{ max_weight_kg: 0.5, discount: 0.1 }],
        is_default: false,
        enabled: true,
      },
      {
        name: '带电产品专用',
        channel_id: cloudBattery,
        description: '含电池产品走带电渠道',
        rules: [],
        is_default: false,
        enabled: true,
      },
    ]);

    // freight trials with real quotes
    for (let i = 0; i < 8; i++) {
      const input = {
        weight_g: rng.int(100, 2000),
        length_cm: rng.int(10, 40),
        width_cm: rng.int(10, 30),
        height_cm: rng.int(5, 25),
        declared_value: rng.float(10, 120),
        country: rng.pick(['US', 'GB', 'DE']),
      };
      const results = quoteAll(db, input, { mode: 'parcel', by: 'price' });
      db.insert('freight_trials', {
        ...input,
        best_channel_id: results[0]?.channel.id ?? null,
        results: results.map((r) => ({
          channel_id: r.channel.id,
          channel: r.channel.name,
          carrier: r.channel.carrier_name,
          ...Object.fromEntries(
            Object.entries(r).filter(([k]) => k !== 'channel'),
          ),
        })),
        created_by: zhao,
      });
    }

    // first-leg orders linked to FBA shipments created by the shipping seed (order 58)
    const shipments = db.has('fba_shipments')
      ? db.all<{
          id: number;
          total_weight_kg: number;
          shipped_at: string | null;
          status: string;
          destination_fc: string | null;
        }>(
          "SELECT id, total_weight_kg, shipped_at, status, destination_fc FROM fba_shipments WHERE status <> 'draft' AND status <> 'cancelled'",
        )
      : [];
    const airUs = byName('美西直飞', 'first_leg')[0]!;
    const airEu = byName('空运专线 (欧洲)', 'first_leg')[0]!;
    const airJp = byName('空运专线 (日本)', 'first_leg')[0]!;
    const seaUs = byName('海运整柜/拼箱 (美西)', 'first_leg')[0]!;
    const seaFast = byName('海运快船', 'first_leg')[0]!;
    const seaEu = byName('海运拼箱 (欧洲基本港)', 'first_leg')[0]!;
    for (const [i, s] of shipments.entries()) {
      const isEu = /FRA|STR|LEJ|WRO|MAD|AMS|LHR|MAN|XLG|EDE/.test(
        s.destination_fc ?? '',
      );
      const isJp = /NRT|KIX|NGO|FUK/.test(s.destination_fc ?? '');
      const isSea = rng.chance(0.45);
      const channelId = isJp
        ? airJp
        : isEu
          ? isSea
            ? seaEu
            : airEu
          : isSea
            ? rng.pick([seaUs, seaFast])
            : airUs;
      const ch = db.findById<{
        carrier_id: number;
        name: string;
        first_weight_fee: number;
        volumetric_divisor: number;
      }>('shipping_channels', channelId)!;
      const daysAgo = s.shipped_at
        ? Math.max(
            1,
            Math.round(
              (Date.now() - new Date(s.shipped_at).getTime()) / 86400000,
            ),
          )
        : rng.int(5, 30);
      const weights = Math.max(1, s.total_weight_kg || rng.float(50, 400));
      const boxes = Math.max(1, Math.ceil(weights / 22));
      const vol = round2((boxes * 60 * 40 * 40) / ch.volumetric_divisor);
      const status =
        daysAgo > 20
          ? rng.chance(0.85)
            ? 'delivered'
            : 'in_transit'
          : daysAgo > 10
            ? rng.pick(['in_transit', 'in_transit', 'delivered'])
            : rng.pick(['booked', 'picked_up', 'in_transit']);
      const est = round2(ch.first_weight_fee * Math.max(weights, vol) * 1.05);
      const actual =
        status === 'booked' ? 0 : round2(est * rng.float(0.93, 1.08));
      const tracking =
        status === 'booked'
          ? null
          : `${isSea ? 'SEA' : 'AIR'}${String(rng.int(10000000, 99999999))}`;
      const fl = db.insert<{ id: number }>('first_leg_orders', {
        order_no: nextNo(db, 'first_leg', 'TC', 6, '26'),
        shipment_id: s.id,
        shipment_type: 'fba',
        carrier_id: ch.carrier_id,
        channel_id: channelId,
        origin: 'Shenzhen, CN',
        destination: `${s.destination_fc ?? 'LAX9'}, ${isJp ? 'JP' : isEu ? 'EU' : 'US'}`,
        boxes,
        box_details: Array.from({ length: boxes }, () => ({
          length_cm: 60,
          width_cm: 40,
          height_cm: 40,
          weight_kg: round2(weights / boxes),
        })),
        actual_weight_kg: round2(weights),
        volumetric_weight_kg: vol,
        chargeable_weight_kg: Math.ceil(Math.max(weights, vol) * 10) / 10,
        declared_value: round2(weights * 60),
        customs_value_cny: round2(weights * 60),
        estimated_cost: est,
        actual_cost: actual,
        currency: 'CNY',
        vat_no: isEu && rng.chance(0.6) ? 'DE123456789' : null,
        status,
        tracking_no: tracking,
        booked_at: at(daysAgo + 2),
        picked_up_at: [
          'picked_up',
          'in_transit',
          'delivered',
          'closed',
        ].includes(status)
          ? at(daysAgo + 1)
          : null,
        delivered_at:
          status === 'delivered' ? at(Math.max(0, daysAgo - 12)) : null,
        allocated: status === 'delivered' && rng.chance(0.5),
        remarks: i === 0 ? '旺季舱位紧张，建议提前 2 周订舱' : '',
      });
      db.run(
        'UPDATE first_leg_orders SET created_at = ? WHERE id = ?',
        at(daysAgo + 3),
        fl.id,
      );
      if (tracking && status !== 'booked')
        generateTracking(
          db,
          tracking,
          'Shenzhen, CN',
          `${s.destination_fc ?? 'LAX9'}`,
          status === 'delivered' ? 'complete' : 'in_transit',
        );
    }
    // standalone first-leg orders for overseas stocking
    for (let i = 0; i < 3; i++) {
      const status = rng.pick(['quoted', 'booked', 'in_transit']);
      const weights = rng.float(80, 600);
      db.insert('first_leg_orders', {
        order_no: nextNo(db, 'first_leg', 'TC', 6, '26'),
        shipment_type: 'overseas',
        carrier_id: carrierId('OSEAN'),
        channel_id: seaUs,
        origin: 'Ningbo, CN',
        destination: 'US-NJ 海外仓',
        boxes: Math.ceil(weights / 25),
        box_details: [],
        actual_weight_kg: round2(weights),
        volumetric_weight_kg: round2(weights * 1.1),
        chargeable_weight_kg: Math.ceil(weights * 1.1 * 10) / 10,
        declared_value: round2(weights * 55),
        customs_value_cny: round2(weights * 55),
        estimated_cost: round2(weights * 8),
        actual_cost: 0,
        currency: 'CNY',
        status,
        tracking_no:
          status === 'quoted'
            ? null
            : `SEA${String(rng.int(10000000, 99999999))}`,
        remarks: '',
      });
    }

    // reconciliations for the two first-leg carriers over the previous 2 months
    let rseq = 0;
    for (const code of ['YH', 'OSEAN']) {
      for (const offset of [0, 1, 2]) {
        const period = monthOf(today, offset);
        const orders = db.all<{
          id: number;
          order_no: string;
          chargeable_weight_kg: number;
          estimated_cost: number;
          actual_cost: number;
          tracking_no: string | null;
          status: string;
        }>(
          "SELECT id, order_no, chargeable_weight_kg, estimated_cost, actual_cost, tracking_no, status FROM first_leg_orders WHERE carrier_id = ? AND substr(created_at, 1, 7) = ? AND status <> 'cancelled'",
          carrierId(code),
          period,
        );
        if (!orders.length) continue;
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
        const actual = round2(estimated * rng.float(0.98, 1.03));
        rseq++;
        db.insert('logistics_reconciliations', {
          reconcil_no: `DZ26${String(rseq).padStart(4, '0')}`,
          carrier_id: carrierId(code),
          period,
          status:
            offset === 2 ? 'confirmed' : rng.pick(['pending', 'disputed']),
          line_count: lines.length,
          estimated_total: estimated,
          actual_total: actual,
          diff_total: round2(actual - estimated),
          lines,
          confirmed_by: offset === 2 ? zhao : null,
          confirmed_at: offset === 2 ? at(10) : null,
          notes: '',
        });
      }
    }
    ctx.shared.channelIds = channelIds;
  },
};

export default seed;
