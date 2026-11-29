/** 采购模块状态字典 */
import type { DictEntry } from './inventory.ts';

export const PO_STATUS: Record<string, DictEntry> = {
  draft: { label: '草稿', color: 'default' },
  pending_approval: { label: '审批中', color: 'processing' },
  approved: { label: '已审批', color: 'blue' },
  partially_received: { label: '部分收货', color: 'orange' },
  received: { label: '已收货', color: 'green' },
  closed: { label: '已关闭', color: 'default' },
  cancelled: { label: '已取消', color: 'default' },
  rejected: { label: '已驳回', color: 'red' },
};

export const PR_STATUS: Record<string, DictEntry> = {
  draft: { label: '草稿', color: 'default' },
  pending_approval: { label: '审批中', color: 'processing' },
  approved: { label: '待付款', color: 'blue' },
  paid: { label: '已付款', color: 'green' },
  rejected: { label: '已驳回', color: 'red' },
  cancelled: { label: '已取消', color: 'default' },
};

export const PR_TYPE: Record<string, DictEntry> = {
  deposit: { label: '预付款', color: 'orange' },
  balance: { label: '尾款', color: 'blue' },
  full: { label: '全款', color: 'green' },
};

export const RETURN_STATUS: Record<string, DictEntry> = {
  requested: { label: '已申请', color: 'orange' },
  approved: { label: '已同意', color: 'blue' },
  shipped: { label: '已退回', color: 'cyan' },
  completed: { label: '已完成', color: 'green' },
  closed: { label: '已关闭', color: 'default' },
  cancelled: { label: '已取消', color: 'default' },
};

export const PROC_STATUS: Record<string, DictEntry> = {
  draft: { label: '草稿', color: 'default' },
  pending_approval: { label: '审批中', color: 'processing' },
  approved: { label: '已审批', color: 'blue' },
  in_progress: { label: '加工中', color: 'orange' },
  completed: { label: '已完成', color: 'green' },
  cancelled: { label: '已取消', color: 'default' },
  rejected: { label: '已驳回', color: 'red' },
};

export const PLAN_STATUS: Record<string, DictEntry> = {
  draft: { label: '草稿', color: 'default' },
  ordered: { label: '已转采购单', color: 'green' },
  closed: { label: '已关闭', color: 'default' },
};

export const SUPPLIER_TYPES: Record<string, DictEntry> = {
  factory: { label: '工厂', color: 'blue' },
  trader: { label: '贸易商', color: 'cyan' },
  '1688': { label: '1688 商家', color: 'orange' },
  individual: { label: '个体', color: 'default' },
};

export const PAY_METHODS: Record<string, string> = { bank: '银行转账', alipay: '支付宝', wechat: '微信', '1688': '1688 诚e赊/担保', other: '其他' };

export { dictOptions } from './inventory.ts';
