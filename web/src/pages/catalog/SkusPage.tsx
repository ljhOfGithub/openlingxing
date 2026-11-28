import { Space, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { Money, Num } from '../../components/format.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { sizeTier, SIZE_TIER_LABELS } from '@shared/fees';

interface SkuRow {
  id: number;
  sku: string;
  spu: string;
  name: string;
  attributes: Record<string, string>;
  attributes_text: string;
  product_name: string;
  category_name: string | null;
  brand_name: string | null;
  unit_cost: number;
  first_leg_cost: number;
  other_cost: number;
  weight_g: number;
  length_cm: number;
  width_cm: number;
  height_cm: number;
  status: string;
  is_combo: boolean;
  combo_items: Array<{ sku_id: number; sku?: string; qty: number }>;
  min_order_qty: number;
  order_multiple: number;
  lead_time_days: number;
  safety_stock_days: number;
  target_cover_days: number;
  listing_count: number;
  supplier_name: string | null;
}

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: 'SKU / 名称 / 条码' },
  { name: 'spu', label: 'SPU', type: 'remoteSelect', remote: { endpoint: '/api/catalog/products/options', valueKey: 'spu', labelKey: ['spu', 'name'] } },
  { name: 'category_id', label: '分类', type: 'remoteSelect', remote: { endpoint: '/api/catalog/categories/options' } },
  { name: 'status', label: '状态', type: 'select', options: [{ value: 'active', label: '启用' }, { value: 'inactive', label: '停用' }, { value: 'discontinued', label: '淘汰' }] },
  { name: 'is_combo', label: '组合装', type: 'select', options: [{ value: '1', label: '是' }, { value: '0', label: '否' }] },
];

const formFields: FieldDef[] = [
  { name: 'product_id', label: '产品 (SPU)', type: 'remoteSelect', remote: { endpoint: '/api/catalog/products/options' }, required: true, mode: 'create', span: 12 },
  { name: 'spu', label: 'SPU', type: 'text', required: true, mode: 'create', span: 12, help: '保存时自动以所选产品的 SPU 为准' },
  { name: 'sku', label: 'SKU 编码', type: 'text', required: true, span: 12 },
  { name: 'name', label: 'SKU 名称', type: 'text', required: true, span: 12 },
  { name: 'barcode', label: '条码', type: 'text', span: 12 },
  { name: 'status', label: '状态', type: 'select', options: [{ value: 'active', label: '启用' }, { value: 'inactive', label: '停用' }, { value: 'discontinued', label: '淘汰' }], defaultValue: 'active', span: 12 },
  { name: 'unit_cost', label: '采购成本（CNY）', type: 'number', min: 0, precision: 2, span: 8 },
  { name: 'first_leg_cost', label: '头程费用（CNY/件）', type: 'number', min: 0, precision: 2, span: 8 },
  { name: 'other_cost', label: '其它成本（CNY/件）', type: 'number', min: 0, precision: 2, span: 8 },
  { name: 'weight_g', label: '重量（g）', type: 'number', min: 0, span: 8 },
  { name: 'length_cm', label: '长（cm）', type: 'number', min: 0, span: 8 },
  { name: 'width_cm', label: '宽（cm）', type: 'number', min: 0, span: 8 },
  { name: 'height_cm', label: '高（cm）', type: 'number', min: 0, span: 8, help: '尺寸重量用于 FBA 费用估算与运费试算' },
  { name: 'lead_time_days', label: '采购周期（天）', type: 'number', min: 0, defaultValue: 15, span: 6 },
  { name: 'safety_stock_days', label: '安全库存天数', type: 'number', min: 0, defaultValue: 15, span: 6 },
  { name: 'target_cover_days', label: '目标备货天数', type: 'number', min: 0, defaultValue: 45, span: 6 },
  { name: 'min_order_qty', label: '最小起订量', type: 'number', min: 1, defaultValue: 1, span: 6 },
  { name: 'order_multiple', label: '订购倍数', type: 'number', min: 1, defaultValue: 1, span: 6 },
  { name: 'supplier_id', label: '默认供应商', type: 'remoteSelect', remote: { endpoint: '/api/purchase/suppliers/options' }, span: 12, help: '供应商在「采购 → 供应商」中维护' },
  { name: 'notes', label: '备注', type: 'textarea', span: 24 },
];

const columns: ColumnType<SkuRow>[] = [
  { title: 'SKU', dataIndex: 'sku', width: 170, render: (v: string, r: SkuRow) => (<div><span className="mono">{v}</span>{r.is_combo ? <Tag color="purple" style={{ marginLeft: 6 }}>组合</Tag> : null}<div className="muted" style={{ fontSize: 11 }}>{r.spu}</div></div>) },
  { title: '名称', dataIndex: 'name', width: 220, ellipsis: true },
  { title: '规格', dataIndex: 'attributes_text', width: 140, render: (v: string) => v || '-' },
  { title: '分类', dataIndex: 'category_name', width: 100, render: (v: string | null) => v ?? '-' },
  { title: '采购成本', dataIndex: 'unit_cost', width: 100, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
  { title: '重量(g)', dataIndex: 'weight_g', width: 85, align: 'right', sorter: true, render: (v: number) => <Num value={v} /> },
  { title: '尺寸 (cm)', key: 'dims', width: 130, render: (_: unknown, r: SkuRow) => (r.weight_g ? <span className="mono">{r.length_cm}×{r.width_cm}×{r.height_cm}</span> : '-') },
  { title: '采购周期', dataIndex: 'lead_time_days', width: 90, align: 'right', render: (v: number) => `${v} 天` },
  { title: '安全库存', dataIndex: 'safety_stock_days', width: 90, align: 'right', render: (v: number) => `${v} 天` },
  { title: '供应商', dataIndex: 'supplier_name', width: 140, render: (v: string | null) => v ?? '-' },
  { title: 'Listing', dataIndex: 'listing_count', width: 70, align: 'right' },
  { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag color={v === 'active' ? 'green' : 'default'}>{v}</Tag> },
];

export default function SkusPage() {
  return (
    <ResourcePage<SkuRow>
      title="SKU 列表"
      desc="本地 SKU：规格、采购成本、尺寸重量与补货参数（MSKU 在 Listing 上维护）"
      endpoint="/api/catalog/skus"
      perm="supply:product:read"
      writePerm="supply:product:write"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="id"
      exportName="skus"
      importConfig={{ title: '导入 SKU', help: '列：SKU, SPU, 名称, 采购成本(CNY), 重量(g), 长(cm), 宽(cm), 高(cm)' }}
      stats={(summary) => {
        const s = (summary ?? {}) as { total?: number; active?: number; combo?: number; avg_cost?: number };
        return (
          <Space style={{ marginBottom: 10 }} wrap>
            <Tag>SKU 总数 <b>{s.total ?? 0}</b></Tag>
            <Tag color="green">启用 <b>{s.active ?? 0}</b></Tag>
            <Tag color="purple">组合装 <b>{s.combo ?? 0}</b></Tag>
            <Tag color="blue">平均采购成本 <b><Money value={s.avg_cost} /></b></Tag>
          </Space>
        );
      }}
      detail={(row) => (
        <DescriptionList
          column={3}
          items={[
            { label: 'SKU', value: <span className="mono">{row.sku}</span> },
            { label: 'SPU', value: row.spu },
            { label: '名称', value: row.name },
            { label: '采购 / 头程 / 其它成本', value: (<span><Money value={row.unit_cost} /> / <Money value={row.first_leg_cost} /> / <Money value={row.other_cost} /></span>) },
            { label: '尺寸重量', value: (<span>{row.length_cm}×{row.width_cm}×{row.height_cm} cm · {row.weight_g} g · {SIZE_TIER_LABELS[sizeTier({ weightGrams: row.weight_g, lengthCm: row.length_cm, widthCm: row.width_cm, heightCm: row.height_cm })]}</span>) },
            { label: '供应商', value: row.supplier_name },
            { label: '采购周期 / 安全库存 / 目标备货', value: `${row.lead_time_days} 天 / ${row.safety_stock_days} 天 / ${row.target_cover_days} 天` },
            { label: '起订量 / 倍数', value: `${row.min_order_qty} / ${row.order_multiple}` },
            { label: 'Listing 数', value: row.listing_count },
            ...(row.is_combo ? [{ label: '组合明细', value: (row.combo_items ?? []).map((c) => `${c.sku ?? c.sku_id} × ${c.qty}`).join('，'), span: 3 }] : []),
          ]}
        />
      )}
      detailTitle={(row) => `${row.sku} · ${row.name}`}
    />
  );
}
