import { Alert, App, Button, Space, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { SyncOutlined } from '@ant-design/icons';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { Money, DateTime } from '../../components/format.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { api } from '../../api/client.ts';

interface LinkRow {
  id: number;
  sku_id: number;
  sku: string;
  sku_name: string;
  unit_cost: number;
  supplier_id: number | null;
  supplier_name: string | null;
  source: string;
  external_id: string | null;
  external_url: string | null;
  external_title: string | null;
  external_image: string | null;
  price: number;
  moq: number;
  is_primary: boolean;
  status: string;
  last_synced_at: string | null;
}

const sourceLabel: Record<string, { label: string; color: string }> = {
  '1688': { label: '1688', color: 'orange' },
  taobao: { label: '淘宝', color: 'red' },
  factory: { label: '工厂直采', color: 'blue' },
  manual: { label: '手工', color: 'default' },
};

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: 'SKU / 名称 / 商品标题' },
  { name: 'source', label: '来源', type: 'select', options: Object.entries(sourceLabel).map(([value, v]) => ({ value, label: v.label })) },
  { name: 'supplier_id', label: '供应商', type: 'remoteSelect', remote: { endpoint: '/api/purchase/suppliers/options' } },
];

const formFields: FieldDef[] = [
  { name: 'sku_id', label: 'SKU', type: 'remoteSelect', remote: { endpoint: '/api/catalog/skus/options', valueKey: 'id', labelKey: ['sku', 'name'], search: true }, required: true, mode: 'create', span: 24 },
  { name: 'source', label: '来源', type: 'select', options: Object.entries(sourceLabel).map(([value, v]) => ({ value, label: v.label })), defaultValue: '1688', required: true },
  { name: 'supplier_id', label: '供应商', type: 'remoteSelect', remote: { endpoint: '/api/purchase/suppliers/options' } },
  { name: 'external_url', label: '商品链接', type: 'text', span: 24 },
  { name: 'external_title', label: '商品标题', type: 'text', span: 24 },
  { name: 'price', label: '采购价（CNY）', type: 'number', min: 0, precision: 2, required: true },
  { name: 'moq', label: '起订量 MOQ', type: 'number', min: 1, defaultValue: 1 },
  { name: 'is_primary', label: '设为主配对', type: 'switch', defaultValue: true, help: '主配对价格会同步到 SKU 采购成本' },
  { name: 'status', label: '状态', type: 'select', options: [{ value: 'active', label: '有效' }, { value: 'inactive', label: '失效' }], defaultValue: 'active' },
];

const columns: ColumnType<LinkRow>[] = [
  { title: 'SKU', dataIndex: 'sku', width: 180, render: (v: string, r: LinkRow) => (<div><span className="mono">{v}</span>{r.is_primary ? <Tag color="blue" style={{ marginLeft: 6 }}>主</Tag> : null}<div className="muted" style={{ fontSize: 11 }}>{r.sku_name}</div></div>) },
  { title: '来源', dataIndex: 'source', width: 100, render: (v: string) => <Tag color={sourceLabel[v]?.color}>{sourceLabel[v]?.label ?? v}</Tag> },
  { title: '1688 商品', dataIndex: 'external_title', ellipsis: true, render: (v: string | null, r: LinkRow) => (r.external_url ? <a href={r.external_url} target="_blank" rel="noreferrer">{v ?? r.external_url}</a> : v ?? '-') },
  { title: '供应商', dataIndex: 'supplier_name', width: 150, render: (v: string | null) => v ?? '-' },
  { title: '采购价', dataIndex: 'price', width: 100, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
  { title: 'SKU 成本', dataIndex: 'unit_cost', width: 100, align: 'right', render: (v: number) => <Money value={v} /> },
  { title: '价差', key: 'diff', width: 90, align: 'right', render: (_: unknown, r: LinkRow) => { const d = r.price - r.unit_cost; return <span style={{ color: d > 0 ? '#dc2626' : '#16a34a' }}>{d > 0 ? '+' : ''}{d.toFixed(2)}</span>; } },
  { title: 'MOQ', dataIndex: 'moq', width: 80, align: 'right' },
  { title: '最近同步', dataIndex: 'last_synced_at', width: 150, render: (v: string | null) => <DateTime value={v} /> },
  { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag color={v === 'active' ? 'green' : 'default'}>{v === 'active' ? '有效' : '失效'}</Tag> },
];

export default function SupplierLinksPage() {
  const { message } = App.useApp();
  return (
    <ResourcePage<LinkRow>
      title="1688 商品配对"
      desc="把本地 SKU 与 1688 / 淘宝 / 工厂商品关联，在线采购时自动带出链接、价格和起订量"
      endpoint="/api/catalog/supplier-links"
      perm="supply:alibaba_match:read"
      writePerm="supply:alibaba_match:write"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="-id"
      exportName="supplier-links"
      toolbar={({ refetch }) => (
        <PermissionGate perm="supply:alibaba_match:write">
          <Button
            size="small"
            icon={<SyncOutlined />}
            onClick={async () => {
              const res = await api.post<{ synced: number; changed: number }>('/api/catalog/supplier-links/sync');
              message.success(`已同步 ${res.synced} 条配对，${res.changed} 条价格有变动`);
              refetch();
            }}
          >
            同步最新价格
          </Button>
        </PermissionGate>
      )}
      stats={(summary) => {
        const s = (summary ?? {}) as { matched?: number; unmatched?: number };
        return (
          <Space style={{ marginBottom: 10 }} wrap>
            <Tag color="green">已配对 <b>{s.matched ?? 0}</b></Tag>
            <Tag color="orange">未配对 <b>{s.unmatched ?? 0}</b></Tag>
            {s.unmatched ? <Alert type="warning" showIcon message="存在未配对的 SKU，在线采购前请完成配对" /> : null}
          </Space>
        );
      }}
    />
  );
}
