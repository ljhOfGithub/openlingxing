import { useLocation } from 'react-router-dom';
import {
  BusinessPage,
  storeField,
  type BusinessSpec,
} from '../../components/BusinessPage.tsx';
const base = '/api/platform';
const specs: Record<string, BusinessSpec> = {
  templates: {
    title: '刊登模板',
    desc: '按平台保存标题、描述和价格系数，用于生成本地刊登草稿。',
    endpoint: `${base}/templates`,
    perm: 'platform:publish_template',
    columns: [
      { key: 'name', label: '模板名称', width: 250 },
      { key: 'platform', label: '平台' },
      { key: 'title_suffix', label: '标题后缀' },
      { key: 'price_multiplier', label: '价格系数' },
    ],
    fields: [
      { name: 'name', label: '名称', type: 'text', required: true },
      {
        name: 'platform',
        label: '平台',
        type: 'select',
        required: true,
        options: ['amazon', 'temu', 'tiktok', 'shopify'].map((value) => ({
          value,
          label: value,
        })),
      },
      { name: 'title_suffix', label: '标题后缀', type: 'text' },
      { name: 'description', label: '产品描述', type: 'textarea' },
      {
        name: 'price_multiplier',
        label: '价格系数',
        type: 'number',
        min: 0.01,
        defaultValue: 1,
      },
    ],
  },
  publish: {
    title: '本地刊登草稿',
    desc: '选择真实 SKU 和平台模板生成草稿，再创建本地 Listing；不会向真实平台发布。',
    endpoint: `${base}/publish`,
    perm: 'platform:publish_task',
    disableEdit: true,
    columns: [
      { key: 'id', label: '任务 ID' },
      { key: 'store_id', label: '店铺 ID' },
      { key: 'template_id', label: '模板 ID' },
      { key: 'sku_ids', label: 'SKU ID 列表' },
      { key: 'status', label: '状态' },
      { key: 'mode', label: '模式' },
    ],
    fields: [
      storeField,
      {
        name: 'template_id',
        label: '刊登模板',
        type: 'remoteSelect',
        required: true,
        remote: { endpoint: `${base}/templates` },
      },
      {
        name: 'sku_ids',
        label: '商品 SKU',
        type: 'remoteMultiSelect',
        required: true,
        remote: {
          endpoint: '/api/catalog/skus/options',
          labelKey: ['sku', 'name'],
        },
      },
    ],
    actions: [
      {
        label: '生成草稿',
        path: `${base}/publish/:id/build`,
        visible: (r) => r.status !== 'local_created',
      },
      {
        label: '创建本地 Listing',
        path: `${base}/publish/:id/create-local`,
        visible: (r) => r.status === 'draft_ready',
      },
    ],
  },
  'stock-rules': {
    title: '库存同步规则',
    desc: '按仓库可用量、占用量、安全库存和比例计算店铺本地可售库存；不会提交真实平台。',
    endpoint: `${base}/stock-rules`,
    perm: 'platform:stock_sync',
    columns: [
      { key: 'name', label: '规则名称', width: 240 },
      { key: 'warehouse_id', label: '来源仓 ID' },
      { key: 'safety_qty', label: '安全库存' },
      { key: 'ratio', label: '同步比例' },
      { key: 'enabled', label: '启用' },
      { key: 'last_run_at', label: '最近执行', kind: 'date' },
    ],
    fields: [
      storeField,
      { name: 'name', label: '规则名称', type: 'text', required: true },
      {
        name: 'warehouse_id',
        label: '库存来源仓',
        type: 'remoteSelect',
        required: true,
        remote: { endpoint: '/api/inventory/warehouses/options' },
      },
      {
        name: 'safety_qty',
        label: '安全库存',
        type: 'number',
        min: 0,
        defaultValue: 5,
      },
      {
        name: 'ratio',
        label: '同步比例（0—1）',
        type: 'number',
        min: 0,
        max: 1,
        defaultValue: 1,
        precision: 2,
      },
      { name: 'enabled', label: '启用', type: 'switch', defaultValue: false },
    ],
    actions: [
      {
        label: '更新本地库存',
        path: `${base}/stock-rules/:id/run`,
        visible: (r) => r.enabled,
      },
    ],
  },
  'sync-runs': {
    title: '数据同步记录',
    desc: '查看本地演示检查结果。真实 Amazon、Temu、TikTok、Shopify 连接器尚未配置，不会把本地统计冒充外部同步。',
    endpoint: `${base}/sync-runs`,
    perm: 'platform:sync',
    readOnly: true,
    columns: [
      { key: 'store_id', label: '店铺 ID' },
      { key: 'kind', label: '检查类型' },
      { key: 'status', label: '结果' },
      { key: 'count', label: '本地记录数' },
      { key: 'message', label: '说明', width: 360 },
    ],
    toolbarActions: [
      {
        label: '检查本地演示数据',
        path: `${base}/sync`,
        fields: [
          storeField,
          {
            name: 'kind',
            label: '数据类型',
            type: 'select',
            defaultValue: 'orders',
            options: [
              { value: 'orders', label: '订单' },
              { value: 'listings', label: 'Listing' },
              { value: 'stock', label: '库存' },
            ],
          },
        ],
      },
    ],
  },
  stocking: {
    title: '平台仓备货',
    desc: '管理本地仓到平台仓的备货、出库、在途和签收；库存变动真实记账。',
    endpoint: `${base}/stocking`,
    perm: 'platform:platform_warehouse',
    disableEdit: true,
    columns: [
      { key: 'name', label: '备货名称', width: 220 },
      { key: 'source_warehouse_id', label: '发货仓 ID' },
      { key: 'warehouse_id', label: '目标仓 ID' },
      { key: 'sku_id', label: 'SKU ID' },
      { key: 'qty', label: '数量' },
      { key: 'status', label: '状态' },
    ],
    fields: [
      storeField,
      { name: 'name', label: '备货名称', type: 'text', required: true },
      {
        name: 'source_warehouse_id',
        label: '发货仓',
        type: 'remoteSelect',
        required: true,
        remote: { endpoint: '/api/inventory/warehouses/options' },
      },
      {
        name: 'warehouse_id',
        label: '目标仓',
        type: 'remoteSelect',
        required: true,
        remote: { endpoint: '/api/inventory/warehouses/options' },
      },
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
      { name: 'qty', label: '数量', type: 'number', required: true, min: 1 },
    ],
    actions: [
      {
        label: '确认出库',
        path: `${base}/stocking/:id/ship`,
        visible: (r) => r.status === 'draft',
      },
      {
        label: '签收入库',
        path: `${base}/stocking/:id/receive`,
        visible: (r) => r.status === 'in_transit',
      },
    ],
  },
};
export default function PlatformPages() {
  const key = useLocation().pathname.split('/').at(-1)!;
  return <BusinessPage key={key} spec={specs[key]!} />;
}
