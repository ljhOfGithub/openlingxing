/** 物流 / 发货 / 补货 状态字典 */
import type { DictEntry } from './inventory.ts';

export const CARRIER_TYPES: Record<string, DictEntry> = {
  parcel: { label: '自发货小包', color: 'blue' },
  first_leg: { label: '头程物流', color: 'cyan' },
  overseas: { label: '海外仓', color: 'purple' },
  custom: { label: '清关行', color: 'gold' },
};

export const CHANNEL_KINDS: Record<string, DictEntry> = {
  parcel: { label: '邮政小包', color: 'blue' },
  express: { label: '商业快递', color: 'geekblue' },
  air: { label: '空运专线', color: 'cyan' },
  sea: { label: '海运', color: 'purple' },
  truck: { label: '陆运', color: 'orange' },
  postal: { label: '邮政', color: 'default' },
};

export const FL_STATUS: Record<string, DictEntry> = {
  quoted: { label: '已报价', color: 'default' },
  booked: { label: '已订舱', color: 'processing' },
  picked_up: { label: '已提货', color: 'blue' },
  in_transit: { label: '运输中', color: 'orange' },
  delivered: { label: '已签收', color: 'green' },
  closed: { label: '已结算', color: 'default' },
  cancelled: { label: '已取消', color: 'default' },
};

export const RECON_STATUS: Record<string, DictEntry> = {
  pending: { label: '待确认', color: 'orange' },
  confirmed: { label: '已确认', color: 'green' },
  disputed: { label: '有异议', color: 'red' },
  closed: { label: '已关闭', color: 'default' },
};

export const SHIP_STATUS: Record<string, DictEntry> = {
  draft: { label: '草稿', color: 'default' },
  pending_approval: { label: '审批中', color: 'processing' },
  packing: { label: '装箱中', color: 'orange' },
  label_created: { label: '待发货', color: 'blue' },
  in_transit: { label: '运输中', color: 'orange' },
  checked_in: { label: '已到仓', color: 'cyan' },
  delivered: { label: '已签收', color: 'green' },
  closed: { label: '已关闭', color: 'default' },
  cancelled: { label: '已取消', color: 'default' },
  rejected: { label: '已驳回', color: 'red' },
};

export const OS_STATUS: Record<string, DictEntry> = {
  draft: { label: '草稿', color: 'default' },
  pending_approval: { label: '审批中', color: 'processing' },
  approved: { label: '已审批', color: 'blue' },
  packing: { label: '装箱中', color: 'orange' },
  in_transit: { label: '运输中', color: 'orange' },
  received: { label: '已签收', color: 'green' },
  cancelled: { label: '已取消', color: 'default' },
  rejected: { label: '已驳回', color: 'red' },
};

export const RISK: Record<string, DictEntry> = {
  high: { label: '高风险', color: 'red' },
  medium: { label: '中风险', color: 'orange' },
  low: { label: '低风险', color: 'blue' },
  none: { label: '正常', color: 'green' },
};

export const REPLENISH_CHANNELS: Record<string, DictEntry> = {
  express: { label: '快递', color: 'geekblue' },
  air: { label: '空运', color: 'cyan' },
  sea: { label: '海运', color: 'purple' },
};

export const TRACK_STATUS: Record<string, DictEntry> = {
  picked_up: { label: '已揽收', color: 'blue' },
  departed: { label: '已发出', color: 'blue' },
  in_transit: { label: '运输中', color: 'orange' },
  arrived: { label: '已到达', color: 'cyan' },
  customs: { label: '清关中', color: 'gold' },
  customs_cleared: { label: '清关完成', color: 'cyan' },
  out_for_delivery: { label: '派送中', color: 'orange' },
  delivered: { label: '已签收', color: 'green' },
};

export { dictOptions } from './inventory.ts';
