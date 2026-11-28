import { Space, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { DateOnly, Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { api } from '../../api/client.ts';
import { REMOVAL_STATUS, REMOVAL_TYPES, dictOptions } from '@shared/dicts/sales';

interface RemovalRow {
  id: number;
  store_id: number;
  store_name: string;
  removal_no: string;
  type: string;
  status: string;
  items: Array<{ msku: string; asin?: string; qty: number }>;
  reason: string | null;
  address: string | null;
  tracking_no: string | null;
  cost: number;
  request_date: string;
  completion_date: string | null;
}

const FLOW: Record<string, string[]> = { requested: ['processing', 'cancelled'], processing: ['shipped', 'completed', 'cancelled'], shipped: ['completed'], completed: [], cancelled: [] };

const searchFields: SearchFieldDef[] = [
  { name: 'store_id', label: '店铺', type: 'remoteSelect', remote: { endpoint: '/api/system/stores/options' } },
  { name: 'type', label: '类型', type: 'select', options: dictOptions(REMOVAL_TYPES) },
  { name: 'status', label: '状态', type: 'select', options: dictOptions(REMOVAL_STATUS) },
];

const formFields: FieldDef[] = [
  { name: 'store_id', label: '店铺', type: 'remoteSelect', remote: { endpoint: '/api/system/stores/options' }, required: true },
  { name: 'type', label: '类型', type: 'select', options: dictOptions(REMOVAL_TYPES), required: true },
  { name: 'items', label: '移除商品（JSON）', type: 'json', span: 24, help: '[{"msku":"SH-CK01-BL","asin":"B0XXXXXXX","qty":10}]', required: true },
  { name: 'reason', label: '原因', type: 'select', options: ['滞销', '库龄过长', '长期仓储费过高', '退回检查', '清仓'].map((v) => ({ value: v, label: v })) },
  { name: 'address', label: '退回地址', type: 'text', span: 24, help: '弃置 / 清货无需填写' },
  { name: 'cost', label: '预估费用', type: 'number', min: 0, precision: 2 },
];

const columns: ColumnType<RemovalRow>[] = [
  { title: '移除单号', dataIndex: 'removal_no', width: 140, render: (v: string) => <span className="mono">{v}</span> },
  { title: '店铺', dataIndex: 'store_name', width: 160, ellipsis: true },
  { title: '类型', dataIndex: 'type', width: 90, render: (v: string) => <StatusTag dict={REMOVAL_TYPES} value={v} /> },
  { title: '商品', dataIndex: 'items', render: (v: RemovalRow['items']) => v?.map((it) => <Tag key={it.msku} className="mono">{it.msku} ×{it.qty}</Tag>) },
  { title: '原因', dataIndex: 'reason', width: 140, render: (v: string | null) => v ?? '-' },
  { title: '费用', dataIndex: 'cost', width: 100, align: 'right', render: (v: number) => <Money value={v} currency="USD" /> },
  { title: '申请日期', dataIndex: 'request_date', width: 110, render: (v: string) => <DateOnly value={v} /> },
  { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <StatusTag dict={REMOVAL_STATUS} value={v} /> },
];

export default function RemovalOrdersPage() {
  return (
    <ResourcePage<RemovalRow>
      title="移除订单"
      desc="从 FBA 仓退回（Return）、弃置（Disposal）或清货（Liquidate）库存，跟踪物流与完成状态"
      endpoint="/api/sales/removal-orders"
      perm="supply:shipment:read"
      writePerm="supply:shipment:write"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="-request_date"
      exportName="removal-orders"
      rowActions={(row, ctx) => [
        ...(FLOW[row.status] ?? []).map((next) => ({
          label: { processing: '开始处理', shipped: '标记运输', completed: '标记完成', cancelled: '取消' }[next] ?? next,
          perm: 'supply:shipment:write',
          danger: next === 'cancelled',
          onClick: async () => {
            await api.put(`/api/sales/removal-orders/${row.id}/status`, { status: next });
            ctx.refetch();
          },
        })),
      ]}
      detail={(row) => (
        <DescriptionList
          column={3}
          items={[
            { label: '移除单号', value: row.removal_no },
            { label: '店铺', value: row.store_name },
            { label: '状态', value: <StatusTag dict={REMOVAL_STATUS} value={row.status} /> },
            { label: '商品', value: <Space wrap>{row.items?.map((it) => <Tag key={it.msku} className="mono">{it.msku} ×{it.qty}</Tag>)}</Space>, span: 3 },
            { label: '原因', value: row.reason },
            { label: '退回地址', value: row.address },
            { label: '费用', value: <Money value={row.cost} currency="USD" /> },
            { label: '跟踪号', value: row.tracking_no ? <span className="mono">{row.tracking_no}</span> : '-' },
            { label: '申请日期', value: row.request_date },
            { label: '完成日期', value: row.completion_date },
          ]}
        />
      )}
      detailTitle={(row) => row.removal_no}
    />
  );
}
