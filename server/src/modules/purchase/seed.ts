import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { nextNo } from '../../db/seed.ts';
import { maybeJson } from '../../lib/json.ts';
import { postMovement } from '../inventory/stock.ts';

/**
 * 供应商 / 合同 / 供货价 / 采购单（含收货过账）/ 请款付款 / 退换货 / 加工单 / 采购计划.
 * Receipts post `purchase_in` movements into the local warehouses with historical timestamps.
 */
const SUPPLIERS = [
  { code: 'SUP001', name: '深圳市恒昌塑胶制品有限公司', type: 'factory', contact: '何经理', phone: '13712340001', wechat: 'hengchang_he', address: '深圳市宝安区沙井街道', settlement_type: 'monthly', payment_terms_days: 30, rating: 4.6, alibaba_shop: 'hengchang1688' },
  { code: 'SUP002', name: '义乌市优品家居用品厂', type: 'factory', contact: '吴女士', phone: '13712340002', wechat: 'youpin_wu', address: '义乌市国际商贸城 D 区', settlement_type: 'monthly', payment_terms_days: 30, rating: 4.3, alibaba_shop: 'youpinhome' },
  { code: 'SUP003', name: '东莞市锦帆硅胶科技有限公司', type: 'factory', contact: '陈先生', phone: '13712340003', address: '东莞市长安镇', settlement_type: 'cash', payment_terms_days: 0, rating: 4.8 },
  { code: 'SUP004', name: '宁波海曙户外用品有限公司', type: 'factory', contact: '林总', phone: '13712340004', address: '宁波市海曙区', settlement_type: 'monthly', payment_terms_days: 45, rating: 4.5 },
  { code: 'SUP005', name: '杭州云帆电子科技有限公司', type: 'factory', contact: '赵工', phone: '13712340005', address: '杭州市余杭区', settlement_type: 'monthly', payment_terms_days: 30, rating: 4.7 },
  { code: 'SUP006', name: '广州宠悦宠物用品有限公司', type: 'factory', contact: '黄经理', phone: '13712340006', address: '广州市白云区', settlement_type: 'monthly', payment_terms_days: 30, rating: 4.2 },
  { code: 'SUP007', name: '上海启航贸易有限公司', type: 'trader', contact: '孙女士', phone: '13712340007', address: '上海市闵行区', settlement_type: 'monthly', payment_terms_days: 60, rating: 3.9 },
  { code: 'SUP008', name: '1688 跨境专供供应链（佛山）', type: '1688', contact: '在线客服', phone: '400-1688-001', alibaba_shop: 'kuajing1688', address: '佛山市顺德区', settlement_type: 'cash', payment_terms_days: 0, rating: 4.1 },
  { code: 'SUP009', name: '嘉兴瑞泽纺织有限公司', type: 'factory', contact: '张女士', phone: '13712340009', address: '嘉兴市秀洲区', settlement_type: 'monthly', payment_terms_days: 30, rating: 4.4 },
  { code: 'SUP010', name: '泉州安途运动器材有限公司', type: 'factory', contact: '王先生', phone: '13712340010', address: '泉州市晋江', settlement_type: 'monthly', payment_terms_days: 30, rating: 4.0 },
  { code: 'SUP011', name: '中山市美妆工具有限公司', type: 'factory', contact: '李女士', phone: '13712340011', address: '中山市小榄镇', settlement_type: 'cash', payment_terms_days: 0, rating: 4.3 },
  { code: 'SUP012', name: '苏州创联包装制品厂', type: 'factory', contact: '周先生', phone: '13712340012', address: '苏州市吴中区', settlement_type: 'monthly', payment_terms_days: 30, rating: 3.6 },
];

const CATEGORY_SUPPLIER: Record<string, number> = { kitchen: 1, storage: 2, home: 2, camping: 4, fitness: 10, cat: 6, dog: 6, pet: 6, office: 7, electronics: 5, toys: 9, beauty: 11, baby: 2, tools: 8 };

const seed: SeedDef = {
  order: 50,
  description: '采购：供应商 / 采购单 / 请款 / 加工',
  ensure(db) {
    for (const s of SUPPLIERS) {
      if (!db.get('SELECT id FROM suppliers WHERE code = ?', s.code)) db.insert('suppliers', { ...s, status: 'active', currency: 'CNY', portal_enabled: s.type === 'factory', notes: '' });
    }
  },
  run(ctx) {
    const { db, rng, today } = ctx;
    const supplierId = (code: string) => db.get<{ id: number }>('SELECT id FROM suppliers WHERE code = ?', code)!.id;
    const user = (u: string) => db.get<{ id: number }>('SELECT id FROM users WHERE username = ?', u)!.id;
    const liuyang = user('liuyang');
    const whId = ctx.shared.warehouseIds as Record<string, number>;
    const at = (daysAgo: number) => `${addDays(today, -daysAgo)}T${String(rng.int(8, 17)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:00.000Z`;
    const skus = db.all<{ id: number; sku: string; spu: string; name: string; unit_cost: number; category_id: number; supplier_id: number | null; is_combo: boolean | number; lead_time_days: number; min_order_qty: number }>('SELECT k.*, p.spu, p.category_id FROM skus k JOIN products p ON p.id = k.product_id ORDER BY k.id');
    const categoryKey = Object.fromEntries(db.all<{ id: number; key: string }>('SELECT id, key FROM categories').map((c) => [c.id, c.key]));
    const catOfSpu = new Map<string, number>();
    for (const s of skus) catOfSpu.set(s.sku, s.category_id);

    // link suppliers to skus & supplier_links
    const categorySupplier = new Map<string, number>();
    for (const [key, idx] of Object.entries(CATEGORY_SUPPLIER)) categorySupplier.set(key, supplierId(`SUP${String(idx).padStart(3, '0')}`));
    for (const s of skus) {
      const sid = categorySupplier.get(categoryKey[catOfSpu.get(s.sku) ?? -1] ?? '') ?? supplierId('SUP008');
      db.run('UPDATE skus SET supplier_id = ? WHERE id = ?', sid, s.id);
      db.run('UPDATE supplier_links SET supplier_id = ? WHERE sku_id = ? AND supplier_id IS NULL', sid, s.id);
    }

    // contracts
    const contracts = [
      [1, '年度采购框架合同 2026', '甲方：星海跨境科技有限公司\n乙方：{{supplier}}\n一、合作范围：Home & Kitchen 类目的注塑与硅胶制品。\n二、价格：按供应商报价单执行，年度降本目标 3%。\n三、账期：月结 30 天，每月 5 日对账。\n四、质量：AQL 2.5 抽检标准，不合格批次免费返工。'],
      [2, '家居收纳品采购协议', '甲方：星海跨境科技有限公司\n乙方：{{supplier}}\n一、产品：旅行收纳套装、桌面收纳盒等。\n二、账期：月结 30 天。\n三、交期：下单后 15 天内交货，逾期按 0.5%/天扣款。'],
      [3, '硅胶制品质量保证协议', '质量标准：食品级硅胶 LFGB / FDA 认证；每批次提供检测报告；质保期 12 个月。'],
      [4, '户外装备 OEM 协议', 'OEM 贴牌生产；起订量 200 件；交期 22 天；包装需通过 ISTA 1A 测试。'],
      [5, '电子配件供货合同', '产品须通过 FCC / CE 认证；电芯循环寿命 ≥ 500 次；账期月结 30 天。'],
      [8, '1688 在线采购服务条款', '通过 1688 平台在线下单，平台担保交易；价格以同步时为准；售后按平台规则执行。'],
    ] as Array<[number, string, string]>;
    for (const [idx, name, body] of contracts) db.insert('supplier_contracts', { supplier_id: supplierId(`SUP${String(idx).padStart(3, '0')}`), name, body, effective_from: `${today.slice(0, 4)}-01-01`, effective_to: `${today.slice(0, 4)}-12-31`, status: 'active' });

    // price history (3 points per sku over 180 days with slight drift)
    const priceRows: Array<Record<string, unknown>> = [];
    for (const s of skus) {
      const sid = s.supplier_id ?? supplierId('SUP008');
      for (let i = 0; i < 3; i++) priceRows.push({ supplier_id: sid, sku_id: s.id, price: Math.round(s.unit_cost * (1 + (i - 1) * rng.float(-0.03, 0.03)) * 100) / 100, moq: s.min_order_qty, date: addDays(today, rng.int(150, 180) - i * 60), source: rng.pick(['manual', '1688', 'manual']), external_url: null });
    }
    db.insertMany('supplier_prices', priceRows);

    // demand per sku (daily) to size purchase quantities
    const demand = new Map<number, number>();
    for (const [skuId, rows] of ctx.shared.salesBySkuDay as Map<number, Array<{ day: string; units: number }>>) demand.set(skuId, rows.reduce((a, r) => a + r.units, 0) / ctx.days);

    // purchase orders over the last 120 days
    const payMethods = ['bank', 'alipay', 'wechat', '1688'];
    for (let i = 0; i < 42; i++) {
      const daysAgo = rng.int(1, 118);
      const pool = rng.pickMany(skus, rng.int(1, 4));
      const supplierOf = (sku: (typeof skus)[number]) => sku.supplier_id ?? supplierId('SUP008');
      const first = pool[0]!;
      const sid = supplierOf(first);
      const items = pool.filter((s) => supplierOf(s) === sid).map((s) => {
        const daily = demand.get(s.id) ?? 0.3;
        return { sku_id: s.id, qty: Math.max(s.min_order_qty, Math.round(daily * rng.float(20, 40) / Math.max(1, s.min_order_qty)) * s.min_order_qty), price: Math.round(s.unit_cost * rng.float(0.97, 1.03) * 100) / 100 };
      });
      if (!items.length) continue;
      const is1688 = rng.chance(0.3);
      const statusRoll = rng.next();
      const status = daysAgo < 5 ? (statusRoll < 0.4 ? 'pending_approval' : 'draft') : daysAgo < 12 ? (statusRoll < 0.5 ? 'partially_received' : 'approved') : statusRoll < 0.08 ? 'draft' : statusRoll < 0.12 ? 'cancelled' : statusRoll < 0.86 ? 'received' : 'closed';
      const po = db.insert<{ id: number; po_no: string }>('purchase_orders', {
        po_no: nextNo(db, 'purchase_order', 'PO', 6, '26'),
        supplier_id: sid,
        warehouse_id: rng.pick([whId['SZ-QH'], whId['DG-CL']]),
        status,
        expected_date: addDays(addDays(today, -daysAgo), rng.int(12, 25)),
        buyer_id: liuyang,
        source: is1688 ? '1688' : 'manual',
        external_no: is1688 ? `1688${String(rng.int(100000000000, 999999999999))}` : null,
        external_status: is1688 ? (status === 'draft' || status === 'pending_approval' ? 'placed' : 'delivered') : null,
        approved_at: ['approved', 'partially_received', 'received', 'closed'].includes(status) ? at(daysAgo - 1) : null,
        remarks: rng.pick(['', '旺季备货', '补货', '新品首批', '']),
        created_by: liuyang,
      } as Record<string, unknown>);
      db.insertMany('purchase_order_items', items.map((it) => ({ po_id: po.id, ...it })));
      const total = items.reduce((a, it) => a + it.qty * it.price, 0);
      let receivedTotal = 0;
      if (status === 'received' || status === 'closed' || status === 'partially_received') {
        for (const it of items) {
          const itemRow = db.get<{ id: number }>('SELECT id FROM purchase_order_items WHERE po_id = ? AND sku_id = ?', po.id, it.sku_id)!;
          const full = status !== 'partially_received' || rng.chance(0.5);
          const qty = full ? it.qty : Math.round(it.qty * rng.float(0.4, 0.8));
          const failed = rng.chance(0.12) ? Math.round(qty * rng.float(0.02, 0.08)) : 0;
          postMovement(db, { sku_id: it.sku_id, warehouse_id: (db.findById<{ warehouse_id: number }>('purchase_orders', po.id)!).warehouse_id, qty: qty, type: 'purchase_in', ref_type: 'purchase_orders', ref_id: po.id, unit_cost: it.price, lot_no: `${String(po.po_no)}-${itemRow.id}`, bucket: 'available', occurred_at: at(Math.max(0, daysAgo - 10)), created_by: liuyang, remark: `采购收货 ${String(po.po_no)}` });
          if (failed) {
            // defective units are moved to the damaged bucket
            postMovement(db, { sku_id: it.sku_id, warehouse_id: db.findById<{ warehouse_id: number }>('purchase_orders', po.id)!.warehouse_id, qty: -failed, type: 'other_out', occurred_at: at(Math.max(0, daysAgo - 10)), created_by: liuyang });
            postMovement(db, { sku_id: it.sku_id, warehouse_id: db.findById<{ warehouse_id: number }>('purchase_orders', po.id)!.warehouse_id, qty: failed, type: 'damage_in', bucket: 'damaged', occurred_at: at(Math.max(0, daysAgo - 10)), created_by: liuyang, remark: '质检不合格' });
          }
          db.run('UPDATE purchase_order_items SET received_qty = ?, qualified_qty = ?, defective_qty = ? WHERE id = ?', qty, qty - failed, failed, itemRow.id);
          receivedTotal += qty;
        }
        const agg = db.get<{ total: number }>('SELECT SUM(qty) AS total FROM purchase_order_items WHERE po_id = ?', po.id)!;
        db.run('UPDATE purchase_orders SET received_at = ? WHERE id = ?', at(Math.max(0, daysAgo - 10)), po.id);
        if (status === 'received' && receivedTotal < agg.total) db.run("UPDATE purchase_orders SET status = 'partially_received' WHERE id = ?", po.id);
      }
      // payments: received orders mostly paid (deposit + balance), approved partially
      const paidRatio = status === 'received' || status === 'closed' ? rng.pick([0.3, 1, 1, 1]) : status === 'partially_received' ? rng.pick([0.3, 0.3, 0.7]) : status === 'approved' ? rng.pick([0, 0, 0.3]) : 0;
      let paid = 0;
      const request = (amount: number, type: string, st: string, daysAgoReq: number) => {
        const pr = db.insert<{ id: number }>('payment_requests', { pr_no: nextNo(db, 'payment_request', 'QK', 6, '26'), po_id: po.id, supplier_id: sid, amount: Math.round(amount * 100) / 100, type, status: st, due_date: addDays(today, -daysAgoReq + 30), approval_id: null, paid_at: st === 'paid' ? at(daysAgoReq) : null, method: st === 'paid' ? rng.pick(payMethods) : null, created_by: liuyang, remarks: '' });
        if (st === 'paid') {
          db.insert('payments', { request_id: pr.id, po_id: po.id, supplier_id: sid, amount: Math.round(amount * 100) / 100, method: rng.pick(payMethods), paid_at: at(daysAgoReq), voucher_no: `V${rng.int(100000, 999999)}`, created_by: user('zhoumin'), remarks: '' });
          paid += amount;
        }
      };
      if (paidRatio >= 0.3) request(total * 0.3, 'deposit', 'paid', Math.max(0, daysAgo - 11));
      if (paidRatio >= 0.7) request(total * 0.7, 'balance', 'paid', Math.max(0, daysAgo - 8));
      else if (status === 'approved' || status === 'partially_received') {
        if (rng.chance(0.4)) request(total * 0.7, 'balance', rng.pick(['pending_approval', 'approved']), 1);
        else if (rng.chance(0.3)) request(total * 0.3, 'deposit', 'pending_approval', 0);
      }
      db.run('UPDATE purchase_orders SET total_qty = (SELECT SUM(qty) FROM purchase_order_items WHERE po_id = ?), total_amount = (SELECT ROUND(SUM(qty * price), 2) FROM purchase_order_items WHERE po_id = ?), paid_amount = ? WHERE id = ?', po.id, po.id, Math.round(paid * 100) / 100, po.id);
      db.insert('po_events', { po_id: po.id, action: 'create', detail: '创建采购单', created_by: liuyang });
      if (['approved', 'partially_received', 'received', 'closed'].includes(status)) db.insert('po_events', { po_id: po.id, action: 'approve', detail: '审批通过', created_by: user('liuyang') });
      if (receivedTotal) db.insert('po_events', { po_id: po.id, action: 'receive', detail: `收货 ${receivedTotal} 件`, created_by: user('zhaoqiang') });
      if (paid) db.insert('po_events', { po_id: po.id, action: 'pay', detail: `付款 ¥${Math.round(paid)}`, created_by: user('zhoumin') });
    }

    // pending payment requests awaiting approval (workbench demo)
    for (let i = 0; i < 3; i++) {
      const po = db.get<{ id: number; supplier_id: number; total_amount: number; status: string }>("SELECT * FROM purchase_orders WHERE status = 'approved' ORDER BY RANDOM() LIMIT 1");
      if (!po) break;
      const pr = db.insert<{ id: number; pr_no: string }>('payment_requests', { pr_no: nextNo(db, 'payment_request', 'QK', 6, '26'), po_id: po.id, supplier_id: po.supplier_id, amount: Math.round(po.total_amount * 0.3 * 100) / 100, type: 'deposit', status: 'pending_approval', due_date: addDays(today, 15), created_by: liuyang, remarks: '新请款，待审批' });
      const instance = db.insert<{ id: number }>('approval_instances', { doc_type: 'payment_request', doc_table: 'payment_requests', doc_id: pr.id, doc_no: pr.pr_no, title: `请款单 ${pr.pr_no}`, status: 'pending', current_level: 1, initiator_id: liuyang, submitted_at: at(0) });
      db.run('UPDATE payment_requests SET approval_id = ? WHERE id = ?', instance.id, pr.id);
      const chenjie = user('chenjie');
      db.insert('approval_tasks', { instance_id: instance.id, level: 1, approver_id: chenjie, status: 'pending' });
    }

    // purchase returns
    const returnPos = db.all<{ id: number; supplier_id: number; warehouse_id: number; po_no: string }>("SELECT * FROM purchase_orders WHERE status IN ('received','partially_received') ORDER BY RANDOM() LIMIT 2");
    for (const po of returnPos) {
      const item = db.get<{ id: number; sku_id: number; qty: number; price: number }>('SELECT * FROM purchase_order_items WHERE po_id = ? LIMIT 1', po.id);
      if (!item) continue;
      db.insert('purchase_returns', { pr_no: nextNo(db, 'purchase_return', 'PT', 6, '26'), po_id: po.id, supplier_id: po.supplier_id, warehouse_id: po.warehouse_id, items: [{ sku_id: item.sku_id, qty: Math.max(1, Math.round(item.qty * 0.05)), reason: '质量瑕疵' }], reason: '质量瑕疵，退回换货', refund_amount: Math.round(item.qty * 0.05 * item.price * 100) / 100, status: rng.pick(['requested', 'shipped', 'completed']), shipped_at: null, completed_at: null });
    }

    // processing orders for the combo sku
    const combo = skus.find((s) => s.is_combo as boolean) ?? skus[0]!;
    const components = maybeJson<Array<{ sku_id: number; qty: number }>>(db.get<{ combo_items: unknown }>('SELECT combo_items FROM skus WHERE id = ?', combo.id)?.combo_items, []);
    for (let i = 0; i < 3; i++) {
      const qty = rng.int(20, 60);
      const material = components.reduce((a, b) => a + b.qty * qty * (db.get<{ unit_cost: number }>('SELECT unit_cost FROM skus WHERE id = ?', b.sku_id)?.unit_cost ?? 0), 0);
      const status = i === 0 ? 'completed' : i === 1 ? 'in_progress' : 'approved';
      const procNo = nextNo(db, 'processing', 'JG', 6, '26');
      const proc = db.insert<{ id: number }>('processing_orders', { po_no: procNo, type: 'processing', target_sku_id: combo.id, qty, bom: components.map((b) => ({ sku_id: b.sku_id, qty: b.qty * qty })), source_warehouse_id: whId['SZ-QH'], target_warehouse_id: whId['SZ-QH'], status, planned_date: addDays(today, rng.int(-10, 5)), approved_at: at(3), material_cost: Math.round(material * 100) / 100, labor_cost: Math.round(qty * 1.5 * 100) / 100, started_at: status === 'completed' || status === 'in_progress' ? at(2) : null, finished_at: status === 'completed' ? at(1) : null, created_by: liuyang, remarks: '' });
      if (status === 'completed' || status === 'in_progress') {
        for (const b of components) {
          const wh = whId['SZ-QH']!;
          postMovement(db, { sku_id: b.sku_id, warehouse_id: wh, qty: -b.qty * qty, type: 'processing_out', ref_type: 'processing_orders', ref_id: proc.id, occurred_at: at(2), created_by: liuyang, remark: '加工领料' });
        }
      }
      if (status === 'completed') {
        const unit = (material + qty * 1.5) / qty;
        postMovement(db, { sku_id: combo.id, warehouse_id: whId['SZ-QH']!, qty, type: 'processing_in', ref_type: 'processing_orders', ref_id: proc.id, unit_cost: unit, lot_no: procNo, occurred_at: at(1), created_by: liuyang, remark: '加工完工入库' });
      }
    }

    // purchase plans
    for (let i = 0; i < 2; i++) {
      const pool = rng.pickMany(skus, rng.int(3, 6)).map((s) => ({ sku_id: s.id, qty: Math.max(s.min_order_qty, Math.round((demand.get(s.id) ?? 0.3) * 40)), reason: '按日均销量 × 45 天备货' }));
      db.insert('purchase_plans', { plan_no: nextNo(db, 'purchase_plan', 'PJ', 6, '26'), name: i === 0 ? '11 月旺季备货计划' : '新品首批采购计划', items: pool, source: 'replenishment', status: 'draft', created_by: liuyang, notes: '' });
    }
    ctx.shared.purchaseOrders = db.count('purchase_orders');
  },
};

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default seed;
