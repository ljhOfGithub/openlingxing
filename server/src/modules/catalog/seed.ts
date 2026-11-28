import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { referralFeeRate } from '../../../../shared/fees.ts';

/**
 * 分类、品牌、产品(SPU)、SKU、新品开发项目、1688 配对.
 * Produces the shared catalog used by every other seed:
 *   ctx.shared.skus   – full sku rows incl. dims / costs / category key / demand level
 *   ctx.shared.products
 *   ctx.shared.demand – per-SKU demand profile { baseUnitsPerDayPerStore, trend, seasonality, adShare }
 */
const seed: SeedDef = {
  order: 20,
  description: '产品：分类 / 品牌 / SPU / SKU',
  ensure(db) {
    const defaults: Array<[string, string, number, string | null]> = [
      ['家居厨房', 'home', 1, null],
      ['户外运动', 'outdoors', 2, null],
      ['宠物用品', 'pet', 3, null],
      ['办公文具', 'office', 4, null],
      ['电子配件', 'electronics', 5, null],
      ['玩具', 'toys', 6, null],
      ['美妆个护', 'beauty', 7, null],
      ['母婴', 'baby', 8, null],
      ['五金工具', 'tools', 9, null],
    ];
    for (const [name, key, sort, parent] of defaults) {
      if (!db.get('SELECT id FROM categories WHERE name = ?', name)) db.insert('categories', { name, key, sort, parent_id: parent, commission_rate: referralFeeRate(key), status: 'active' });
    }
  },
  run(ctx) {
    const { db, rng, today } = ctx;
    const cat = (key: string) => db.get<{ id: number }>('SELECT id FROM categories WHERE key = ?', key)!.id;
    const user = (name: string) => db.get<{ id: number }>('SELECT id FROM users WHERE name = ?', name)!.id;

    // ── categories (2nd level) & brands ─────────────────────────────────
    const sub: Array<[string, string, string]> = [
      ['厨房用具', 'kitchen', 'home'],
      ['收纳整理', 'storage', 'home'],
      ['露营装备', 'camping', 'outdoors'],
      ['健身器材', 'fitness', 'outdoors'],
      ['猫用品', 'cat', 'pet'],
      ['狗用品', 'dog', 'pet'],
    ];
    const subId: Record<string, number> = {};
    for (const [name, key, parent] of sub) {
      const row = db.insert<{ id: number }>('categories', { name, key, parent_id: cat(parent), sort: 1, commission_rate: referralFeeRate(key === 'fitness' ? 'sports' : key === 'camping' ? 'outdoors' : key === 'kitchen' ? 'kitchen' : parent) });
      subId[key] = row.id;
    }
    const brands = [
      { name: '星海 StarHai', name_en: 'StarHai', website: 'https://www.example.com/starhai' },
      { name: 'TrailNest', name_en: 'TrailNest', website: 'https://www.example.com/trailnest' },
      { name: 'CozyNest', name_en: 'CozyNest', website: 'https://www.example.com/cozynest' },
      { name: 'VoltFox', name_en: 'VoltFox', website: 'https://www.example.com/voltfox' },
    ];
    const brandId: Record<string, number> = {};
    for (const b of brands) brandId[b.name_en] = db.insert<{ id: number }>('brands', { ...b, status: 'active' }).id;

    // ── catalog ──────────────────────────────────────────────────────────
    interface Spec {
      spu: string;
      name: string;
      nameEn: string;
      cat: string;
      brand: string;
      variants: string[];
      attr: string;
      weight: number;
      dims: [number, number, number];
      cost: number;
      price: number;
      developer: string;
      tags: string[];
      demand: number; // base units/day on the flagship store
      trend: number; // monthly growth
      launchMonthsAgo: number;
      moq?: number;
      lead?: number;
    }
    const spec: Spec[] = [
      { spu: 'SH-CK01', name: '便携折叠水杯 350ml', nameEn: 'Collapsible Travel Cup 350ml', cat: 'kitchen', brand: 'StarHai', variants: ['海蓝', '樱花粉', '薄荷绿', '石墨黑'], attr: 'color', weight: 120, dims: [9, 9, 11], cost: 6.8, price: 9.99, developer: '张晓', tags: ['爆款'], demand: 7.2, trend: 0.04, launchMonthsAgo: 14 },
      { spu: 'SH-TR01', name: '旅行收纳套装 5 件套', nameEn: 'Travel Organizer Set 5-Pack', cat: 'storage', brand: 'StarHai', variants: ['浅灰', '藏青', '橄榄绿'], attr: 'color', weight: 420, dims: [28, 20, 6], cost: 18, price: 16.99, developer: '张晓', tags: ['爆款', '季节性'], demand: 4.8, trend: 0.02, launchMonthsAgo: 18 },
      { spu: 'SH-KM01', name: '硅胶厨具套装 5 件套', nameEn: 'Silicone Kitchen Utensil Set 5-Piece', cat: 'kitchen', brand: 'StarHai', variants: ['米白', '石墨灰'], attr: 'color', weight: 520, dims: [32, 12, 6], cost: 22, price: 19.99, developer: '张晓', tags: [], demand: 3.1, trend: 0.0, launchMonthsAgo: 22 },
      { spu: 'SH-KM02', name: '双层保温饭盒 1.5L', nameEn: 'Insulated Lunch Box 1.5L', cat: 'kitchen', brand: 'StarHai', variants: ['奶油白', '抹茶绿', '莓果红'], attr: 'color', weight: 680, dims: [21, 16, 10], cost: 28, price: 24.99, developer: '李婷', tags: ['新品'], demand: 2.6, trend: 0.09, launchMonthsAgo: 4 },
      { spu: 'SH-PM01', name: '宠物自动饮水机 2L', nameEn: 'Pet Water Fountain 2L', cat: 'cat', brand: 'CozyNest', variants: ['白色', '灰色'], attr: 'color', weight: 760, dims: [20, 18, 16], cost: 42, price: 29.99, developer: '李婷', tags: ['爆款'], demand: 3.9, trend: 0.03, launchMonthsAgo: 16 },
      { spu: 'SH-PM02', name: '瓦楞纸猫抓板 3 合 1', nameEn: 'Cardboard Cat Scratcher 3-in-1', cat: 'cat', brand: 'CozyNest', variants: ['原色', '灰色'], attr: 'color', weight: 900, dims: [40, 25, 6], cost: 15, price: 14.99, developer: '李婷', tags: ['清仓'], demand: 1.4, trend: -0.05, launchMonthsAgo: 26 },
      { spu: 'SH-PM03', name: '宠物自清洁梳', nameEn: 'Self-Cleaning Pet Brush', cat: 'dog', brand: 'CozyNest', variants: ['蓝色', '粉色', '绿色'], attr: 'color', weight: 110, dims: [18, 8, 6], cost: 5.5, price: 8.99, developer: '李婷', tags: [], demand: 5.4, trend: 0.01, launchMonthsAgo: 20 },
      { spu: 'TN-CN01', name: '轻量折叠露营椅', nameEn: 'Lightweight Camping Chair', cat: 'camping', brand: 'TrailNest', variants: ['军绿', '炭黑'], attr: 'color', weight: 1150, dims: [45, 12, 12], cost: 58, price: 39.99, developer: '李婷', tags: ['季节性', '高客单'], demand: 2.2, trend: 0.06, launchMonthsAgo: 12 },
      { spu: 'TN-TN01', name: '双人轻量帐篷', nameEn: '2-Person Ultralight Tent', cat: 'camping', brand: 'TrailNest', variants: ['橙色', '蓝色'], attr: 'color', weight: 1900, dims: [50, 18, 18], cost: 165, price: 89.99, developer: '李婷', tags: ['高客单'], demand: 0.9, trend: 0.05, launchMonthsAgo: 10 },
      { spu: 'TN-SL01', name: '充气露营睡垫', nameEn: 'Inflatable Camping Sleeping Pad', cat: 'camping', brand: 'TrailNest', variants: ['深绿', '黑色'], attr: 'color', weight: 820, dims: [28, 14, 12], cost: 78, price: 49.99, developer: '李婷', tags: ['季节性'], demand: 1.3, trend: 0.03, launchMonthsAgo: 11 },
      { spu: 'SH-YG01', name: 'TPE 瑜伽垫 6mm', nameEn: 'TPE Yoga Mat 6mm', cat: 'fitness', brand: 'StarHai', variants: ['紫色', '蓝色', '粉色', '灰色'], attr: 'color', weight: 1000, dims: [63, 13, 13], cost: 26, price: 21.99, developer: '张晓', tags: ['爆款'], demand: 3.4, trend: 0.02, launchMonthsAgo: 19 },
      { spu: 'SH-YG02', name: '瑜伽砖伸展带套装', nameEn: 'Yoga Block & Strap Set', cat: 'fitness', brand: 'StarHai', variants: ['紫色', '蓝色', '黑色'], attr: 'color', weight: 350, dims: [23, 15, 12], cost: 12, price: 12.99, developer: '张晓', tags: [], demand: 2.8, trend: 0.0, launchMonthsAgo: 17 },
      { spu: 'SH-OF01', name: '人体工学笔记本支架', nameEn: 'Ergonomic Laptop Stand', cat: 'office', brand: 'StarHai', variants: ['银色', '黑色'], attr: 'color', weight: 380, dims: [26, 22, 4], cost: 32, price: 22.99, developer: '张晓', tags: [], demand: 2.0, trend: 0.01, launchMonthsAgo: 15 },
      { spu: 'SH-OF02', name: '桌面理线收纳盒', nameEn: 'Desk Cable Management Box', cat: 'office', brand: 'StarHai', variants: ['白色', '黑色', '木纹'], attr: 'color', weight: 240, dims: [22, 12, 8], cost: 9, price: 11.99, developer: '张晓', tags: [], demand: 3.6, trend: -0.01, launchMonthsAgo: 24 },
      { spu: 'SH-EA01', name: '磁吸无线充电宝 10000mAh', nameEn: 'Magnetic Wireless Power Bank 10000mAh', cat: 'electronics', brand: 'VoltFox', variants: ['黑色', '白色', '紫色'], attr: 'color', weight: 260, dims: [11, 7, 2], cost: 68, price: 29.99, developer: '张晓', tags: ['新品', '高客单'], demand: 4.1, trend: 0.12, launchMonthsAgo: 3 },
      { spu: 'SH-EA02', name: '三合一编织数据线 1.5m', nameEn: '3-in-1 Braided Cable 1.5m', cat: 'electronics', brand: 'VoltFox', variants: ['黑色', '红色', '绿色', '蓝色'], attr: 'color', weight: 45, dims: [16, 8, 2], cost: 7.2, price: 9.99, developer: '张晓', tags: ['爆款'], demand: 8.6, trend: 0.05, launchMonthsAgo: 21 },
      { spu: 'SH-TY01', name: '儿童 STEM 积木套装 120 件', nameEn: 'Kids STEM Building Blocks 120 pcs', cat: 'toys', brand: 'StarHai', variants: ['经典款', '太空款'], attr: 'edition', weight: 850, dims: [30, 22, 8], cost: 45, price: 34.99, developer: '李婷', tags: ['季节性'], demand: 1.8, trend: 0.08, launchMonthsAgo: 9 },
      { spu: 'SH-BB01', name: '婴儿硅胶围兜 4 件装', nameEn: 'Baby Silicone Bibs 4-Pack', cat: 'baby', brand: 'CozyNest', variants: ['马卡龙色', '大地色'], attr: 'color', weight: 260, dims: [24, 18, 4], cost: 14, price: 13.99, developer: '李婷', tags: [], demand: 2.3, trend: 0.02, launchMonthsAgo: 13 },
      { spu: 'SH-BE01', name: '化妆刷套装 12 支', nameEn: 'Makeup Brush Set 12-Piece', cat: 'beauty', brand: 'CozyNest', variants: ['黑色', '香槟金'], attr: 'color', weight: 310, dims: [22, 10, 4], cost: 24, price: 16.99, developer: '李婷', tags: ['新品'], demand: 1.6, trend: 0.1, launchMonthsAgo: 2 },
      { spu: 'SH-TL01', name: '家用多功能工具箱 48 件', nameEn: 'Home Tool Kit 48-Piece', cat: 'tools', brand: 'StarHai', variants: ['标准款'], attr: 'edition', weight: 2200, dims: [40, 30, 10], cost: 85, price: 42.99, developer: '张晓', tags: ['清仓'], demand: 0.7, trend: -0.04, launchMonthsAgo: 28 },
    ];

    const colorCodes: Record<string, string> = { 海蓝: 'BL', 樱花粉: 'PK', 薄荷绿: 'GR', 石墨黑: 'BK', 浅灰: 'GY', 藏青: 'NV', 橄榄绿: 'OL', 米白: 'CW', 石墨灰: 'DG', 奶油白: 'IW', 抹茶绿: 'MG', 莓果红: 'RD', 白色: 'WH', 灰色: 'GY', 原色: 'KT', 蓝色: 'BL', 粉色: 'PK', 绿色: 'GN', 军绿: 'AR', 炭黑: 'CB', 橙色: 'OR', 深绿: 'FG', 黑色: 'BK', 紫色: 'PU', 木纹: 'WD', 红色: 'RD', 经典款: 'CL', 太空款: 'SP', 马卡龙色: 'MC', 大地色: 'ET', 香槟金: 'CG', 银色: 'SV', 标准款: 'STD' };
    const tagId = (name: string) => db.get<{ id: number }>('SELECT id FROM tags WHERE name = ?', name)?.id;
    const skus: Array<Record<string, unknown>> = [];
    const products: Array<Record<string, unknown>> = [];
    const demand: Record<string, { base: number; trend: number; seasonality: number; adShare: number; price: number; launch: string }> = {};
    let skuSeq = 1;
    let comboId = 0;

    for (const p of spec) {
      const launch = addMonths(today, -p.launchMonthsAgo);
      const productId = db.insert<{ id: number }>('products', {
        spu: p.spu,
        name: p.name,
        name_en: p.nameEn,
        category_id: subId[p.cat] ?? cat(p.cat),
        brand_id: brandId[p.brand],
        developer_id: user(p.developer),
        owner_id: user(p.developer),
        status: p.launchMonthsAgo <= 4 ? 'development' : 'active',
        cost_price: p.cost,
        tag_ids: p.tags.map(tagId).filter(Boolean),
        images: [`/img/products/${p.spu}.svg`],
        main_image: `/img/products/${p.spu}.svg`,
        description: `${p.nameEn} – 自有品牌，食品级/环保材料，支持 FBA 与自发货。`,
        hs_code: `9${rng.int(100, 999)}${rng.int(10, 99)}.${rng.int(10, 99)}`,
        declared_value: Math.round(p.cost * 0.85 * 100) / 100,
        launch_date: launch,
      }).id;
      products.push(db.findById('products', productId)!);
      p.variants.forEach((v, vi) => {
        const code = colorCodes[v] ?? `V${vi + 1}`;
        const skuCode = `${p.spu}-${code}`;
        const skuId = skuSeq++;
        // demand is split across variants with a skewed distribution (first variant sells best)
        const share = vi === 0 ? 0.42 : vi === 1 ? 0.26 : vi === 2 ? 0.18 : 0.14 / Math.max(1, p.variants.length - 3);
        const seasonality = p.tags.includes('季节性') ? 0.35 : p.tags.includes('新品') ? 0.15 : 0.08;
        skus.push({
          id: skuId,
          sku: skuCode,
          spu: p.spu,
          product_id: productId,
          name: `${p.name} ${v}`,
          attributes: { [p.attr]: v },
          barcode: `69${String(rng.int(100000000, 999999999))}${String(rng.int(0, 99)).padStart(2, '0')}`,
          weight_g: p.weight + rng.int(-10, 30),
          length_cm: p.dims[0],
          width_cm: p.dims[1],
          height_cm: p.dims[2],
          unit_cost: p.cost,
          first_leg_cost: Math.round(p.weight * 0.001 * rng.float(28, 42) * 100) / 100,
          other_cost: Math.round(p.cost * 0.03 * 100) / 100,
          status: 'active',
          is_combo: 0,
          combo_items: [],
          min_order_qty: p.moq ?? rng.pick([100, 200, 500]),
          order_multiple: rng.pick([1, 10, 20, 50]),
          lead_time_days: p.lead ?? rng.pick([12, 15, 18, 22, 25]),
          safety_stock_days: rng.pick([10, 15, 20]),
          target_cover_days: rng.pick([35, 45, 60]),
        });
        demand[skuCode] = { base: p.demand * share, trend: p.trend, seasonality, adShare: rng.float(0.25, 0.6, 2), price: p.price, launch };
      });
    }
    db.insertMany('skus', skus);
    const idBySku = Object.fromEntries(db.all<{ id: number; sku: string }>('SELECT id, sku FROM skus').map((r) => [r.sku, r.id]));

    // a combo product (组合装) built from two existing SKUs
    const cupSku = skus.find((s) => s.sku === 'SH-CK01-BL')!;
    const brushSku = skus.find((s) => s.spu === 'SH-PM03')!;
    const comboProduct = db.insert<{ id: number }>('products', { spu: 'SH-CB01', name: '户外遛宠套装（水杯+宠物梳）', name_en: 'Outdoor Pet Walking Combo', category_id: cat('pet'), brand_id: brandId.CozyNest, developer_id: user('李婷'), owner_id: user('李婷'), status: 'active', cost_price: 12.3, tag_ids: [], images: [], is_combo: true, launch_date: addMonths(today, -6) });
    const comboSku = db.insert<{ id: number }>('skus', { sku: 'SH-CB01-SET', spu: 'SH-CB01', product_id: comboProduct.id, name: '户外遛宠套装', attributes: { set: '水杯+宠物梳' }, barcode: '6900000000001', weight_g: 260, length_cm: 22, width_cm: 12, height_cm: 8, unit_cost: 12.3, first_leg_cost: 2.1, other_cost: 0.4, status: 'active', is_combo: true, combo_items: [{ sku_id: idBySku[cupSku.sku as string]!, sku: cupSku.sku, qty: 1 }, { sku_id: idBySku[brushSku.sku as string]!, sku: brushSku.sku, qty: 1 }], min_order_qty: 1, order_multiple: 1, lead_time_days: 3, safety_stock_days: 10, target_cover_days: 30 });
    comboId = comboSku.id;
    demand['SH-CB01-SET'] = { base: 0.9, trend: 0.02, seasonality: 0.1, adShare: 0.3, price: 15.99, launch: addMonths(today, -6) };

    // 1688 links for most SKUs (primary), some unmatched so the matching page has work to do
    const links: Record<string, unknown>[] = [];
    for (const s of skus) {
      if (rng.chance(0.12)) continue;
      links.push({ sku_id: idBySku[s.sku as string]!, supplier_id: null, source: rng.weighted(['1688', 'taobao', 'factory'], (x) => (x === '1688' ? 7 : x === 'factory' ? 2 : 1)), external_id: String(rng.int(100000000000, 999999999999)), external_url: `https://detail.1688.com/offer/${rng.int(100000000000, 999999999999)}.html`, external_title: `${String(s.name)} 工厂直供 跨境专供 支持定制`, price: Math.round(Number(s.unit_cost) * rng.float(0.95, 1.03) * 100) / 100, currency: 'CNY', moq: s.min_order_qty, is_primary: true, status: 'active', last_synced_at: `${today}T02:10:00.000Z` });
    }
    db.insertMany('supplier_links', links);

    // ── product development pipeline ─────────────────────────────────────
    const devs: Array<[string, string, string, string, number, number, number]> = [
      ['折叠太阳能充电板 40W', 'research', 'high', '李婷', 59.99, 120, 2200],
      ['宠物智能喂食器 4L', 'sample', 'high', '李婷', 49.99, 95, 1300],
      ['露营车折叠推车', 'idea', 'medium', '李婷', 69.99, 180, 2800],
      ['站立式升降桌增高架', 'pricing', 'medium', '张晓', 119.99, 320, 4800],
      ['儿童保温杯 400ml', 'launch', 'high', '张晓', 18.99, 38, 520],
      ['可重复使用保鲜袋 10 件套', 'sample', 'low', '张晓', 12.99, 22, 260],
      ['桌面无线充电台灯', 'idea', 'medium', '张晓', 34.99, 78, 620],
      ['户外防水收纳袋 3 件套', 'archived', 'low', '李婷', 15.99, 30, 380],
    ];
    const milestonesFor = (status: string) => {
      const all = [
        { key: 'idea', label: '选品立项', done: true, date: addMonths(today, -4) },
        { key: 'research', label: '市场调研', done: ['research', 'sample', 'pricing', 'launch'].includes(status), date: addMonths(today, -3) },
        { key: 'sample', label: '打样测评', done: ['sample', 'pricing', 'launch'].includes(status), date: addMonths(today, -2) },
        { key: 'pricing', label: '定价核算', done: ['pricing', 'launch'].includes(status), date: addMonths(today, -1) },
        { key: 'launch', label: '上架开售', done: status === 'launch', date: addMonths(today, -0.5) },
      ];
      return all;
    };
    for (const [title, status, priority, owner, price, cost, monthly] of devs) {
      const margin = (price * 7.1 - cost - price * 7.1 * 0.15 - 3.5 * 7.1) / (price * 7.1);
      db.insert('product_developments', {
        title,
        status,
        priority,
        owner_id: user(owner),
        category_id: cat('camping'),
        target_marketplaces: ['US', 'DE', 'UK'],
        target_price: price,
        estimated_cost: cost,
        expected_margin: Math.round(margin * 1000) / 1000,
        expected_monthly_units: monthly,
        launch_date: status === 'launch' ? addDays(today, -20) : addDays(today, rng.int(20, 120)),
        source_url: `https://www.example.com/sourcing/${title.replace(/\s+/g, '-')}`,
        competitor_asins: [fakeAsin(rng), fakeAsin(rng), fakeAsin(rng)],
        milestones: milestonesFor(status),
        score: rng.float(55, 92, 1),
        notes: `${title}：竞品均价 $${price}，目标毛利率 ${Math.round(margin * 100)}%。`,
      });
    }

    ctx.shared.products = db.all('SELECT * FROM products ORDER BY id');
    ctx.shared.skus = db.all('SELECT s.*, p.category_id, p.brand_id, p.name AS product_name, p.developer_id, p.owner_id, p.status AS product_status FROM skus s JOIN products p ON p.id = s.product_id ORDER BY s.id');
    ctx.shared.skuIdsByCode = Object.fromEntries((ctx.shared.skus as Array<{ id: number; sku: string }>).map((s) => [s.sku, s.id]));
    ctx.shared.demand = demand;
    ctx.shared.comboId = comboId;
  },
};

function addMonths(date: string, months: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function fakeAsin(rng: { int(a: number, b: number): number }): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';
  let s = 'B0';
  for (let i = 0; i < 8; i++) s += chars[rng.int(0, chars.length - 1)];
  return s;
}

export default seed;
