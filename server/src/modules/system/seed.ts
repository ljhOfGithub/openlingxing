import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { MARKETPLACES, getMarketplace } from '../../../../shared/marketplaces.ts';
import { hashPassword } from '../../lib/auth.ts';

const MARKETPLACE_META: Record<string, { region: string; currency: string; timezone: string }> = Object.fromEntries(MARKETPLACES.map((m) => [m.code, { region: m.region, currency: m.currency, timezone: m.timezone }]));

/**
 * 店铺、演示账号、标签、审批流、字典、套餐.
 * Everything downstream depends on the stores created here (`ctx.shared.stores`).
 * Password for every demo account: demo123
 */
const seed: SeedDef = {
  order: 10,
  description: '系统：店铺 / 用户 / 标签 / 审批流',
  ensure(db) {
    const plans = [
      { code: 'free', name: '免费版', price_monthly: 0, seats_included: 1, order_limit: 500, features: ['单店铺', '基础报表', '社区支持'], is_current: 0 },
      { code: 'pro', name: '专业版', price_monthly: 1999, seats_included: 5, order_limit: 30000, features: ['多店铺', '广告工具', '补货建议', '利润报表', '工单支持'], is_current: 1 },
      { code: 'enterprise', name: '企业版', price_monthly: 8999, seats_included: 20, order_limit: null, features: ['无限店铺', 'BI 自助分析', 'API 开放平台', '专属客户成功', '独立部署'], is_current: 0 },
    ];
    for (const plan of plans) {
      if (!db.get('SELECT code FROM subscription_plans WHERE code = ?', plan.code)) db.insert('subscription_plans', plan);
    }
    if (!db.get('SELECT id FROM subscriptions LIMIT 1')) db.insert('subscriptions', { plan_code: 'pro', seats: 5, status: 'active', started_at: '2026-07-01', renews_at: '2026-12-01', addons: [] });
    for (const event of ['warning.triggered', 'approval.pending', 'message.received', 'review.received', 'order.exception', 'system.job_failed']) {
      if (!db.get('SELECT id FROM notification_settings WHERE event = ?', event)) db.insert('notification_settings', { event, channels: ['in_app'], recipients: [], enabled: 1, min_level: 'info' });
    }
    const dicts: Array<[string, string, string, string]> = [
      ['fee_category', 'logistics', '物流费用', 'blue'],
      ['fee_category', 'platform', '平台费用', 'purple'],
      ['fee_category', 'marketing', '营销费用', 'orange'],
      ['fee_category', 'operation', '运营费用', 'green'],
      ['rma_reason', 'quality', '质量问题', 'red'],
      ['rma_reason', 'not_as_described', '与描述不符', 'orange'],
      ['rma_reason', 'wrong_item', '发错货', 'magenta'],
      ['rma_reason', 'changed_mind', '不想要了', 'default'],
      ['rma_reason', 'damaged', '运输损坏', 'red'],
      ['ticket_type', 'refund', '退款', 'red'],
      ['ticket_type', 'exchange', '换货', 'orange'],
      ['ticket_type', 'address', '修改地址', 'blue'],
      ['ticket_type', 'cancel', '取消订单', 'default'],
      ['ticket_type', 'other', '其他', 'default'],
    ];
    for (const [type, code, label, color] of dicts) {
      if (!db.get('SELECT id FROM dictionaries WHERE type = ? AND code = ?', type, code)) db.insert('dictionaries', { type, code, label, color, is_system: 1, sort: 0 });
    }
  },
  run(ctx) {
    const { db, rng } = ctx;
    const dept = (code: string) => db.get<{ id: number }>('SELECT id FROM departments WHERE code = ?', code)!.id;
    const role = (code: string) => db.get<{ id: number }>('SELECT id FROM roles WHERE code = ?', code)!.id;
    const user = (username: string) => db.get<{ id: number }>('SELECT id FROM users WHERE username = ?', username);

    // ── demo users ───────────────────────────────────────────────────────
    const demoUsers: Array<[string, string, string, string, string | null]> = [
      ['zhangxiao', '张晓', '运营负责人', 'operations', 'OPS'],
      ['liting', '李婷', '运营专员', 'operations', 'OPS'],
      ['wanglei', '王磊', '广告优化师', 'operations', 'ADS'],
      ['chenjie', '陈杰', '供应链经理', 'supply', 'SCM'],
      ['liuyang', '刘洋', '采购专员', 'supply', 'PUR'],
      ['zhaoqiang', '赵强', '仓库主管', 'supply', 'WMS'],
      ['zhoumin', '周敏', '财务经理', 'finance', 'FIN'],
      ['sunli', '孙丽', '客服专员', 'cs', 'CS'],
      ['wuqiang', '吴强', '数据分析', 'viewer', 'IT'],
    ];
    const demoHash = hashPassword('demo123');
    for (const [username, name, title, roleCode, deptCode] of demoUsers) {
      db.insert('users', { username, password_hash: demoHash, name, email: `${username}@example.com`, title, dept_id: deptCode ? dept(deptCode) : null, role_id: role(roleCode), status: 'active' });
    }
    const admin = user('admin');
    for (const [deptCode, username] of [['OPS', 'zhangxiao'], ['ADS', 'wanglei'], ['SCM', 'chenjie'], ['PUR', 'liuyang'], ['WMS', 'zhaoqiang'], ['FIN', 'zhoumin'], ['CS', 'sunli'], ['HQ', 'admin']]) {
      const u = user(username);
      if (u) db.run('UPDATE departments SET manager_id = ? WHERE code = ?', u.id, deptCode);
    }

    // ── stores ───────────────────────────────────────────────────────────
    const storeDefs = [
      { name: '星海美国旗舰店', code: 'US-FLAG', platform: 'amazon', marketplace: 'US', seller_id: 'A2X9Q7L1MK4P', seller_name: 'Xinghai Direct', owner: 'zhangxiao', email: true, ads: true },
      { name: '星海美国户外站', code: 'US-OUT', platform: 'amazon', marketplace: 'US', seller_id: 'A1B7C3D9E2F5', seller_name: 'TrailNest US', owner: 'liting', email: true, ads: true },
      { name: '星海加拿大站', code: 'CA-HOME', platform: 'amazon', marketplace: 'CA', seller_id: 'A3C8K2M6N1Q7', seller_name: 'Xinghai CA', owner: 'liting', email: true, ads: false },
      { name: '星海英国站', code: 'UK-HOME', platform: 'amazon', marketplace: 'UK', seller_id: 'A9D4F1G8H3J2', seller_name: 'Xinghai Living UK', owner: 'zhangxiao', email: true, ads: true },
      { name: '星海德国站', code: 'DE-HOME', platform: 'amazon', marketplace: 'DE', seller_id: 'A7H2J5K1L8M3', seller_name: 'Xinghai Living DE', owner: 'zhangxiao', email: true, ads: true },
      { name: '星海日本站', code: 'JP-HOME', platform: 'amazon', marketplace: 'JP', seller_id: 'A5N3P6Q2R9S1', seller_name: 'Xinghai JP', owner: 'liting', email: false, ads: true },
      { name: '星海澳洲站', code: 'AU-HOME', platform: 'amazon', marketplace: 'AU', seller_id: 'A2T8U4V1W6X3', seller_name: 'Xinghai AU', owner: 'liting', email: false, ads: false },
      { name: 'Temu 半托管家居', code: 'TEMU-HOME', platform: 'temu', marketplace: 'US', seller_id: 'TEMU-88201347', seller_name: 'xinghai_home', owner: 'zhangxiao', email: false, ads: false },
      { name: 'TikTok Shop 美区', code: 'TT-US', platform: 'tiktok', marketplace: 'US', seller_id: 'TT-7392015', seller_name: 'xinghai.tiktok', owner: 'liting', email: true, ads: false },
      { name: 'Shopify 独立站', code: 'SHOPIFY-DTC', platform: 'shopify', marketplace: 'US', seller_id: 'xinghai-dtc', seller_name: 'xinghai.com', owner: 'zhangxiao', email: true, ads: false },
    ];
    const storeIds: Record<string, number> = {};
    for (const s of storeDefs) {
      const meta = MARKETPLACE_META[s.marketplace] ?? MARKETPLACE_META.US!;
      const row = db.insert<{ id: number }>('stores', {
        name: s.name,
        code: s.code,
        platform: s.platform,
        marketplace: s.marketplace,
        seller_id: s.seller_id,
        seller_name: s.seller_name,
        region: meta.region,
        currency: meta.currency,
        timezone: meta.timezone,
        status: 'active',
        auth_status: 'connected',
        authorized_at: '2026-06-01T08:00:00.000Z',
        token_expires_at: '2027-06-01T08:00:00.000Z',
        email_bound: s.email,
        ads_authorized: s.ads,
        owner_id: user(s.owner)?.id ?? null,
        country: s.marketplace,
        config: {},
      });
      storeIds[s.code] = row.id;
    }
    ctx.shared.stores = db.all<{ id: number; code: string; marketplace: string; currency: string; platform: string; name: string }>('SELECT id, code, marketplace, currency, platform, name FROM stores ORDER BY id');
    ctx.shared.storeIds = storeIds;
    ctx.shared.amazonStores = (ctx.shared.stores as Array<{ id: number; platform: string }>).filter((s) => s.platform === 'amazon');
    ctx.shared.users = db.all<{ id: number; username: string; name: string; role_id: number; dept_id: number | null }>('SELECT id, username, name, role_id, dept_id FROM users ORDER BY id');

    // sync logs (last 7 days of nightly syncs)
    const tasks = ['orders', 'listings', 'ads', 'settlements', 'inventory', 'messages'];
    const logs: Record<string, unknown>[] = [];
    for (const st of ctx.shared.stores as Array<{ id: number }>) {
      for (let d = 0; d < 7; d++) {
        const day = new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10);
        for (const task of tasks) {
          const ok = rng.chance(0.85);
          logs.push({ store_id: st.id, task, status: ok ? 'success' : 'failed', message: ok ? '同步完成' : '平台限流，稍后重试', records: ok ? rng.int(0, 60) : 0, started_at: `${day}T02:00:00.000Z`, finished_at: `${day}T02:0${rng.int(1, 9)}:00.000Z`, triggered_by: 'system' });
        }
      }
    }
    db.insertMany('store_sync_logs', logs);

    // ── tags ─────────────────────────────────────────────────────────────
    const tagDefs: Array<[string, string, string]> = [
      ['爆款', 'product', 'red'],
      ['新品', 'product', 'green'],
      ['清仓', 'product', 'orange'],
      ['季节性', 'product', 'purple'],
      ['高客单', 'product', 'gold'],
      ['Prime 专属', 'listing', 'blue'],
      ['重点推广', 'listing', 'red'],
      ['自然流出单', 'listing', 'cyan'],
      ['企业买家', 'order', 'geekblue'],
      ['加急配送', 'order', 'orange'],
      ['需跟进', 'order', 'volcano'],
      ['业绩A', 'performance', 'red'],
      ['业绩B', 'performance', 'blue'],
      ['待观察', 'performance', 'default'],
    ];
    for (const [name, type, color] of tagDefs) db.insert('tags', { name, type, color });
    ctx.shared.tags = db.all<{ id: number; name: string; type: string }>('SELECT id, name, type FROM tags');

    // ── approval flows ───────────────────────────────────────────────────
    const uid = (u: string) => user(u)!.id;
    const flows = [
      { doc_type: 'purchase_order', name: '采购单审批', levels: [{ name: '采购主管', approvers: [{ type: 'dept_manager', id: dept('PUR') }] }, { name: '财务', approvers: [{ type: 'user', id: uid('zhoumin') }] }] },
      { doc_type: 'payment_request', name: '请款审批', levels: [{ name: '供应链经理', approvers: [{ type: 'user', id: uid('chenjie') }] }, { name: '财务经理', approvers: [{ type: 'user', id: uid('zhoumin') }] }] },
      { doc_type: 'transfer_order', name: '调拨审批', levels: [{ name: '仓储主管', approvers: [{ type: 'user', id: uid('zhaoqiang') }] }] },
      { doc_type: 'adjustment_order', name: '库存调整审批', levels: [{ name: '仓储主管', approvers: [{ type: 'user', id: uid('zhaoqiang') }] }, { name: '财务', approvers: [{ type: 'role', id: role('finance') }] }] },
      { doc_type: 'expense', name: '费用审批', levels: [{ name: '财务经理', approvers: [{ type: 'user', id: uid('zhoumin') }] }] },
    ];
    for (const f of flows) db.insert('approval_flows', { ...f, dept_id: null, description: `${f.name}（演示流程）`, enabled: true });

    // ── sample notifications ─────────────────────────────────────────────
    db.insertMany('notifications', [
      { user_id: admin!.id, type: 'warning', level: 'warn', title: '3 个 Listing 可售天数低于 15 天', content: '建议尽快创建补货计划', link: '/supply/replenishment' },
      { user_id: admin!.id, type: 'approval', level: 'info', title: '2 张采购单待审批', content: 'PO2026110001、PO2026110003', link: '/approvals' },
      { user_id: uid('zhangxiao'), type: 'message', level: 'info', title: '收到 5 封买家站内信', content: '其中 1 封已超过 12 小时未回复', link: '/cs/messages' },
      { user_id: uid('sunli'), type: 'review', level: 'warn', title: '新收到 1 条 2 星评价', content: 'B0CKYARD01 · 美国旗舰店', link: '/cs/reviews' },
      { user_id: uid('zhangxiao'), type: 'system', level: 'info', title: '昨日业绩报告已生成', content: '销售额 $12,480，同比增长 8.6%', link: '/' },
    ]);
  },
};

export default seed;
export { getMarketplace };
