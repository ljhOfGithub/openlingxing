/** Status dictionaries for the sales module (labels + antd tag colors). */
export type DictEntry = { label: string; color: string };

export const ORDER_STATUS: Record<string, DictEntry> = {
  // Amazon
  pending: { label: '待处理', color: 'orange' },
  unshipped: { label: '未发货', color: 'gold' },
  partially_shipped: { label: '部分发货', color: 'lime' },
  shipped: { label: '已发货', color: 'green' },
  canceled: { label: '已取消', color: 'default' },
  returned: { label: '已退货', color: 'red' },
  // multi-platform FBM pipeline
  unpaid: { label: '未付款', color: 'default' },
  awaiting_shipment: { label: '待发货', color: 'orange' },
  awaiting_logistics: { label: '待物流下单', color: 'gold' },
  logistics_exception: { label: '下单异常', color: 'red' },
  awaiting_label: { label: '待打单', color: 'purple' },
  shipping: { label: '发货中', color: 'blue' },
  delivered: { label: '已签收', color: 'cyan' },
  cancelled: { label: '已取消', color: 'default' },
};

export const ORDER_EXCEPTION: Record<string, DictEntry> = {
  late_ship: { label: '发货超时', color: 'red' },
  address: { label: '地址异常', color: 'orange' },
  undeliverable: { label: '无法投递', color: 'magenta' },
  payment: { label: '付款异常', color: 'volcano' },
  logistics: { label: '物流异常', color: 'gold' },
};

export const LISTING_STATUS: Record<string, DictEntry> = {
  active: { label: '在售', color: 'green' },
  inactive: { label: '未在售', color: 'default' },
  suppressed: { label: '被抑制', color: 'red' },
  closed: { label: '已关闭', color: 'default' },
};

export const PROMO_TYPES: Record<string, DictEntry> = {
  deal: { label: '秒杀 / Deal', color: 'red' },
  coupon: { label: '优惠券', color: 'orange' },
  promo_code: { label: '促销码', color: 'blue' },
  prime_exclusive: { label: 'Prime 专享折扣', color: 'geekblue' },
  bogo: { label: '买一赠一', color: 'purple' },
};

export const PROMO_STATUS: Record<string, DictEntry> = {
  scheduled: { label: '未开始', color: 'default' },
  active: { label: '进行中', color: 'green' },
  ended: { label: '已结束', color: 'default' },
  cancelled: { label: '已取消', color: 'red' },
};

export const ORDER_RULE_TYPES: Record<string, DictEntry> = {
  merge: { label: '合并订单', color: 'blue' },
  split: { label: '拆分订单', color: 'purple' },
  auto_ship: { label: '自动标发', color: 'green' },
  assign_warehouse: { label: '分配仓库', color: 'cyan' },
  assign_shipping: { label: '分配物流', color: 'gold' },
  flag_exception: { label: '标记异常', color: 'red' },
  add_tag: { label: '添加标签', color: 'geekblue' },
};

export const WAVE_STATUS: Record<string, DictEntry> = {
  pending: { label: '待拣货', color: 'orange' },
  picking: { label: '拣货中', color: 'blue' },
  picked: { label: '已拣货', color: 'cyan' },
  packed: { label: '已打包', color: 'green' },
  shipped: { label: '已出库', color: 'default' },
  cancelled: { label: '已取消', color: 'red' },
};

export const REMOVAL_TYPES: Record<string, DictEntry> = {
  return: { label: '退回', color: 'blue' },
  disposal: { label: '弃置', color: 'default' },
  liquidate: { label: '清货', color: 'purple' },
};

export const REMOVAL_STATUS: Record<string, DictEntry> = {
  requested: { label: '已申请', color: 'orange' },
  processing: { label: '处理中', color: 'blue' },
  shipped: { label: '运输中', color: 'cyan' },
  completed: { label: '已完成', color: 'green' },
  cancelled: { label: '已取消', color: 'default' },
};

export const OPS_LOG_TYPES: Record<string, DictEntry> = {
  note: { label: '备注', color: 'default' },
  price: { label: '调价', color: 'gold' },
  ad: { label: '广告调整', color: 'blue' },
  stock: { label: '库存', color: 'cyan' },
  promotion: { label: '促销', color: 'purple' },
  listing: { label: 'Listing 优化', color: 'geekblue' },
};

export const RETURN_REASONS = ['尺寸不合', '与描述不符', '质量问题', '不喜欢/改变主意', '发错货', '运输损坏', '缺少配件', '到货太晚', '重复下单', '其他'];

export function dictOptions(dict: Record<string, DictEntry>): Array<{ value: string; label: string; color: string }> {
  return Object.entries(dict).map(([value, v]) => ({ value, label: v.label, color: v.color }));
}
