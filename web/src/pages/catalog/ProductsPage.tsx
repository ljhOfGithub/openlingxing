import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, Space, Table, Tabs, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { Money, Num } from '../../components/format.tsx';
import { api } from '../../api/client.ts';

interface ProductRow {
  id: number;
  spu: string;
  name: string;
  name_en: string | null;
  category_id: number | null;
  category_name: string | null;
  brand_id: number | null;
  brand_name: string | null;
  developer_id: number | null;
  developer_name: string | null;
  owner_id: number | null;
  owner_name: string | null;
  status: 'development' | 'active' | 'archived';
  cost_price: number;
  tag_ids: number[];
  images: string[];
  main_image: string | null;
  description: string | null;
  hs_code: string | null;
  declared_value: number | null;
  is_combo: boolean;
  launch_date: string | null;
  sku_count: number;
  listing_count: number;
  notes: string | null;
}

interface SkuRow {
  id: number;
  sku: string;
  name: string;
  attributes: Record<string, string>;
  unit_cost: number;
  weight_g: number;
  length_cm: number;
  width_cm: number;
  height_cm: number;
  status: string;
  listing_count: number;
}

export const PRODUCT_STATUS: Record<string, { label: string; color: string }> = {
  development: { label: '开发中', color: 'orange' },
  active: { label: '在售', color: 'green' },
  archived: { label: '归档', color: 'default' },
};

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: 'SPU / 名称 / SKU' },
  { name: 'category_id', label: '分类', type: 'remoteSelect', remote: { endpoint: '/api/catalog/categories/options' } },
  { name: 'brand_id', label: '品牌', type: 'remoteSelect', remote: { endpoint: '/api/catalog/brands/options' } },
  { name: 'status', label: '状态', type: 'select', options: Object.entries(PRODUCT_STATUS).map(([value, v]) => ({ value, label: v.label })) },
  { name: 'developer_id', label: '开发人', type: 'remoteSelect', remote: { endpoint: '/api/system/users/options', valueKey: 'id', labelKey: ['name', 'username'] } },
  { name: 'is_combo', label: '组合装', type: 'select', options: [{ value: '1', label: '是' }, { value: '0', label: '否' }] },
];

const formFields: FieldDef[] = [
  { name: 'spu', label: 'SPU 编码', type: 'text', required: true, mode: 'create', help: '如 SH-CK01' },
  { name: 'name', label: '产品名称', type: 'text', required: true },
  { name: 'name_en', label: '英文名', type: 'text' },
  { name: 'category_id', label: '分类', type: 'remoteSelect', remote: { endpoint: '/api/catalog/categories/options' }, required: true },
  { name: 'brand_id', label: '品牌', type: 'remoteSelect', remote: { endpoint: '/api/catalog/brands/options' } },
  { name: 'developer_id', label: '开发人', type: 'user' },
  { name: 'owner_id', label: '负责人', type: 'user' },
  { name: 'status', label: '状态', type: 'select', options: Object.entries(PRODUCT_STATUS).map(([value, v]) => ({ value, label: v.label })), defaultValue: 'development' },
  { name: 'cost_price', label: '成本价（CNY）', type: 'number', min: 0, precision: 2 },
  { name: 'launch_date', label: '上架日期', type: 'date' },
  { name: 'hs_code', label: '海关编码', type: 'text' },
  { name: 'declared_value', label: '申报价值（CNY）', type: 'number', min: 0, precision: 2 },
  { name: 'is_combo', label: '组合装', type: 'switch', span: 8 },
  { name: 'main_image', label: '主图 URL', type: 'text', span: 16 },
  { name: 'images', label: '产品图片', type: 'image', span: 24, help: '可上传图片；未填写主图 URL 时，新建产品使用第一张图片。' },
  { name: 'description', label: '描述', type: 'textarea', span: 24 },
  { name: 'notes', label: '备注', type: 'textarea', span: 24 },
];

const columns: ColumnType<ProductRow>[] = [
  {
    title: '产品',
    dataIndex: 'name',
    width: 320,
    render: (v: string, r: ProductRow) => (
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <img src={r.main_image || r.images?.[0] || ''} alt="" width={40} height={40} style={{ borderRadius: 6, background: '#f1f5f9', objectFit: 'cover', flexShrink: 0 }} onLoad={(e) => { e.currentTarget.style.visibility = 'visible'; }} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v}</div>
          <div className="muted" style={{ fontSize: 11 }}>
            <span className="mono">{r.spu}</span> · {r.name_en}
          </div>
        </div>
      </div>
    ),
  },
  { title: '分类', dataIndex: 'category_name', width: 110, render: (v: string | null) => v ?? '-' },
  { title: '品牌', dataIndex: 'brand_name', width: 110, render: (v: string | null) => v ?? '-' },
  { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <Tag color={PRODUCT_STATUS[v]?.color}>{PRODUCT_STATUS[v]?.label ?? v}</Tag> },
  { title: '成本价', dataIndex: 'cost_price', width: 100, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
  { title: 'SKU', dataIndex: 'sku_count', width: 70, align: 'right' },
  { title: 'Listing', dataIndex: 'listing_count', width: 70, align: 'right' },
  { title: '开发人', dataIndex: 'developer_name', width: 90, render: (v: string | null) => v ?? '-' },
  { title: '上架', dataIndex: 'launch_date', width: 100, render: (v: string | null) => v ?? '-' },
];

export default function ProductsPage() {
  return (
    <ResourcePage<ProductRow>
      title="产品管理"
      desc="SPU / SKU 主数据；产品是补货、采购、利润核算的基础"
      endpoint="/api/catalog/products"
      perm="supply:product:read"
      writePerm="supply:product:write"
      deletePerm="supply:product:delete"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="id"
      exportName="products"
      stats={(summary) => {
        const s = (summary ?? { total: 0, by_status: {} }) as { total: number; by_status: Record<string, number> };
        return (
          <Space style={{ marginBottom: 10 }} wrap>
            <Tag>产品总数 <b>{s.total}</b></Tag>
            {Object.entries(PRODUCT_STATUS).map(([k, v]) => (
              <Tag key={k} color={v.color}>
                {v.label} <b>{s.by_status?.[k] ?? 0}</b>
              </Tag>
            ))}
          </Space>
        );
      }}
      detail={(row) => <ProductDetail row={row} />}
      detailTitle={(row) => `${row.name}（${row.spu}）`}
      detailWidth={960}
    />
  );
}

function ProductDetail({ row }: { row: ProductRow }) {
  return (
    <Tabs
      defaultActiveKey="skus"
      items={[
        {
          key: 'skus',
          label: 'SKU 明细',
          children: (
            <Space direction="vertical" style={{ width: '100%' }}>
              <Link to="/catalog/skus">
                <Button size="small">前往 SKU 列表维护规格 / 成本 / 补货参数</Button>
              </Link>
              <SkuTable productId={row.id} />
            </Space>
          ),
        },
        {
          key: 'info',
          label: '基本信息',
          children: (
            <DescriptionList
              column={2}
              items={[
                { label: 'SPU', value: <span className="mono">{row.spu}</span> },
                { label: '英文名', value: row.name_en },
                { label: '分类', value: row.category_name },
                { label: '品牌', value: row.brand_name },
                { label: '开发人 / 负责人', value: `${row.developer_name ?? '-'} / ${row.owner_name ?? '-'}` },
                { label: '上架日期', value: row.launch_date },
                { label: '海关编码', value: row.hs_code },
                { label: '申报价值', value: <Money value={row.declared_value} /> },
                { label: '标签', value: row.tag_ids?.length ? `已设置 ${row.tag_ids.length} 个` : '-' },
                { label: '组合装', value: row.is_combo ? <Tag color="purple">是</Tag> : '否' },
                { label: '描述', value: row.description, span: 2 },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

function SkuTable({ productId }: { productId: number }) {
  const { data, isLoading } = useQuery({
    queryKey: ['product-skus', productId],
    queryFn: () => api.get<{ items: SkuRow[] }>('/api/catalog/skus', { product_id: productId, pageSize: 200 }).then((p) => p.items),
  });
  const columns: ColumnType<SkuRow>[] = [
    { title: 'SKU', dataIndex: 'sku', width: 160, render: (v: string) => <span className="mono">{v}</span> },
    { title: '规格', key: 'attrs', render: (_: unknown, r: SkuRow) => Object.entries(r.attributes ?? {}).map(([k, v]) => <Tag key={k}>{`${k}: ${v}`}</Tag>) },
    { title: '采购成本', dataIndex: 'unit_cost', width: 100, align: 'right', render: (v: number) => <Money value={v} /> },
    { title: '重量(g)', dataIndex: 'weight_g', width: 80, align: 'right', render: (v: number) => <Num value={v} /> },
    { title: '尺寸(cm)', key: 'dims', width: 140, render: (_: unknown, r: SkuRow) => (<span className="mono">{r.length_cm} × {r.width_cm} × {r.height_cm}</span>) },
    { title: 'Listing', dataIndex: 'listing_count', width: 70, align: 'right' },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag color={v === 'active' ? 'green' : 'default'}>{v}</Tag> },
  ];
  return <Table<SkuRow> rowKey="id" size="small" dataSource={data ?? []} loading={isLoading} columns={columns} pagination={false} />;
}
