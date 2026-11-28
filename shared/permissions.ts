/**
 * Permission registry. Codes are `module:resource:action`.
 * A role stores an array of codes; `*`, `module:*` and `module:resource:*` act as wildcards.
 */
export interface PermResource {
  resource: string;
  label: string;
  actions: string[];
}

export interface PermModule {
  module: string;
  label: string;
  resources: PermResource[];
}

export const ACTION_LABELS: Record<string, string> = {
  read: '查看',
  write: '编辑',
  delete: '删除',
  approve: '审批',
  export: '导出',
};

const r = (resource: string, label: string, actions = ['read', 'write']): PermResource => ({ resource, label, actions });

export const PERMISSIONS: PermModule[] = [
  {
    module: 'home',
    label: '首页',
    resources: [r('dashboard', '经营看板', ['read']), r('approval', '审批工作台', ['read', 'approve']), r('notification', '消息通知', ['read'])],
  },
  {
    module: 'ops',
    label: '运营',
    resources: [
      r('sales_board', '销售看板', ['read', 'export']),
      r('sales_stat', '销量统计', ['read', 'export']),
      r('listing', 'Listing 管理', ['read', 'write', 'delete', 'export']),
      r('order', '订单管理', ['read', 'write', 'export']),
      r('fbm_order', '自发货订单', ['read', 'write', 'export']),
      r('order_rule', '自发货订单规则', ['read', 'write']),
      r('promotion', '促销活动', ['read', 'write']),
      r('customer', '客户列表', ['read', 'write']),
      r('returns', '退货分析', ['read', 'export']),
    ],
  },
  {
    module: 'cs',
    label: '客服',
    resources: [
      r('message', '邮件中心', ['read', 'write']),
      r('care_email', '关怀邮件', ['read', 'write']),
      r('email_stat', '邮件统计', ['read']),
      r('voc', '买家之声', ['read', 'write']),
      r('review', 'Review 管理', ['read', 'write']),
      r('rma', 'RMA 管理', ['read', 'write']),
      r('ticket', '售后工单', ['read', 'write']),
      r('invoice', '发票管理', ['read', 'write']),
    ],
  },
  {
    module: 'tools',
    label: '运营工具',
    resources: [
      r('keyword_monitor', '关键词排名监控', ['read', 'write']),
      r('competitor', '竞品监控', ['read', 'write']),
      r('hijacker', '跟卖监控', ['read']),
      r('new_arrival', '上新监控', ['read']),
      r('repricer', '自动调价', ['read', 'write']),
      r('pricing_calc', '定价利润试算', ['read', 'write']),
      r('patent', '外观专利检索', ['read']),
      r('ops_log', '运营日志', ['read', 'write']),
    ],
  },
  {
    module: 'supply',
    label: '供应链',
    resources: [
      r('product', '产品管理', ['read', 'write', 'delete']),
      r('product_dev', '新品开发', ['read', 'write']),
      r('alibaba_match', '1688 商品配对', ['read', 'write']),
      r('category', '分类与品牌', ['read', 'write']),
      r('replenishment', '补货建议', ['read', 'write']),
      r('purchase_order', '采购单', ['read', 'write', 'approve', 'delete']),
      r('supplier', '供应商', ['read', 'write']),
      r('contract', '合同模板', ['read', 'write']),
      r('payment_request', '请款付款', ['read', 'write', 'approve']),
      r('purchase_return', '采购退换货', ['read', 'write']),
      r('processing', '委外加工', ['read', 'write']),
      r('shipment', 'FBA 发货', ['read', 'write']),
      r('overseas_stocking', '海外仓备货单', ['read', 'write']),
      r('warehouse', '仓库列表', ['read', 'write']),
      r('stock', '库存查询', ['read']),
      r('stock_doc', '出入库 / 调拨 / 盘点', ['read', 'write', 'approve']),
      r('location', '库位管理', ['read', 'write']),
      r('wave', '波次拣货', ['read', 'write']),
      r('awd', 'AWD 库存', ['read', 'write']),
    ],
  },
  {
    module: 'logistics',
    label: '物流',
    resources: [
      r('carrier', '物流商', ['read', 'write']),
      r('channel', '物流渠道', ['read', 'write']),
      r('freight_template', '运费模板', ['read', 'write']),
      r('freight_trial', '运费试算 / 物流比价', ['read']),
      r('first_leg', '头程物流单', ['read', 'write']),
      r('tracking', '物流轨迹', ['read']),
      r('reconciliation', '物流对账', ['read', 'write']),
    ],
  },
  {
    module: 'ads',
    label: '广告',
    resources: [
      r('dashboard', '广告仪表盘', ['read']),
      r('campaign', '广告活动管理', ['read', 'write']),
      r('keyword', '关键词 / 投放 / 否定词', ['read', 'write']),
      r('report', '广告报告与分析', ['read', 'export']),
      r('research', '关键词调研', ['read']),
      r('library', '关键词词库', ['read', 'write']),
      r('budget', '预算管理', ['read', 'write']),
      r('rule', '自动规则', ['read', 'write']),
      r('dayparting', '分时策略', ['read', 'write']),
      r('rank_grab', '关键词抢位', ['read', 'write']),
      r('ad_log', '广告操作日志', ['read']),
      r('amc', 'AMC 分析', ['read']),
      r('ai_manage', 'AI 广告托管', ['read', 'write']),
    ],
  },
  {
    module: 'finance',
    label: '财务',
    resources: [
      r('profit', '利润报表', ['read', 'export']),
      r('settlement', '结算中心', ['read', 'write']),
      r('payout', '回款管理', ['read']),
      r('payment_account', '收款账户', ['read', 'write']),
      r('withdrawal', '提现', ['read', 'write']),
      r('performance', '业绩报表', ['read', 'export']),
      r('expense', '费用管理', ['read', 'write', 'approve']),
      r('cost', '成本计价', ['read', 'write']),
      r('close', '结账封存', ['read', 'write']),
      r('ad_invoice', '广告发票', ['read', 'write']),
      r('allocation', '费用分摊', ['read', 'write']),
      r('finance_integration', '财务系统集成', ['read', 'write']),
    ],
  },
  {
    module: 'stats',
    label: '统计',
    resources: [
      r('product_performance', '产品表现', ['read', 'export']),
      r('inventory_report', '库存报表', ['read', 'export']),
      r('purchase_report', '采购报表', ['read', 'export']),
      r('custom_report', '自定义报表', ['read', 'write', 'export']),
      r('export_center', '导出中心', ['read']),
    ],
  },
  {
    module: 'bi',
    label: 'BI',
    resources: [r('analysis', '自助分析', ['read', 'write']), r('dashboard', '驾驶舱', ['read', 'write']), r('dataset', '数据集', ['read', 'write']), r('datasource', '数据源', ['read', 'write'])],
  },
  {
    module: 'ai',
    label: 'AI',
    resources: [
      r('content', 'AI 内容创作', ['read']),
      r('review_analysis', 'AI 评论分析', ['read']),
      r('email', 'AI 邮件助手', ['read']),
      r('chat', 'AI 助手', ['read']),
      r('ask_data', 'AI 问数', ['read']),
      r('ads', 'AI 广告托管', ['read']),
    ],
  },
  {
    module: 'platform',
    label: '多平台',
    resources: [
      r('store', '平台与店铺', ['read', 'write']),
      r('publish_template', '刊登模板', ['read', 'write']),
      r('publish_task', '一键刊登', ['read', 'write']),
      r('stock_sync', '库存同步规则', ['read', 'write']),
      r('platform_warehouse', '平台仓备货', ['read', 'write']),
      r('sync', '数据同步', ['read', 'write']),
    ],
  },
  {
    module: 'system',
    label: '系统',
    resources: [
      r('department', '组织架构', ['read', 'write']),
      r('user', '用户管理', ['read', 'write']),
      r('role', '角色权限', ['read', 'write']),
      r('approval_flow', '审批流', ['read', 'write']),
      r('warning_rule', '预警规则', ['read', 'write']),
      r('warning_event', '预警事件', ['read', 'write']),
      r('notification_setting', '通知设置', ['read', 'write']),
      r('audit_log', '操作日志', ['read']),
      r('dict', '数据字典', ['read', 'write']),
      r('currency', '币种汇率', ['read', 'write']),
      r('tag', '标签管理', ['read', 'write']),
      r('subscription', '订阅套餐', ['read']),
      r('openapi', '开放平台', ['read', 'write']),
      r('import_export', '导入导出', ['read', 'write']),
      r('setting', '系统设置', ['read', 'write']),
      r('job', '任务调度', ['read', 'write']),
    ],
  },
];

export const ALL_PERMISSION_CODES: string[] = PERMISSIONS.flatMap((m) => m.resources.flatMap((res) => res.actions.map((a) => `${m.module}:${res.resource}:${a}`)));

export function permissionMatches(granted: readonly string[] | undefined, required: string): boolean {
  if (!granted) return false;
  const [mod, res, act] = required.split(':');
  return (
    granted.includes('*') ||
    granted.includes(`${mod}:*`) ||
    granted.includes(`${mod}:${res}:*`) ||
    granted.includes(required) ||
    (!!act && granted.includes(`${mod}:${res}:${act}`))
  );
}

export function hasAnyPermission(granted: readonly string[] | undefined, prefix: string): boolean {
  if (!granted) return false;
  if (granted.includes('*')) return true;
  const [mod, res] = prefix.split(':');
  if (res) return granted.some((g) => g === `${mod}:${res}:*` || g.startsWith(`${mod}:${res}:`) || g === `${mod}:*`);
  return granted.some((g) => g.startsWith(`${mod}:`) || g === `${mod}:*`);
}

/** Codes a role needs to see every menu entry of a module (i.e. the read actions). */
export function readOnlyCodes(modules?: string[]): string[] {
  return ALL_PERMISSION_CODES.filter((c) => c.endsWith(':read') && (!modules || modules.includes(c.split(':')[0]!)));
}

export const ROLE_PRESETS: Array<{ code: string; name: string; description: string; permissions: string[] }> = [
  { code: 'admin', name: '超级管理员', description: '拥有全部功能与数据权限', permissions: ['*'] },
  {
    code: 'operations',
    name: '运营',
    description: '运营、广告、客服、工具与统计（不含财务与系统设置）',
    permissions: ['home:*', 'ops:*', 'cs:*', 'tools:*', 'ads:*', 'stats:*', 'bi:*', 'ai:*', 'platform:store:read', 'supply:product:read', 'supply:stock:read', 'supply:replenishment:read', 'supply:shipment:read', 'logistics:tracking:read'],
  },
  {
    code: 'finance',
    name: '财务',
    description: '财务、统计、BI 与采购请款',
    permissions: ['home:*', 'finance:*', 'stats:*', 'bi:*', 'ai:ask_data:read', 'ops:sales_stat:read', 'ops:order:read', 'supply:purchase_order:read', 'supply:payment_request:*', 'supply:supplier:read', 'supply:product:read', 'supply:stock:read', 'logistics:reconciliation:*'],
  },
  {
    code: 'supply',
    name: '供应链',
    description: '产品、采购、仓储、物流与补货',
    permissions: ['home:*', 'supply:*', 'logistics:*', 'stats:*', 'ops:order:read', 'ops:fbm_order:read', 'ops:fbm_order:write', 'platform:stock_sync:*', 'platform:platform_warehouse:*', 'system:warning_event:read'],
  },
  {
    code: 'cs',
    name: '客服',
    description: '邮件、评价、RMA 与售后工单',
    permissions: ['home:*', 'cs:*', 'ai:email:read', 'ai:review_analysis:read', 'ops:order:read', 'ops:customer:read'],
  },
  { code: 'viewer', name: '只读', description: '仅可查看全部业务数据', permissions: readOnlyCodes() },
];
