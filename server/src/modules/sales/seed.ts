import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { eachDay, addDays } from '../../../../shared/utils.ts';
import { estimateFbaFee, estimateReferralFee } from '../../../../shared/fees.ts';
import { getMarketplace } from '../../../../shared/marketplaces.ts';
import {reconcileSimulation} from '../../db/simulation.ts';

/**
 * Listing → daily performance (traffic / sales / ads / FBA stock) → orders → customers.
 * The daily matrix and the FBA stock trajectory are shared through `ctx.shared` so
 * ads, finance, inventory and CS seeds stay consistent with sales.
 */
const seed: SeedDef = {
  order: 30,
  after({db}){reconcileSimulation(db);},
  description: '销售：Listing / 日度表现 / 订单 / 客户',
  ensure(db) {
    const defaults = [
      { name: '加急多件订单自动拆分', type: 'split', priority: 10, conditions: [{ field: 'ship_service_level', op: 'eq', value: 'Expedited' }, { field: 'items_count', op: 'gt', value: 1 }], actions: { split_by: 'listing' }, platform: null },
      { name: '同一买家 24h 内订单合并', type: 'merge', priority: 20, conditions: [{ field: 'customer_id', op: 'same_buyer', value: 24 }], actions: { merge_by: 'address' }, platform: 'fbm' },
      { name: '低价值订单分配经济物流', type: 'assign_shipping', priority: 30, conditions: [{ field: 'total', op: 'lte', value: 25 }], actions: { shipping_method: '云途经济小包' }, platform: 'fbm' },
      { name: '美东订单分配新泽西仓', type: 'assign_warehouse', priority: 40, conditions: [{ field: 'country', op: 'eq', value: 'US' }, { field: 'state', op: 'in', value: ['NY', 'NJ', 'PA', 'MA', 'CT'] }], actions: { warehouse_code: 'US-NJ' }, platform: 'fbm' },
      { name: '超 48 小时未发货标记异常', type: 'flag_exception', priority: 50, conditions: [{ field: 'age_hours', op: 'gte', value: 48 }, { field: 'status', op: 'eq', value: 'awaiting_shipment' }], actions: { exception: 'late_ship', tag: '需跟进' }, platform: null },
    ];
    for (const r of defaults) if (!db.get('SELECT id FROM order_rules WHERE name = ?', r.name)) db.insert('order_rules', { ...r, enabled: true });
  },
  run(ctx) {
    const { db, rng, today, days } = ctx;
    const dates = eachDay(addDays(today, -(days - 1)), today);
    const stores = ctx.shared.stores as Array<{ id: number; code: string; marketplace: string; currency: string; platform: string; name: string }>;
    const skus = ctx.shared.skus as Array<{ id: number; sku: string; spu: string; name: string; product_name: string; weight_g: number; length_cm: number; width_cm: number; height_cm: number; unit_cost: number; first_leg_cost: number; category_id: number; owner_id: number; developer_id: number }>;
    const demand = ctx.shared.demand as Record<string, { base: number; trend: number; seasonality: number; adShare: number; price: number; launch: string }>;
    const categoryKeyOf = Object.fromEntries(db.all<{ id: number; key: string }>('SELECT id, key FROM categories').map((c) => [c.id, c.key]));
    const rateOf = (currency: string) => db.get<{ rate: number }>('SELECT rate FROM exchange_rates WHERE currency = ?', currency)?.rate ?? 1;
    const storeByCode = Object.fromEntries(stores.map((s) => [s.code, s]));
    const isCamping = (sku: (typeof skus)[number]) => categoryKeyOf[sku.category_id] === 'camping';

    // ── 1. listings ──────────────────────────────────────────────────────
    interface Plan {
      code: string;
      mult: number;
      priceFactor: number;
      pick: (sku: (typeof skus)[number], i: number) => boolean;
    }
    const outdoor = (s: (typeof skus)[number]) => ['camping', 'fitness', 'cat', 'dog', 'electronics'].includes(categoryKeyOf[s.category_id] ?? '');
    const plans: Plan[] = [
      { code: 'US-FLAG', mult: 1, priceFactor: 1, pick: () => true },
      { code: 'US-OUT', mult: 0.5, priceFactor: 1, pick: (s) => outdoor(s) },
      { code: 'CA-HOME', mult: 0.3, priceFactor: 1.35, pick: (_s, i) => i % 5 !== 0 },
      { code: 'UK-HOME', mult: 0.35, priceFactor: 0.79, pick: (_s, i) => i % 10 < 6 },
      { code: 'DE-HOME', mult: 0.3, priceFactor: 0.95, pick: (_s, i) => i % 10 < 6 },
      { code: 'JP-HOME', mult: 0.15, priceFactor: 150, pick: (_s, i) => i % 10 < 3 },
      { code: 'AU-HOME', mult: 0.12, priceFactor: 1.5, pick: (_s, i) => i % 10 < 3 },
    ];
    const asinBySku = Object.fromEntries(skus.map((s) => [s.sku, fakeAsin(rng)]));
    const parentAsinBySpu: Record<string, string> = {};
    const tagId = (name: string) => db.get<{ id: number }>('SELECT id FROM tags WHERE name = ?', name)?.id ?? null;
    interface L {
      id: number;
      store: (typeof stores)[number];
      sku: (typeof skus)[number];
      title: string;
      price: number;
      mp: string;
      isFbm: boolean;
      base: number;
      profile: (typeof demand)[string];
      acos: number;
      cvr: number;
      understock: boolean;
      hijackProne: boolean;
    }
    const Ls: L[] = [];
    const listingRows: Array<Record<string, unknown>> = [];
    let listingId = 1;
    for (const plan of plans) {
      const store = storeByCode[plan.code];
      if (!store) continue;
      skus.forEach((sku, i) => {
        const profile = demand[sku.sku];
        if (!profile || !plan.pick(sku, i)) return;
        const price = nicePrice(profile.price * plan.priceFactor, store.currency);
        const isFbm = sku.spu === 'SH-TL01' && plan.code === 'US-FLAG';
        const launch = plan.code === 'US-FLAG' ? profile.launch : addDays(profile.launch, rng.int(5, 60));
        const status = rng.chance(0.02) ? 'suppressed' : rng.chance(0.05) ? 'inactive' : 'active';
        parentAsinBySpu[sku.spu] ??= fakeAsin(rng);
        const id = listingId++;
        const rawAttrs = (sku as { attributes?: Record<string, string> | string }).attributes;
        const attrs = Object.values(typeof rawAttrs === 'string' ? JSON.parse(rawAttrs) : (rawAttrs ?? {})).join(' ');
        const title = `${titleCase(sku.product_name)}${attrs ? ` ${attrs}` : ''}`;
        const tagIds = rng.chance(0.25) ? [tagId(rng.pick(['重点推广', 'Prime 专属', '自然流出单']))] : [];
        listingRows.push({
          id,
          store_id: store.id,
          msku: sku.sku,
          asin: asinBySku[sku.sku],
          parent_asin: parentAsinBySpu[sku.spu],
          fnsku: `X00${rng.string(8)}`,
          sku_id: sku.id,
          title,
          price,
          currency: store.currency,
          status,
          rating: round2(rng.float(4.1, 4.7)),
          reviews_count: rng.int(5, 1200),
          bsr: rng.int(800, 60000),
          bsr_category: db.get<{ name: string }>('SELECT name FROM categories WHERE id = ?', sku.category_id)?.name ?? null,
          main_image: `/img/products/${sku.spu}.svg`,
          owner_id: sku.owner_id,
          launch_date: launch,
          seller_type: rng.chance(0.1) ? 'VC' : 'SC',
          fulfillment: isFbm ? 'FBM' : 'FBA',
          is_transparency: rng.chance(0.2),
          tag_ids: tagIds,
          buybox_pct: 100,
          seller_count: 1,
          open_date: launch,
          variation: { parent: parentAsinBySpu[sku.spu], role: 'child' },
          notes: '',
        });
        Ls.push({ id, store, sku, title, price, mp: store.marketplace, isFbm, base: profile.base * plan.mult, profile, acos: rng.float(0.18, 0.45), cvr: rng.float(0.06, 0.16), understock: rng.chance(0.08), hijackProne: rng.chance(0.07) });
      });
    }
    db.insertMany('listings', listingRows);

    // ── 2. daily performance + FBA stock simulation ──────────────────────
    const daily: Array<Record<string, unknown>> = [];
    const dailyByListing = new Map<number, Array<Record<string, unknown>>>();
    const salesBySkuDay = new Map<number, Array<{ day: string; units: number }>>();
    const finalStock = new Map<number, { available: number; inbound: number }>();
    const launchIdxOf = (sku: (typeof skus)[number]) => {
      const i = dates.indexOf(demand[sku.sku]!.launch);
      return i >= 0 ? i : 0;
    };
    for (const l of Ls) {
      const rows: Array<Record<string, unknown>> = [];
      // half of the hijack-prone listings are hijacked right now, the rest had an episode in the past
      const hijackWindows: Array<[number, number]> = l.hijackProne ? [[rng.chance(0.5) ? rng.int(days - 10, days - 2) : rng.int(20, days - 30), 0]] : [];
      if (hijackWindows.length) hijackWindows[0]![1] = hijackWindows[0]![0] + rng.int(3, 15);
      const startIdx = launchIdxOf(l.sku);
      let stock = Math.ceil(l.base * (l.understock ? 30 : 45));
      let inbound = 0;
      let eta = -1;
      let rating = round2(rng.float(4.2, 4.7));
      let reviews = rng.int(5, 800);
      for (let d = 0; d < dates.length; d++) {
        const day = dates[d]!;
        const ramp = Math.min(1, (d - startIdx + 1) / 25);
        const seasonal = 1 + l.profile.seasonality * Math.cos((((dayOfYear(day) - (isCamping(l.sku) ? 200 : 340)) * 2 * Math.PI) / 365));
        const weekday = [1.1, 1.0, 0.95, 0.95, 1.0, 1.15, 1.2][new Date(`${day}T00:00:00Z`).getUTCDay()]!;
        const expected = d < startIdx ? 0 : l.base * Math.pow(1 + l.profile.trend, (d - startIdx) / 30) * seasonal * weekday * ramp * (l.isFbm ? 0.5 : 1);
        let units = expected > 0 ? poisson(rng, expected) : 0;
        if (!l.isFbm) {
          if (eta === d) {
            stock += inbound;
            inbound = 0;
            eta = -1;
          }
          if (stock <= 0) units = rng.chance(0.08) ? 1 : 0;
          stock = Math.max(0, stock - units);
          if (eta < 0 && stock + inbound < l.base * (l.understock ? 15 : 22)) {
            inbound = Math.ceil(l.base * (l.understock ? 22 : 40));
            eta = d + rng.int(14, 24);
          }
        }
        const demandUnits = Math.max(units, expected > 0 ? poisson(rng, expected * 0.4) : 0);
        const cvr = clamp(l.cvr * rng.normal(1, 0.08), 0.03, 0.3);
        const sessions = Math.round(demandUnits / cvr);
        const price = round2(l.price * (rng.chance(0.04) ? 0.85 : 1));
        const sales = round2(units * price);
        const adSales = round2(sales * l.profile.adShare * rng.float(0.8, 1.2));
        const adSpend = round2(adSales * clamp(l.acos * rng.normal(1, 0.15), 0.08, 0.9));
        const cpc = rng.float(0.55, 1.6) * (l.mp === 'JP' ? 120 : l.mp === 'UK' ? 0.8 : 1);
        const clicks = cpc > 0 ? Math.round(adSpend / cpc) : 0;
        const impressions = clicks > 0 ? Math.round(clicks / rng.float(0.003, 0.007)) : Math.round(rng.float(200, 800));
        const refunds = units > 0 && rng.chance(0.035) ? (units > 4 && rng.chance(0.3) ? 2 : 1) : 0;
        const hijacked = hijackWindows.some(([a, b]) => d >= a && d <= b);
        if (units > 0 && rng.chance(0.3)) reviews += rng.int(0, Math.max(1, Math.round(units * 0.06)));
        rating = round2(clamp(rating + rng.normal(0, 0.012), 3.5, 4.9));
        const bsr = units > 0 ? rng.int(Math.max(300, Math.round(5000 / (units + 1))), Math.round(9000 / (units + 1))) : rng.int(20000, 150000);
        rows.push({
          listing_id: l.id,
          date: day,
          sessions,
          page_views: Math.round(sessions * rng.float(1.1, 1.6)),
          units_ordered: units,
          sales_amount: sales,
          orders_count: Math.max(0, Math.round(units / rng.float(1.05, 1.35))),
          refunds,
          refund_amount: round2(refunds * price),
          ad_impressions: impressions,
          ad_clicks: clicks,
          ad_spend: adSpend,
          ad_sales: adSales,
          ad_orders: Math.round((units * l.profile.adShare) / 1.2),
          rating,
          reviews_count: reviews,
          bsr,
          price,
          buybox_pct: round2(hijacked ? rng.float(40, 85) : rng.float(96, 100)),
          fba_available: l.isFbm ? 0 : stock,
          fba_inbound: l.isFbm ? 0 : inbound,
          fbm_available: l.isFbm ? rng.int(20, 120) : 0,
          seller_count: hijacked ? rng.int(2, 4) : 1,
          hijacked: hijacked ? 1 : 0,
        });
        if (units > 0) {
          const arr = salesBySkuDay.get(l.sku.id) ?? [];
          arr.push({ day, units });
          salesBySkuDay.set(l.sku.id, arr);
        }
      }
      dailyByListing.set(l.id, rows);
      daily.push(...rows);
      if (!l.isFbm) finalStock.set(l.sku.id, { available: stock, inbound });
    }
    db.insertMany('listing_daily_stats', daily);
    // sync listing header fields with the last day of stats
    for (const l of Ls) {
      const last = dailyByListing.get(l.id)!.at(-1)!;
      db.update('listings', l.id, { rating: last.rating, reviews_count: last.reviews_count, bsr: last.bsr, price: last.price, seller_count: last.seller_count, buybox_pct: last.buybox_pct });
    }

    // ── 3. customers ─────────────────────────────────────────────────────
    const namePools: Record<string, [string[], string[], string[]]> = {
      US: [['James', 'Mary', 'Robert', 'Patricia', 'John', 'Jennifer', 'Michael', 'Linda', 'David', 'Elizabeth', 'William', 'Susan', 'Richard', 'Jessica', 'Joseph', 'Sarah', 'Thomas', 'Karen', 'Carlos', 'Emily', 'Ava', 'Liam', 'Noah', 'Olivia'], ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Wilson', 'Anderson', 'Taylor', 'Thomas', 'Moore', 'Martin', 'Lee', 'Clark', 'Lewis', 'Walker', 'Hall', 'Young'], ['gmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'aol.com']],
      UK: [['Oliver', 'Amelia', 'Harry', 'Isla', 'George', 'Emily', 'Charlie', 'Sophia', 'Thomas', 'Grace', 'Mohammed', 'Ada'], ['Smith', 'Jones', 'Taylor', 'Brown', 'Williams', 'Wilson', 'Johnson', 'Davies', 'Patel', 'Wright'], ['gmail.com', 'hotmail.co.uk', 'outlook.com']],
      DE: [['Lukas', 'Anna', 'Felix', 'Emma', 'Jonas', 'Hannah', 'Maximilian', 'Sophie', 'Paul', 'Marie', 'Leon', 'Lena'], ['Müller', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Meyer', 'Wagner', 'Becker', 'Hoffmann', 'Koch'], ['gmail.com', 'web.de', 'gmx.de', 't-online.de']],
      JP: [['Haruto', 'Yui', 'Sota', 'Hina', 'Ren', 'Sakura', 'Kaito', 'Aoi'], ['Tanaka', 'Suzuki', 'Takahashi', 'Watanabe', 'Sato', 'Yamamoto', 'Kobayashi'], ['gmail.com', 'yahoo.co.jp', 'docomo.ne.jp']],
      CA: [['James', 'Mary', 'Robert', 'Patricia', 'John', 'Jennifer', 'Michael', 'Linda', 'David', 'Elizabeth'], ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Tremblay', 'Gagnon', 'Miller', 'Davis', 'Wilson'], ['gmail.com', 'outlook.com', 'yahoo.ca']],
      AU: [['Jack', 'Charlotte', 'Oliver', 'Amelia', 'Liam', 'Isla', 'Noah', 'Mia'], ['Smith', 'Jones', 'Williams', 'Brown', 'Wilson', 'Taylor', 'Johnson'], ['gmail.com', 'bigpond.com', 'outlook.com']],
    };
    const cityPools: Record<string, Array<[string, string]>> = {
      US: [['New York', 'NY'], ['Los Angeles', 'CA'], ['Chicago', 'IL'], ['Houston', 'TX'], ['Phoenix', 'AZ'], ['Philadelphia', 'PA'], ['San Antonio', 'TX'], ['San Diego', 'CA'], ['Dallas', 'TX'], ['San Jose', 'CA'], ['Seattle', 'WA'], ['Miami', 'FL'], ['Atlanta', 'GA'], ['Denver', 'CO'], ['Boston', 'MA'], ['Newark', 'NJ']],
      UK: [['London', 'England'], ['Manchester', 'England'], ['Birmingham', 'England'], ['Leeds', 'England'], ['Glasgow', 'Scotland'], ['Liverpool', 'England'], ['Bristol', 'England'], ['Cardiff', 'Wales']],
      DE: [['Berlin', 'BE'], ['München', 'BY'], ['Hamburg', 'HH'], ['Köln', 'NW'], ['Frankfurt', 'HE'], ['Stuttgart', 'BW'], ['Düsseldorf', 'NW'], ['Leipzig', 'SN']],
      JP: [['東京', '東京都'], ['横浜', '神奈川県'], ['大阪', '大阪府'], ['名古屋', '愛知県'], ['札幌', '北海道'], ['福岡', '福岡県'], ['川崎', '神奈川県']],
      CA: [['Toronto', 'ON'], ['Montreal', 'QC'], ['Vancouver', 'BC'], ['Calgary', 'AB'], ['Ottawa', 'ON'], ['Edmonton', 'AB']],
      AU: [['Sydney', 'NSW'], ['Melbourne', 'VIC'], ['Brisbane', 'QLD'], ['Perth', 'WA'], ['Adelaide', 'SA'], ['Gold Coast', 'QLD']],
    };
    const mpCountry: Record<string, string> = { US: 'US', CA: 'CA', UK: 'GB', DE: 'DE', JP: 'JP', AU: 'AU' };
    const customerRows: Array<Record<string, unknown>> = [];
    const customerById = new Map<number, Record<string, unknown>>();
    const poolByStore = new Map<number, number[]>();
    let customerId = 1;
    for (const st of stores) {
      const mp = st.marketplace;
      const pool = namePools[mp] ?? namePools.US!;
      const cities = cityPools[mp] ?? cityPools.US!;
      const ids: number[] = [];
      const count = st.platform === 'amazon' ? 900 : 320;
      for (let i = 0; i < count; i++) {
        const first = rng.pick(pool[0]);
        const last = rng.pick(pool[1]);
        const [city, state] = rng.pick(cities);
        const row: Record<string, unknown> = { id: customerId++, store_id: st.id, buyer_id: `B${rng.string(14)}`, name: `${first} ${last}`, email: `${first}.${last}${rng.int(1, 999)}@${rng.pick(pool[2])}`.toLowerCase(), country: mpCountry[mp] ?? 'US', state, city, orders_count: 0, total_spent: 0, refunds_count: 0, feedback_score: rng.chance(0.05) ? round2(rng.float(2, 4)) : null, first_order_at: null, last_order_at: null, tags: [], is_business: rng.chance(0.04), notes: '' };
        ids.push(row.id as number);
        customerRows.push(row);
        customerById.set(row.id as number, row);
      }
      poolByStore.set(st.id, ids);
    }
    db.insertMany('customers', customerRows);

    // ── 4. orders ────────────────────────────────────────────────────────
    const orderRows: Array<Record<string, unknown>> = [];
    const itemRows: Array<Record<string, unknown>> = [];
    const custTotals = new Map<number, { orders: number; spent: number; refunds: number; first: string; last: string }>();
    const bump = (cid: number, amount: number, day: string, refund: boolean) => {
      const t = custTotals.get(cid) ?? { orders: 0, spent: 0, refunds: 0, first: day, last: day };
      t.orders++;
      t.spent += amount;
      if (refund) t.refunds++;
      if (day < t.first) t.first = day;
      if (day > t.last) t.last = day;
      custTotals.set(cid, t);
    };
    const street = () => `${rng.int(10, 9999)} ${rng.pick(['Main St', 'Oak Ave', 'Maple Rd', 'Cedar Ln', 'Pine Blvd', '2nd Ave', 'Hill Dr'])}`;
    const timeOf = (day: string) => `${day}T${String(rng.int(0, 23)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}Z`;
    const carrierFor = (mp: string) => rng.pick(mp === 'US' ? ['UPS', 'USPS', 'FedEx', 'OnTrac'] : mp === 'UK' ? ['Royal Mail', 'DPD', 'Evri'] : mp === 'JP' ? ['Yamato', 'Sagawa', 'Japan Post'] : ['DHL', 'DPD', 'Hermes']);
    let orderId = 1;
    const todayIdx = dates.length - 1;
    for (const l of Ls) {
      const pool = poolByStore.get(l.store.id)!;
      const mp = getMarketplace(l.mp)!;
      for (let d = 0; d < dates.length; d++) {
        const r = dailyByListing.get(l.id)![d]!;
        const units = r.units_ordered as number;
        if (units <= 0) continue;
        const day = r.date as string;
        const ageDays = todayIdx - d;
        const nOrders = Math.max(1, Math.round(units / rng.float(1.05, 1.3)));
        let left = units;
        for (let o = 0; o < nOrders && left > 0; o++) {
          const qty = o === nOrders - 1 ? left : Math.min(left, rng.weighted([1, 2, 3], (q) => (q === 1 ? 8 : q === 2 ? 2 : 1)));
          left -= qty;
          const isReturned = rng.chance(0.025) && ageDays > 10;
          const isCanceled = !isReturned && rng.chance(0.02);
          const status = isCanceled ? 'canceled' : isReturned ? 'returned' : l.isFbm ? fbmStatus(rng, ageDays) : ageDays < 2 && rng.chance(0.4) ? 'pending' : 'shipped';
          const cid = rng.pick(pool);
          const cust = customerById.get(cid)!;
          const prime = rng.chance(0.6);
          const shipping = l.isFbm && !prime && l.price * qty < 35 ? 4.99 : 0;
          const tax = l.store.currency === 'USD' && mp.taxRate === 0 ? round2(qty * l.price * rng.pick([0, 0, 0.06, 0.0725, 0.08])) : 0;
          const total = round2(qty * l.price + tax + shipping);
          const exception = status === 'awaiting_shipment' && ageDays >= 2 ? (rng.chance(0.5) ? 'late_ship' : null) : rng.chance(0.01) ? rng.pick(['address', 'undeliverable', 'payment']) : null;
          const shipped = status === 'shipped' || status === 'returned' || status === 'delivered';
          const id = orderId++;
          orderRows.push({
            id,
            store_id: l.store.id,
            platform: 'amazon',
            order_no: amazonOrderNo(rng),
            purchase_at: timeOf(day),
            purchase_date: day,
            status,
            fulfillment: l.isFbm ? 'FBM' : 'FBA',
            customer_id: cid,
            buyer_name: cust.name,
            buyer_email: cust.email,
            country: cust.country,
            state: cust.state,
            city: cust.city,
            address: street(),
            zip: String(rng.int(10000, 99999)),
            currency: l.store.currency,
            exchange_rate: round4(rateOf(l.store.currency) * rng.float(0.99, 1.01)),
            items_count: 1,
            qty,
            subtotal: round2(qty * l.price),
            shipping,
            tax,
            discount: 0,
            total,
            payment_method: rng.pick(['Credit Card', 'PayPal', 'Amazon Pay']),
            ship_service_level: rng.pick(['Standard', 'Standard', 'Expedited', 'Standard']),
            tracking_no: shipped ? trackingNo(rng) : null,
            carrier: shipped ? carrierFor(l.mp) : null,
            shipped_at: shipped ? `${addDays(day, rng.int(0, 2))}T${String(rng.int(6, 20)).padStart(2, '0')}:00:00Z` : null,
            delivery_date: shipped ? addDays(day, rng.int(2, 6)) : null,
            estimated_ship_date: addDays(day, 1),
            is_business: cust.is_business ? 1 : 0,
            is_prime: prime ? 1 : 0,
            exception,
            return_status: isReturned ? 'returned' : null,
            platform_status: l.isFbm ? status : null,
            shipping_method: l.isFbm && shipped ? rng.pick(['UPS Ground', 'USPS Priority', 'FedEx Home Delivery']) : null,
            label_printed: l.isFbm && shipped ? 1 : 0,
            last_update: timeOf(day),
          });
          itemRows.push({
            order_id: id,
            store_id: l.store.id,
            listing_id: l.id,
            sku_id: l.sku.id,
            asin: asinBySku[l.sku.sku],
            msku: l.sku.sku,
            title: l.title,
            image: `/img/products/${l.sku.spu}.svg`,
            qty,
            price: l.price,
            tax,
            shipping,
            discount: 0,
            total,
            unit_cost_cny: l.sku.unit_cost,
            first_leg_cny: l.sku.first_leg_cost,
            commission: estimateReferralFee(qty * l.price, categoryKeyOf[l.sku.category_id]),
            fba_fee: l.isFbm ? 0 : round2(estimateFbaFee({ weightGrams: l.sku.weight_g * qty, lengthCm: l.sku.length_cm, widthCm: l.sku.width_cm, heightCm: l.sku.height_cm }, l.price, l.mp) * qty),
            refund_qty: isReturned ? qty : 0,
            condition: 'new',
          });
          bump(cid, total * rateOf(l.store.currency), day, isReturned);
        }
      }
    }
    // multi-platform FBM / semi-managed orders (Temu / TikTok / Shopify)
    const mpStores = stores.filter((s) => s.platform !== 'amazon');
    const mpSkus = skus.filter((s) => s.spu !== 'SH-TL01' && s.spu !== 'TN-TN01');
    for (const st of mpStores) {
      const pool = poolByStore.get(st.id)!;
      const perDay = st.platform === 'shopify' ? 4 : st.platform === 'temu' ? 7 : 5;
      const rate = rateOf(st.currency);
      for (let d = 0; d < dates.length; d++) {
        const day = dates[d]!;
        const ageDays = todayIdx - d;
        const n = poisson(rng, perDay * (1 + d / dates.length * 0.3));
        for (let i = 0; i < n; i++) {
          const cid = rng.pick(pool);
          const cust = customerById.get(cid)!;
          const sku = rng.pick(mpSkus);
          const qty = rng.weighted([1, 2, 3], (v) => (v === 1 ? 7 : v === 2 ? 2 : 1));
          const price = nicePrice(demand[sku.sku]!.price * (st.platform === 'temu' ? 0.8 : st.platform === 'shopify' ? 1.1 : 0.95), st.currency);
          const shipping = st.platform === 'shopify' && price * qty < 50 ? 5.99 : 0;
          const total = round2(price * qty + shipping);
          const status = multiPlatformStatus(rng, ageDays);
          const shipped = ['shipping', 'shipped', 'delivered'].includes(status);
          const id = orderId++;
          orderRows.push({
            id,
            store_id: st.id,
            platform: st.platform,
            order_no: `${st.platform.toUpperCase().slice(0, 4)}-${day.replace(/-/g, '')}-${String(id).padStart(6, '0')}`,
            purchase_at: timeOf(day),
            purchase_date: day,
            status,
            fulfillment: st.platform === 'temu' ? 'SEMI' : 'FBM',
            customer_id: cid,
            buyer_name: cust.name,
            buyer_email: cust.email,
            country: 'US',
            state: cust.state,
            city: cust.city,
            address: street(),
            zip: String(rng.int(10000, 99999)),
            currency: st.currency,
            exchange_rate: round4(rate * 0.995),
            items_count: 1,
            qty,
            subtotal: round2(price * qty),
            shipping,
            tax: 0,
            discount: 0,
            total,
            payment_method: st.platform === 'shopify' ? 'Credit Card' : st.platform === 'tiktok' ? 'TikTok Pay' : 'Temu Pay',
            ship_service_level: 'Standard',
            tracking_no: shipped ? trackingNo(rng) : null,
            carrier: shipped ? rng.pick(['云途', '燕文', '4PX', 'UBI']) : null,
            shipped_at: shipped ? `${addDays(day, 2)}T10:00:00Z` : null,
            delivery_date: status === 'delivered' ? addDays(day, rng.int(6, 14)) : null,
            estimated_ship_date: addDays(day, 2),
            is_business: 0,
            is_prime: 0,
            exception: status === 'logistics_exception' ? 'logistics' : status === 'awaiting_shipment' && ageDays >= 2 ? 'late_ship' : null,
            platform_status: status,
            warehouse_id: null,
            shipping_method: shipped ? rng.pick(['云途经济小包', '燕文专线', '4PX 标准小包']) : null,
            logistics_order_no: shipped || status === 'awaiting_label' ? `LG${rng.int(100000000, 999999999)}` : null,
            label_printed: shipped ? 1 : 0,
            last_update: `${day}T23:00:00Z`,
          });
          itemRows.push({ order_id: id, store_id: st.id, listing_id: null, sku_id: sku.id, asin: null, msku: sku.sku, title: String(sku.product_name), image: `/img/products/${sku.spu}.svg`, qty, price, tax: 0, shipping, discount: 0, total, unit_cost_cny: sku.unit_cost, first_leg_cny: sku.first_leg_cost, commission: round2(price * qty * (st.platform === 'temu' ? 0.05 : st.platform === 'shopify' ? 0.029 : 0.06)), fba_fee: 0, refund_qty: 0, condition: 'new' });
          bump(cid, total * rate, day, false);
        }
      }
    }
    db.insertMany('orders', orderRows);
    db.insertMany('order_items', itemRows);
    const customerUpdates: Array<Record<string, unknown>> = [];
    for (const [cid, t] of custTotals) customerUpdates.push({ id: cid, orders_count: t.orders, total_spent: round2(t.spent), refunds_count: t.refunds, first_order_at: t.first, last_order_at: t.last });
    for (const cu of customerUpdates) db.run('UPDATE customers SET orders_count = ?, total_spent = ?, refunds_count = ?, first_order_at = ?, last_order_at = ? WHERE id = ?', cu.orders_count, cu.total_spent, cu.refunds_count, cu.first_order_at, cu.last_order_at, cu.id);

    // ── 5. promotions / removal orders / operations logs ─────────────────
    const promotions: Array<Record<string, unknown>> = [];
    const activeListings = Ls.filter((l) => l.store.code === 'US-FLAG');
    for (let i = 0; i < 26; i++) {
      const l = rng.pick(activeListings);
      const type = rng.pick(['deal', 'coupon', 'promo_code', 'prime_exclusive', 'bogo']);
      const start = addDays(today, rng.int(-50, 20));
      const end = addDays(start, rng.int(3, 21));
      const status = start > today ? 'scheduled' : end < today ? 'ended' : rng.chance(0.9) ? 'active' : 'cancelled';
      promotions.push({ store_id: l.store.id, listing_id: l.id, asin: asinBySku[l.sku.sku], type, name: `${PROMO_NAMES[type]} · ${l.sku.spu}`, start_date: start, end_date: end, discount_type: rng.chance(0.7) ? 'percent' : 'amount', discount_value: rng.chance(0.7) ? rng.pick([5, 10, 15, 20, 25]) : rng.pick([1, 2, 3, 5]), claim_count: status === 'scheduled' ? 0 : rng.int(3, 260), budget: type === 'deal' ? rng.pick([500, 1000, 2000]) : null, status, sales_amount: status === 'scheduled' ? 0 : round2(rng.float(120, 4200)), notes: '' });
    }
    db.insertMany('promotions', promotions);

    const removal: Array<Record<string, unknown>> = [];
    const removalTypes = ['return', 'disposal', 'liquidate'];
    for (let i = 0; i < 14; i++) {
      const l = rng.pick(Ls.filter((x) => !x.isFbm));
      const type = rng.pick(removalTypes);
      const request = addDays(today, rng.int(-40, -1));
      const status = rng.weighted(['requested', 'processing', 'shipped', 'completed'], (s) => (s === 'completed' ? 5 : 1));
      removal.push({ store_id: l.store.id, removal_no: `RM-${String(i + 1).padStart(5, '0')}`, type, status, items: [{ msku: l.sku.sku, asin: asinBySku[l.sku.sku], qty: rng.int(1, 40) }], reason: rng.pick(['滞销', '库龄过长', '长期仓储费过高', '退回检查', '清仓']), address: type === 'disposal' ? null : '深圳市南山区科技园星海仓', tracking_no: ['shipped', 'completed'].includes(status) ? trackingNo(rng) : null, cost: round2(rng.float(0.5, 3.2) * rng.int(1, 40)), request_date: request, completion_date: status === 'completed' ? addDays(request, rng.int(10, 30)) : null });
    }
    db.insertMany('removal_orders', removal);

    const opsUsers = db.all<{ id: number }>("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'operations'").map((u) => u.id);
    const logs: Array<Record<string, unknown>> = [];
    const logTemplates: Record<string, string[]> = {
      price: ['售价由 $%s 调整为 $%s', '参加 Prime 专享折扣 10%%', '竞品降价，同步调价 5%%'],
      ad: ['开启 SP 自动广告，预算 $%s', '否定词新增 12 个', '主推关键词出价上调至 $%s'],
      stock: ['创建 FBA 补货计划 %s 件', '货件已签收，库存恢复', 'Listing 因断货销量下滑'],
      promotion: ['提报 LD 秒杀', '设置 Coupon 15%%', '买一赠一活动开始'],
      listing: ['优化五点描述', '更换主图', '补充 A+ 页面'],
      note: ['关注本周转化率变化', '竞品上新，持续观察', '差评回复已完成'],
    };
    for (let i = 0; i < 90; i++) {
      const l = rng.pick(activeListings);
      const type = rng.pick(Object.keys(logTemplates));
      logs.push({ listing_id: l.id, date: addDays(today, rng.int(-60, 0)), type, content: rng.pick(logTemplates[type]!).replace('%s', String(rng.float(5, 50, 2))).replace('%s', String(rng.int(100, 800))), images: [], author_id: rng.pick(opsUsers), auto: ['price', 'ad', 'stock'].includes(type) && rng.chance(0.6) });
    }
    db.insertMany('operations_logs', logs);

    // ── hand-off to other seeds ──────────────────────────────────────────
    ctx.shared.listings = db.all('SELECT l.*, s.sku, s.spu, s.unit_cost, s.first_leg_cost, s.weight_g, s.length_cm, s.width_cm, s.height_cm, p.category_id, p.owner_id AS product_owner_id FROM listings l JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id ORDER BY l.id');
    ctx.shared.daily = daily;
    ctx.shared.salesBySkuDay = salesBySkuDay;
    ctx.shared.finalStock = finalStock;
    ctx.shared.asinBySku = asinBySku;
    ctx.shared.orderCount = orderRows.length;
    ctx.shared.fbmOrderCount = db.count('orders', [{ or: [{ field: 'fulfillment', value: 'FBM' }, { field: 'fulfillment', value: 'SEMI' }] }]);
  },
};

const PROMO_NAMES: Record<string, string> = { deal: 'LD 秒杀', coupon: '优惠券', promo_code: '促销码', prime_exclusive: 'Prime 专享折扣', bogo: '买一赠一' };

function poisson(rng: { next(): number }, lambda: number): number {
  if (lambda <= 0) return 0;
  if (lambda > 30) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * (rng.next() + rng.next() + rng.next() - 1.5) * 1.4));
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng.next();
  } while (p > L);
  return k - 1;
}
function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}
function dayOfYear(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  return Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000);
}
function nicePrice(v: number, currency: string): number {
  if (currency === 'JPY') return Math.round(v / 10) * 10 - 1;
  return Math.round(v) - 0.01;
}
function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}
function fakeAsin(rng: { int(a: number, b: number): number }): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';
  let s = 'B0';
  for (let i = 0; i < 8; i++) s += chars[rng.int(0, chars.length - 1)];
  return s;
}
function amazonOrderNo(rng: { int(a: number, b: number): number }): string {
  return `${rng.int(100, 999)}-${rng.int(1000000, 9999999)}-${rng.int(1000000, 9999999)}`;
}
function trackingNo(rng: { int(a: number, b: number): number; string(n: number): string }): string {
  return `${rng.string(2)}${rng.int(100000000, 999999999)}${rng.string(2)}`;
}
function fbmStatus(rng: { chance(p: number): boolean; pick<T>(a: readonly T[]): T }, ageDays: number): string {
  if (ageDays >= 6) return rng.chance(0.9) ? 'delivered' : 'shipped';
  if (ageDays >= 3) return rng.chance(0.75) ? 'shipped' : 'shipping';
  if (ageDays === 2) return rng.pick(['shipped', 'shipping', 'awaiting_label']);
  return rng.pick(['awaiting_shipment', 'awaiting_label', 'awaiting_shipment', 'awaiting_logistics']);
}
function multiPlatformStatus(rng: { chance(p: number): boolean; pick<T>(a: readonly T[]): T }, ageDays: number): string {
  if (ageDays >= 12) return rng.chance(0.95) ? 'delivered' : 'cancelled';
  if (ageDays >= 4) return rng.pick(['delivered', 'shipped', 'shipping', 'shipped']);
  if (ageDays === 3) return rng.pick(['shipped', 'shipping', 'awaiting_label']);
  if (ageDays === 2) return rng.pick(['shipping', 'awaiting_label', 'awaiting_logistics', 'awaiting_shipment']);
  return rng.pick(['awaiting_shipment', 'awaiting_shipment', 'pending', 'unpaid', 'awaiting_logistics', rng.chance(0.15) ? 'logistics_exception' : 'awaiting_shipment']);
}

export default seed;
