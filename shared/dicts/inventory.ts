/** 状态字典：库存与单据 */
export type DictEntry = { label: string; color: string };

export const WAREHOUSE_TYPES: Record<string, DictEntry> = {
  local: { label: '本地仓', color: 'blue' },
  overseas: { label: '海外仓', color: 'cyan' },
  fba: { label: 'FBA', color: 'geekblue' },
  awd: { label: 'AWD', color: 'purple' },
  platform: { label: '平台仓', color: 'orange' },
  third_party: { label: '三方仓', color: 'gold' },
  virtual: { label: '虚拟仓', color: 'default' },
};

export const DOC_STATUS: Record<string, DictEntry> = {
  draft: { label: '草稿', color: 'default' },
  pending_approval: { label: '审批中', color: 'processing' },
  approved: { label: '已审批', color: 'blue' },
  rejected: { label: '已驳回', color: 'red' },
  posted: { label: '已过账', color: 'green' },
  in_transit: { label: '运输中', color: 'orange' },
  received: { label: '已签收', color: 'green' },
  cancelled: { label: '已取消', color: 'default' },
};

export const STOCKTAKE_STATUS: Record<string, DictEntry> = {
  pending: { label: '待盘点', color: 'orange' },
  counting: { label: '盘点中', color: 'processing' },
  completed: { label: '已完成', color: 'green' },
  cancelled: { label: '已取消', color: 'default' },
};

export const QC_STATUS: Record<string, DictEntry> = {
  pending: { label: '待检', color: 'orange' },
  passed: { label: '全部合格', color: 'green' },
  partial: { label: '部分不合格', color: 'gold' },
  failed: { label: '不合格', color: 'red' },
};

export const AWD_STATUS: Record<string, DictEntry> = {
  requested: { label: '已申请', color: 'default' },
  processing: { label: '处理中', color: 'processing' },
  shipped: { label: '运输中', color: 'orange' },
  received: { label: '已签收', color: 'green' },
  closed: { label: '已关闭', color: 'default' },
  cancelled: { label: '已取消', color: 'default' },
};

export const MOVEMENT_TYPES: Record<string, DictEntry> = {
  opening: { label: '期初', color: 'default' },
  purchase_in: { label: '采购入库', color: 'green' },
  sale_out: { label: '销售出库', color: 'geekblue' },
  shipment_out: { label: 'FBA 发货出库', color: 'blue' },
  fba_in: { label: 'FBA 入库', color: 'cyan' },
  transfer_in: { label: '调拨入库', color: 'lime' },
  transfer_out: { label: '调拨出库', color: 'orange' },
  adjust: { label: '库存调整', color: 'purple' },
  count_gain: { label: '盘盈', color: 'green' },
  count_loss: { label: '盘亏', color: 'red' },
  return_in: { label: '退货入库', color: 'cyan' },
  removal_in: { label: '移除入库', color: 'default' },
  processing_in: { label: '加工入库', color: 'lime' },
  processing_out: { label: '加工领料', color: 'gold' },
  overseas_in: { label: '海外仓入库', color: 'cyan' },
  overseas_out: { label: '海外仓出库', color: 'orange' },
  other_in: { label: '其他入库', color: 'default' },
  other_out: { label: '其他出库', color: 'default' },
  awd_in: { label: 'AWD 入库', color: 'purple' },
  awd_out: { label: 'AWD 出库', color: 'purple' },
  damage_in: { label: '转残次', color: 'red' },
  damage_out: { label: '残次出库', color: 'red' },
};

export const AGE_BUCKETS = ['0-30天', '31-60天', '61-90天', '91-180天', '181-365天', '365天以上'];
export const AGE_COLORS = ['#10b981', '#22c55e', '#eab308', '#f97316', '#ef4444', '#991b1b'];

export function dictOptions(dict: Record<string, DictEntry>): Array<{ value: string; label: string; color?: string }> {
  return Object.entries(dict).map(([value, v]) => ({ value, label: v.label, color: v.color }));
}
