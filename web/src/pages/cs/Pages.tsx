import { useLocation } from 'react-router-dom';
import { Alert } from 'antd';
import { useUiStore } from '../../stores/auth.ts';
import {
  BusinessPage,
  storeField,
  type BusinessSpec,
} from '../../components/BusinessPage.tsx';
import type { FieldDef } from '../../components/fields.ts';
const text = (name: string, label: string, required = true): FieldDef => ({
  name,
  label,
  type: 'text',
  required,
});
const num = (name: string, label: string): FieldDef => ({
  name,
  label,
  type: 'number',
  required: true,
  min: 1,
});
const base = '/api/cs';
const specs: Record<string, BusinessSpec> = {
  messages: {
    title: '邮件中心',
    desc: '处理本地导入和演示买家邮件；回复只进入演示发件箱，不会向真实买家发送。',
    endpoint: `${base}/messages`,
    perm: 'cs:message',
    readOnly: true,
    exportable: true,
    columns: [
      { key: 'subject', label: '主题', width: 250 },
      { key: 'buyer_email', label: '买家邮箱', width: 220 },
      { key: 'direction', label: '方向' },
      { key: 'status', label: '状态' },
      { key: 'body', label: '正文', width: 300 },
      { key: 'mode', label: '模式' },
    ],
    actions: [
      {
        label: '标记已读',
        path: `${base}/messages/:id/read`,
        visible: (r) => r.status === 'unread',
      },
      {
        label: '演示回复',
        path: `${base}/messages/:id/reply`,
        fields: [
          { name: 'body', label: '回复内容', type: 'textarea', required: true },
        ],
        visible: (r) => r.direction === 'inbound',
      },
    ],
  },
  'care-rules': {
    title: '关怀邮件',
    desc: '配置发货后关怀规则，支持订单号和买家姓名变量；只在本地演示发件箱生成记录。',
    endpoint: `${base}/care-rules`,
    perm: 'cs:care_email',
    columns: [
      { key: 'name', label: '规则名称' },
      { key: 'delay_days', label: '发货后天数' },
      { key: 'subject', label: '主题' },
      { key: 'enabled', label: '启用' },
    ],
    fields: [
      storeField,
      text('name', '规则名称'),
      { ...num('delay_days', '发货后天数'), min: 0, defaultValue: 3 },
      text('subject', '主题'),
      {
        name: 'body',
        label: '正文，可使用 {{order_no}} / {{buyer_name}}',
        type: 'textarea',
        required: true,
      },
      { name: 'enabled', label: '启用', type: 'switch', defaultValue: true },
    ],
    actions: [{ label: '运行演示规则', path: `${base}/care-rules/:id/run` }],
  },
  'email-stats': {
    title: '邮件统计',
    desc: '统计收到、回复和未读邮件，以及平均回复时长。',
    endpoint: `${base}/email-stats`,
    perm: 'cs:email_stat',
    readOnly: true,
    columns: [
      { key: 'inbound', label: '收到邮件' },
      { key: 'outbound', label: '演示发件' },
      { key: 'unread', label: '未读' },
      { key: 'replied', label: '已回复' },
      { key: 'reply_rate', label: '回复率', kind: 'percent' },
      { key: 'average_reply_hours', label: '平均回复小时', kind: 'number' },
    ],
  },
  reviews: {
    title: 'Review 管理',
    desc: '管理商品评价、处理进度和主题分类；当前自动分类使用明确的关键词规则。',
    endpoint: `${base}/reviews`,
    perm: 'cs:review',
    exportable: true,
    columns: [
      { key: 'asin', label: 'ASIN' },
      { key: 'rating', label: '星级' },
      { key: 'title', label: '标题' },
      { key: 'content', label: '评价内容', width: 300 },
      { key: 'sentiment', label: '情感' },
      { key: 'topics', label: '主题' },
      { key: 'status', label: '处理状态' },
    ],
    fields: [
      storeField,
      text('asin', 'ASIN'),
      { ...num('rating', '星级'), max: 5 },
      text('title', '标题'),
      { name: 'content', label: '评价内容', type: 'textarea', required: true },
      { name: 'review_date', label: '评价日期', type: 'date', required: true },
      {
        name: 'status',
        label: '处理状态',
        type: 'select',
        defaultValue: 'new',
        options: [
          { value: 'new', label: '新评价' },
          { value: 'processing', label: '处理中' },
          { value: 'resolved', label: '已处理' },
        ],
      },
    ],
    actions: [{ label: '重新分类', path: `${base}/reviews/:id/analyze` }],
  },
  voice: {
    title: '买家之声',
    desc: '记录 ASIN 的买家负面体验率和退货原因，辅助发现质量与配送问题。',
    endpoint: `${base}/voice`,
    perm: 'cs:voc',
    exportable: true,
    columns: [
      { key: 'asin', label: 'ASIN' },
      { key: 'ncx_rate', label: '负面体验率', kind: 'percent' },
      { key: 'orders', label: '订单数' },
      { key: 'returns', label: '退货数' },
      { key: 'health', label: '健康状态' },
      { key: 'reason', label: '主要原因' },
    ],
    fields: [
      storeField,
      text('asin', 'ASIN'),
      {
        name: 'ncx_rate',
        label: '负面体验率（0—1）',
        type: 'number',
        required: true,
        min: 0,
        max: 1,
        precision: 4,
      },
      { ...num('orders', '订单数'), min: 0 },
      { ...num('returns', '退货数'), min: 0 },
      {
        name: 'health',
        label: '健康状态',
        type: 'select',
        defaultValue: 'good',
        options: [
          ['good', '良好'],
          ['fair', '一般'],
          ['poor', '较差'],
          ['very_poor', '很差'],
        ].map(([value, label]) => ({ value: value!, label })),
      },
      text('reason', '主要原因', false),
      { name: 'date', label: '日期', type: 'date', required: true },
    ],
  },
  rma: {
    title: 'RMA 退货管理',
    desc: '根据订单商品申请退货，签收后真实记入指定仓库库存；重复签收和超量退货会被拒绝。',
    endpoint: `${base}/rma`,
    perm: 'cs:rma',
    disableEdit: true,
    columns: [
      { key: 'rma_no', label: '退货单号' },
      { key: 'order_id', label: '订单 ID' },
      { key: 'sku_id', label: 'SKU ID' },
      { key: 'qty', label: '数量' },
      { key: 'reason', label: '原因' },
      { key: 'status', label: '状态' },
    ],
    fields: [
      storeField,
      num('order_id', '订单 ID'),
      {
        name: 'sku_id',
        label: 'SKU',
        type: 'remoteSelect',
        required: true,
        remote: {
          endpoint: '/api/catalog/skus/options',
          labelKey: ['sku', 'name'],
        },
      },
      num('qty', '退货数量'),
      text('reason', '退货原因'),
    ],
    actions: [
      {
        label: '签收入库',
        path: `${base}/rma/:id/receive`,
        visible: (r) => r.status === 'requested',
        fields: [
          {
            name: 'warehouse_id',
            label: '收货仓',
            type: 'remoteSelect',
            required: true,
            remote: { endpoint: '/api/inventory/warehouses/options' },
          },
        ],
      },
    ],
  },
  tickets: {
    title: '售后工单',
    desc: '分配负责人、记录问题和处理结果。',
    endpoint: `${base}/tickets`,
    perm: 'cs:ticket',
    columns: [
      { key: 'subject', label: '主题', width: 220 },
      { key: 'description', label: '问题描述', width: 300 },
      { key: 'priority', label: '优先级' },
      { key: 'status', label: '状态' },
      { key: 'assignee_id', label: '负责人 ID' },
      { key: 'resolution', label: '处理结果', width: 240 },
    ],
    fields: [
      storeField,
      text('subject', '主题'),
      {
        name: 'description',
        label: '问题描述',
        type: 'textarea',
        required: true,
      },
      {
        name: 'priority',
        label: '优先级',
        type: 'select',
        defaultValue: 'normal',
        options: [
          ['low', '低'],
          ['normal', '普通'],
          ['high', '高'],
          ['urgent', '紧急'],
        ].map(([value, label]) => ({ value: value!, label })),
      },
      {
        name: 'assignee_id',
        label: '负责人',
        type: 'remoteSelect',
        remote: { endpoint: '/api/system/users/options' },
      },
    ],
    actions: [
      {
        label: '解决工单',
        path: `${base}/tickets/:id/resolve`,
        visible: (r) => r.status !== 'resolved',
        fields: [
          {
            name: 'resolution',
            label: '处理结果',
            type: 'textarea',
            required: true,
          },
        ],
      },
    ],
  },
  invoices: {
    title: '买家发票',
    desc: '根据订单生成可打印商业发票，保留商品、金额和买家开票信息。',
    endpoint: `${base}/invoices`,
    perm: 'cs:invoice',
    columns: [
      { key: 'invoice_no', label: '发票号' },
      { key: 'order_id', label: '订单 ID' },
      { key: 'company', label: '抬头' },
      { key: 'vat_no', label: 'VAT 税号' },
      { key: 'address', label: '地址' },
    ],
    fields: [
      storeField,
      num('order_id', '订单 ID'),
      text('company', '发票抬头'),
      text('vat_no', 'VAT 税号', false),
      text('address', '地址', false),
    ],
    actions: [
      {
        label: '下载打印稿',
        path: `${base}/invoices/:id/print`,
        download: true,
        perm: 'cs:invoice:read',
      },
    ],
  },
};
export default function CsPages() {
  const key = useLocation().pathname.split('/').at(-1)!;
  const storeId = useUiStore((state) => state.storeId);
  const spec = specs[key]!;
  const selectedSpec: BusinessSpec = key === 'messages' && storeId ? {
    ...spec,
    importConfig: {
      title: '导入买家邮件',
      params: { store_id: String(storeId) },
      template: ['subject', 'body', 'buyer_email'],
      help: '导入当前店铺的模拟邮件；必填列：subject（主题）、body（正文）、buyer_email（买家邮箱）。',
    },
  } : spec;
  return <>
    {key === 'messages' && !storeId && <Alert type="info" showIcon message="先在顶部选择店铺，即可导入该店铺的买家邮件。" style={{ marginBottom: 12 }} />}
    <BusinessPage key={`${key}-${storeId ?? 'all'}`} spec={selectedSpec} />
  </>;
}
