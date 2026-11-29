/**
 * Dictionaries for the ads module (Amazon Advertising): campaign types, states, targeting,
 * rule metrics / actions, AMC models and audience templates.
 * Shared by the server (validation, seeds) and the web pages (labels, tag colors, form options).
 */
import type { DictEntry } from './sales.ts';

export type { DictEntry };
export { dictOptions } from './sales.ts';

export const AD_TYPES = ['SP', 'SB', 'SD', 'DSP'] as const;
export type AdType = (typeof AD_TYPES)[number];

export const AD_STATES = ['enabled', 'paused', 'archived'] as const;
export type AdState = (typeof AD_STATES)[number];

export const TARGETING_TYPES = ['auto', 'manual'] as const;
export const MATCH_TYPES = ['broad', 'phrase', 'exact'] as const;
export const NEGATIVE_MATCH_TYPES = ['negative_exact', 'negative_phrase'] as const;
export const BID_STRATEGIES = ['dynamic_down_only', 'dynamic_up_and_down', 'fixed'] as const;
/** placement adjustments live in `ad_campaigns.placement` as percentages (0 – 900) */
export const PLACEMENTS = ['top_of_search', 'product_page', 'rest_of_search'] as const;
export type Placement = (typeof PLACEMENTS)[number];

export const AD_TYPE: Record<string, DictEntry> = {
  SP: { label: '商品推广 SP', color: 'blue' },
  SB: { label: '品牌推广 SB', color: 'purple' },
  SD: { label: '展示型推广 SD', color: 'cyan' },
  DSP: { label: 'DSP 程序化', color: 'geekblue' },
};

export const AD_STATE: Record<string, DictEntry> = {
  enabled: { label: '启用', color: 'green' },
  paused: { label: '暂停', color: 'orange' },
  archived: { label: '归档', color: 'default' },
};

export const TARGETING_TYPE: Record<string, DictEntry> = {
  auto: { label: '自动投放', color: 'cyan' },
  manual: { label: '手动投放', color: 'geekblue' },
};

export const MATCH_TYPE: Record<string, DictEntry> = {
  broad: { label: '广泛', color: 'gold' },
  phrase: { label: '词组', color: 'blue' },
  exact: { label: '精准', color: 'green' },
  negative_exact: { label: '否定精准', color: 'red' },
  negative_phrase: { label: '否定词组', color: 'volcano' },
};

export const BID_STRATEGY: Record<string, DictEntry> = {
  dynamic_down_only: { label: '动态竞价 · 只降低', color: 'default' },
  dynamic_up_and_down: { label: '动态竞价 · 提高和降低', color: 'blue' },
  fixed: { label: '固定竞价', color: 'geekblue' },
};

export const PLACEMENT: Record<string, DictEntry> = {
  top_of_search: { label: '搜索结果顶部', color: 'orange' },
  product_page: { label: '商品页面', color: 'blue' },
  rest_of_search: { label: '搜索结果其余位置', color: 'default' },
};

/** commercial tactic of a campaign (what the advertiser wants to achieve) */
export const AD_TACTIC: Record<string, DictEntry> = {
  launch: { label: '新品推广', color: 'green' },
  harvest: { label: '稳定收割', color: 'blue' },
  clearance: { label: '清仓冲量', color: 'orange' },
  brand: { label: '品牌防御', color: 'purple' },
  test: { label: '测品测词', color: 'geekblue' },
  defend: { label: '竞品拦截', color: 'red' },
};

/** auto-targeting clauses of automatic campaigns (stored in ad_targets.expression) */
export const AUTO_TARGETING: Record<string, DictEntry> = {
  'close-match': { label: '紧密匹配', color: 'green' },
  'loose-match': { label: '宽泛匹配', color: 'blue' },
  substitutions: { label: '同类商品', color: 'cyan' },
  complements: { label: '关联商品', color: 'geekblue' },
};

export const TARGET_TYPE: Record<string, DictEntry> = {
  product: { label: '商品投放', color: 'blue' },
  category: { label: '品类投放', color: 'purple' },
  auto: { label: '自动投放', color: 'cyan' },
};

export const GRANULARITY: Record<string, DictEntry> = {
  campaign: { label: '广告活动', color: 'blue' },
  ad_group: { label: '广告组', color: 'geekblue' },
  product: { label: '商品广告', color: 'cyan' },
  keyword: { label: '关键词', color: 'green' },
  target: { label: '投放', color: 'gold' },
  search_term: { label: '搜索词', color: 'orange' },
  placement: { label: '广告位', color: 'purple' },
};

/** metrics usable in automatic rules; `scope` tells which entity level they apply to */
export const AD_METRICS: Record<string, DictEntry & { unit: 'amount' | 'integer' | 'percent' | 'ratio'; scope: 'targeting' | 'campaign' | 'both' }> = {
  spend: { label: '广告花费', color: 'default', unit: 'amount', scope: 'both' },
  sales: { label: '广告销售额', color: 'default', unit: 'amount', scope: 'both' },
  impressions: { label: '曝光量', color: 'default', unit: 'integer', scope: 'both' },
  clicks: { label: '点击量', color: 'default', unit: 'integer', scope: 'both' },
  orders: { label: '广告订单', color: 'default', unit: 'integer', scope: 'both' },
  ctr: { label: '点击率 CTR', color: 'default', unit: 'percent', scope: 'both' },
  cpc: { label: '平均点击成本 CPC', color: 'default', unit: 'amount', scope: 'both' },
  cvr: { label: '转化率 CVR', color: 'default', unit: 'percent', scope: 'both' },
  acos: { label: 'ACOS', color: 'default', unit: 'percent', scope: 'both' },
  roas: { label: 'ROAS', color: 'default', unit: 'ratio', scope: 'both' },
  bid: { label: '当前出价', color: 'default', unit: 'amount', scope: 'targeting' },
  daily_budget: { label: '日预算', color: 'default', unit: 'amount', scope: 'campaign' },
  budget_utilization: { label: '预算利用率', color: 'default', unit: 'percent', scope: 'campaign' },
};

export const AD_METRIC_KEYS = Object.keys(AD_METRICS);

export const AD_OPS: Record<string, DictEntry & { symbol: string }> = {
  gt: { label: '大于', color: 'default', symbol: '>' },
  gte: { label: '大于等于', color: 'default', symbol: '≥' },
  lt: { label: '小于', color: 'default', symbol: '<' },
  lte: { label: '小于等于', color: 'default', symbol: '≤' },
  eq: { label: '等于', color: 'default', symbol: '=' },
  between: { label: '介于', color: 'default', symbol: '区间' },
};

export const AD_ACTIONS: Record<string, DictEntry & { scope: 'targeting' | 'campaign' | 'both'; unit: 'percent' | 'amount' | 'none' }> = {
  pause: { label: '暂停', color: 'orange', scope: 'both', unit: 'none' },
  enable: { label: '启用', color: 'green', scope: 'both', unit: 'none' },
  raise_bid: { label: '提高出价', color: 'red', scope: 'targeting', unit: 'percent' },
  lower_bid: { label: '降低出价', color: 'green', scope: 'targeting', unit: 'percent' },
  set_bid: { label: '设置出价', color: 'blue', scope: 'targeting', unit: 'amount' },
  raise_budget: { label: '提高预算', color: 'red', scope: 'campaign', unit: 'percent' },
  lower_budget: { label: '降低预算', color: 'green', scope: 'campaign', unit: 'percent' },
  notify: { label: '发送提醒', color: 'purple', scope: 'both', unit: 'none' },
};

export const AD_ACTION_KEYS = Object.keys(AD_ACTIONS);

export const AD_LOG_ACTION: Record<string, DictEntry> = {
  create: { label: '新建', color: 'green' },
  update: { label: '编辑', color: 'blue' },
  pause: { label: '暂停', color: 'orange' },
  enable: { label: '启用', color: 'green' },
  archive: { label: '归档', color: 'default' },
  set_budget: { label: '调整预算', color: 'gold' },
  raise_budget: { label: '提高预算', color: 'red' },
  lower_budget: { label: '降低预算', color: 'green' },
  set_bid: { label: '设置出价', color: 'blue' },
  raise_bid: { label: '提高出价', color: 'red' },
  lower_bid: { label: '降低出价', color: 'green' },
  copy: { label: '跨店铺复制', color: 'geekblue' },
  convert: { label: '一键转投', color: 'cyan' },
  structure: { label: '批量建结构', color: 'purple' },
  negate: { label: '添加否定词', color: 'red' },
  apply_library: { label: '应用词库', color: 'green' },
  dayparting: { label: '分时调价', color: 'gold' },
  rank_grab: { label: '关键词抢位', color: 'volcano' },
  budget_rule: { label: '预算递增', color: 'gold' },
  budget_alert: { label: '预算提醒', color: 'orange' },
  sync: { label: '演示同步', color: 'cyan' },
  aba_sync: { label: 'ABA 同步', color: 'cyan' },
  rule: { label: '自动规则', color: 'geekblue' },
  ai: { label: 'AI 托管', color: 'purple' },
};

export const AD_LOG_SOURCE: Record<string, DictEntry> = {
  manual: { label: '手动操作', color: 'blue' },
  rule: { label: '自动规则', color: 'geekblue' },
  ai: { label: 'AI 托管', color: 'purple' },
  job: { label: '定时任务', color: 'default' },
  dayparting: { label: '分时策略', color: 'gold' },
  rank_grab: { label: '关键词抢位', color: 'volcano' },
  budget: { label: '预算规则', color: 'gold' },
  sync: { label: '演示同步', color: 'cyan' },
  library: { label: '词库', color: 'green' },
  structure: { label: '批量建结构', color: 'purple' },
};

export const RANK_PLACEMENT: Record<string, DictEntry> = {
  top_of_search: { label: '搜索结果顶部（首页前 3）', color: 'orange' },
  first_page: { label: '搜索结果首页', color: 'blue' },
  product_page: { label: '商品页面', color: 'cyan' },
};

export const RANK_JOB_STATE: Record<string, DictEntry> = {
  running: { label: '运行中', color: 'green' },
  paused: { label: '已暂停', color: 'orange' },
  completed: { label: '已达标', color: 'blue' },
  failed: { label: '异常', color: 'red' },
};

export const LIBRARY_TYPE: Record<string, DictEntry> = {
  target: { label: '投放词', color: 'green' },
  negative: { label: '否定词', color: 'red' },
};

export const LIBRARY_SOURCE: Record<string, DictEntry> = {
  manual: { label: '手动添加', color: 'blue' },
  campaign: { label: '活动收录', color: 'geekblue' },
  aba: { label: 'ABA 热搜词', color: 'orange' },
  asin_reverse: { label: 'ASIN 反查', color: 'cyan' },
  research: { label: '关键词调研', color: 'purple' },
  ai: { label: 'AI 推荐', color: 'purple' },
};

export const SUGGESTION_STATUS: Record<string, DictEntry> = {
  pending: { label: '待处理', color: 'orange' },
  applied: { label: '已采纳', color: 'green' },
  dismissed: { label: '已忽略', color: 'default' },
};

/** quadrant names of the keyword analysis (x = clicks or spend, y = CVR or ACOS) */
export const QUADRANT: Record<string, DictEntry> = {
  core: { label: '核心词', color: 'green' },
  optimize: { label: '待优化', color: 'orange' },
  potential: { label: '潜力词', color: 'blue' },
  watch: { label: '观察', color: 'default' },
};

export const ACOS_BUCKETS: Array<{ key: string; label: string; color: string }> = [
  { key: 'excellent', label: '0 – 15%', color: '#16a34a' },
  { key: 'good', label: '15 – 25%', color: '#2563eb' },
  { key: 'fair', label: '25 – 35%', color: '#eab308' },
  { key: 'high', label: '35 – 50%', color: '#f97316' },
  { key: 'loss', label: '50% 以上', color: '#dc2626' },
  { key: 'no_sales', label: '有花费无成交', color: '#94a3b8' },
];

/** the six AMC analysis models (definitions; numbers are demo-computed on the server) */
export const AMC_MODELS: Array<{ key: string; name: string; description: string; outputs: string[] }> = [
  { key: 'cross_purchase', name: '交叉购买分析', description: '分析同一买家在不同 SPU / 品类之间的交叉购买组合，发现捆绑销售与关联投放机会。', outputs: ['交叉购买组合', '组合购买人数', '交叉购买率'] },
  { key: 'ad_overlap', name: '广告重合度分析', description: '度量 SP / SB / SD 三类广告触达人群的重合比例，评估各广告类型的增量触达与预算分配。', outputs: ['各类型触达人数', '两两重合率', '独占触达率'] },
  { key: 'path', name: '转化路径分析', description: '还原买家从首次广告触点到下单的路径分布，识别助攻渠道与主推渠道。', outputs: ['路径分布', '平均触点数', '助攻占比'] },
  { key: 'time_to_convert', name: '转化时间分析', description: '从首次广告点击到下单的时间分布，指导再营销窗口与归因周期设置。', outputs: ['转化时长分布', '中位转化时长', '7 日转化占比'] },
  { key: 'new_to_brand', name: '新客占比分析', description: '各广告类型带来的新客（NTB）订单与销售额占比及趋势。', outputs: ['新客订单占比', '新客销售额', 'NTB 率趋势'] },
  { key: 'audience_lifecycle', name: '受众生命周期分析', description: '按潜在 / 新客 / 复购 / 忠诚 / 流失阶段划分受众规模与价值，指导人群包投放。', outputs: ['各阶段人数', '阶段销售额', '阶段留存率'] },
];

export interface AudienceRule {
  event: 'purchase' | 'add_to_cart' | 'detail_page_view' | 'category_page_view' | 'competitor_asin_view' | 'brand_search';
  window_days: number;
  new_to_brand?: boolean;
  min_orders?: number;
  min_spend?: number;
  category?: string;
}

export interface AudienceDefinition {
  include: AudienceRule[];
  exclude?: AudienceRule[];
}

/** 9 ready-made audience templates (Amazon Marketing Cloud style rule audiences) */
export const AUDIENCE_TEMPLATES: Array<{ key: string; name: string; description: string; definition: AudienceDefinition }> = [
  { key: 'ntb_purchasers', name: '新客购买人群', description: '最近 90 天内首次购买本品牌商品的买家（New-to-Brand）', definition: { include: [{ event: 'purchase', window_days: 90, new_to_brand: true }] } },
  { key: 'repeat_purchasers', name: '复购买家', description: '最近 365 天内购买 2 次及以上的买家', definition: { include: [{ event: 'purchase', window_days: 365, min_orders: 2 }] } },
  { key: 'loyal_customers', name: '忠诚客户', description: '最近 180 天内购买 3 次及以上且累计消费 ≥ 150 的买家', definition: { include: [{ event: 'purchase', window_days: 180, min_orders: 3, min_spend: 150 }] } },
  { key: 'lapsed_customers', name: '流失客户', description: '540 天内买过、但最近 90 天没有任何购买的买家', definition: { include: [{ event: 'purchase', window_days: 540, min_orders: 1 }], exclude: [{ event: 'purchase', window_days: 90 }] } },
  { key: 'cart_abandoners', name: '加购未购买', description: '最近 14 天加入购物车但尚未下单的买家', definition: { include: [{ event: 'add_to_cart', window_days: 14 }], exclude: [{ event: 'purchase', window_days: 14 }] } },
  { key: 'viewed_not_purchased', name: '浏览未购买', description: '最近 30 天浏览商品详情页、365 天内未购买的买家', definition: { include: [{ event: 'detail_page_view', window_days: 30 }], exclude: [{ event: 'purchase', window_days: 365 }] } },
  { key: 'category_interest', name: '品类兴趣人群', description: '最近 30 天浏览过相关品类页面的买家', definition: { include: [{ event: 'category_page_view', window_days: 30 }] } },
  { key: 'competitor_shoppers', name: '竞品浏览人群', description: '最近 60 天浏览过竞品 ASIN 详情页、且未购买本品牌的买家', definition: { include: [{ event: 'competitor_asin_view', window_days: 60 }], exclude: [{ event: 'purchase', window_days: 365 }] } },
  { key: 'high_value', name: '高价值客户', description: '最近 365 天累计消费 ≥ 200 的买家', definition: { include: [{ event: 'purchase', window_days: 365, min_spend: 200 }] } },
];

export const AUDIENCE_EVENTS: Record<string, string> = {
  purchase: '购买',
  add_to_cart: '加购',
  detail_page_view: '浏览商品详情页',
  category_page_view: '浏览品类页',
  competitor_asin_view: '浏览竞品详情页',
  brand_search: '品牌词搜索',
};

/** readable label of a targeting expression (`ad_targets.expression`) */
export function targetLabel(expression: unknown): string {
  const expr = (typeof expression === 'string' ? safeParse(expression) : expression) as { type?: string; value?: string } | null;
  if (!expr || typeof expr !== 'object') return '-';
  if (expr.type === 'asin') return `ASIN ${expr.value ?? ''}`;
  if (expr.type === 'category') return `品类 · ${expr.value ?? ''}`;
  if (expr.type === 'auto') return AUTO_TARGETING[expr.value ?? '']?.label ?? String(expr.value ?? '自动');
  return String(expr.value ?? '-');
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Human readable rule condition, e.g. `ACOS > 50%` (window in days). */
export function describeCondition(c: { metric: string; op: string; value: number | [number, number]; window_days?: number }): string {
  const m = AD_METRICS[c.metric];
  const op = AD_OPS[c.op]?.symbol ?? c.op;
  const fmt = (v: number): string => (m?.unit === 'percent' ? `${round1(v * 100)}%` : m?.unit === 'amount' || m?.unit === 'ratio' ? String(v) : String(v));
  const valueText = c.op === 'between' && Array.isArray(c.value) ? `${fmt(c.value[0])} ~ ${fmt(c.value[1])}` : fmt(Array.isArray(c.value) ? c.value[0] : c.value);
  return `${m?.label ?? c.metric} ${op} ${valueText}${c.window_days ? `（近 ${c.window_days} 天）` : ''}`;
}

/** Human readable rule action, e.g. `降低出价 10%（不低于 0.20）`. */
export function describeAction(a: { type: string; value?: number; min?: number; max?: number }): string {
  const d = AD_ACTIONS[a.type];
  if (!d) return a.type;
  if (d.unit === 'none') return d.label;
  const main = `${d.label} ${d.unit === 'percent' ? `${a.value ?? 0}%` : `→ ${a.value ?? 0}`}`;
  const limits = [a.min !== undefined ? `不低于 ${a.min}` : '', a.max !== undefined ? `不超过 ${a.max}` : ''].filter(Boolean).join('，');
  return limits ? `${main}（${limits}）` : main;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
