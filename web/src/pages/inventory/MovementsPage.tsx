import { Space, Table, Tabs, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { useListQuery } from '../../api/hooks.ts';
import { MOVEMENT_TYPES, dictOptions } from '@shared/dicts/inventory';

export interface MovementRow {
  id: number;
  occurred_at: string;
  sku: string;
  sku_name: string;
  warehouse_name: string;
  type: string;
  qty: number;
  balance_after: number;
  unit_cost: number | null;
  ref_type: string | null;
  ref_id: string | null;
  operator: string | null;
  remark: string | null;
}

const columns: ColumnType<MovementRow>[] = [
  { title: '时间', dataIndex: 'occurred_at', width: 150, render: (v: string) => <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> },
  { title: 'SKU', dataIndex: 'sku', width: 170, render: (v: string, r: MovementRow) => (<div><span className="mono">{v}</span><div className="muted" style={{ fontSize: 11 }}>{r.sku_name}</div></div>) },
  { title: '仓库', dataIndex: 'warehouse_name', width: 150 },
  { title: '类型', dataIndex: 'type', width: 110, render: (v: string) => <StatusTag dict={MOVEMENT_TYPES} value={v} /> },
  { title: '数量', dataIndex: 'qty', width: 90, align: 'right', render: (v: number) => <span style={{ color: v > 0 ? '#16a34a' : '#dc2626', fontWeight: 600 }}>{v > 0 ? '+' : ''}{v}</span> },
  { title: '结存', dataIndex: 'balance_after', width: 90, align: 'right' },
  { title: '单位成本', dataIndex: 'unit_cost', width: 100, align: 'right', render: (v: number | null) => (v === null ? '-' : <Money value={v} />) },
  { title: '单据', key: 'ref', width: 220, render: (_: unknown, r: MovementRow) => (r.ref_type ? <span className="mono">{r.ref_type}#{r.ref_id}</span> : '-') },
  { title: '操作人', dataIndex: 'operator', width: 90, render: (v: string | null) => v ?? '-' },
  { title: '备注', dataIndex: 'remark', ellipsis: true },
];

/** 流水表格（库存查询页的 Tab 与流水页共用） */
export function MovementsTable({ compact = false }: { compact?: boolean }) {
  const list = useListQuery<MovementRow>('/api/inventory/movements', { defaultPageSize: 50, extraParams: compact ? { page: 1 } : undefined });
  void compact;
  return (
    <Table<MovementRow>
      rowKey="id"
      size="small"
      dataSource={list.items}
      loading={list.isLoading}
      pagination={{ current: list.params.page, pageSize: list.params.pageSize, total: list.total, size: 'small', showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => list.setPage(p, ps) }}
      columns={columns}
    />
  );
}

interface LotRow {
  id: number;
  lot_no: string;
  sku: string;
  warehouse_name: string;
  qty: number;
  unit_cost: number;
  received_at: string;
  age_days: number;
  source_type: string | null;
}

export default function MovementsPage() {
  return (
    <ResourcePage<MovementRow>
      title="库存流水"
      desc="所有库存变动的不可变账本：期初、采购入库、销售/发货出库、调拨、盘点、调整、质检"
      endpoint="/api/inventory/movements"
      perm="supply:stock:read"
      columns={columns}
      defaultSort="-occurred_at"
      defaultPageSize={50}
      exportName="stock-movements"
      disableCreate
      disableDelete
      disableEdit
      searchFields={[
        { name: 'keyword', label: '关键词', type: 'text', placeholder: '单据号 / 备注' },
        { name: 'type', label: '类型', type: 'select', options: dictOptions(MOVEMENT_TYPES) },
        { name: 'warehouse_id', label: '仓库', type: 'remoteSelect', remote: { endpoint: '/api/inventory/warehouses/options' } },
        { name: 'date', label: '时间', type: 'dateRange', rangeKeys: ['from', 'to'] },
      ]}
    >
      <Tabs style={{ marginTop: 16 }} items={[{ key: 'lots', label: '成本批次', children: <LotsTab /> }]} />
    </ResourcePage>
  );
}

function LotsTab() {
  const list = useListQuery<LotRow>('/api/inventory/lots', { defaultPageSize: 50 });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Table<LotRow>
        rowKey="id"
        size="small"
        dataSource={list.items}
        loading={list.isLoading}
        pagination={{ current: list.params.page, pageSize: list.params.pageSize, total: list.total, size: 'small', onChange: (p, ps) => list.setPage(p, ps) }}
        columns={[
          { title: '批次号', dataIndex: 'lot_no', render: (v: string) => <span className="mono">{v}</span> },
          { title: 'SKU', dataIndex: 'sku', width: 160, render: (v: string) => <span className="mono">{v}</span> },
          { title: '仓库', dataIndex: 'warehouse_name', width: 160 },
          { title: '入库时间', dataIndex: 'received_at', width: 150, render: (v: string) => <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> },
          { title: '库龄', dataIndex: 'age_days', width: 90, render: (v: number) => <Tag color={v > 365 ? 'red' : v > 180 ? 'orange' : 'green'}>{v} 天</Tag> },
          { title: '剩余数量', dataIndex: 'qty', width: 100, align: 'right' },
          { title: '单位成本', dataIndex: 'unit_cost', width: 110, align: 'right', render: (v: number) => <Money value={v} /> },
          { title: '来源', key: 'src', width: 180, render: (_: unknown, r: LotRow) => (r.source_type ? <span className="mono">{r.source_type}</span> : '-') },
        ]}
      />
    </Space>
  );
}
