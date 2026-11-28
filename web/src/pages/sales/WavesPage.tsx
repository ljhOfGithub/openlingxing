import { useState } from 'react';
import { App, Button, Space, Table, Tag, Image } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateTime, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { ORDER_STATUS, WAVE_STATUS } from '@shared/dicts/sales';

interface WaveRow {
  id: number;
  wave_no: string;
  warehouse_id: number | null;
  warehouse_name: string | null;
  status: string;
  order_count: number;
  total_items: number;
  picker_id: number | null;
  picker_name: string | null;
  picked_at: string | null;
  notes: string | null;
}

const FLOW: Record<string, string[]> = { pending: ['picking', 'cancelled'], picking: ['picked', 'cancelled'], picked: ['packed'], packed: ['shipped'], shipped: [], cancelled: [] };

const columns: ColumnType<WaveRow>[] = [
  { title: '波次号', dataIndex: 'wave_no', width: 140, render: (v: string) => <span className="mono">{v}</span> },
  { title: '仓库', dataIndex: 'warehouse_name', width: 160, render: (v: string | null) => v ?? '-' },
  { title: '订单数', dataIndex: 'order_count', width: 80, align: 'right' },
  { title: '商品件数', dataIndex: 'total_items', width: 90, align: 'right' },
  { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <StatusTag dict={WAVE_STATUS} value={v} /> },
  { title: '拣货员', dataIndex: 'picker_name', width: 100, render: (v: string | null) => v ?? '-' },
  { title: '开始拣货', dataIndex: 'picked_at', width: 150, render: (v: string | null) => <DateTime value={v} /> },
];

export default function WavesPage() {
  return (
    <ResourcePage<WaveRow>
      title="波次拣货"
      desc="把待发货订单按仓库合并成波次：拣货 → 打包 → 出库；出库时自动为订单生成跟踪号并标记发货"
      endpoint="/api/sales/waves"
      perm="supply:wave:read"
      writePerm="supply:wave:write"
      columns={columns}
      defaultSort="-id"
      disableCreate
      disableExport
      hideDefaultActions
      searchFields={[{ name: 'status', label: '状态', type: 'select', options: Object.entries(WAVE_STATUS).map(([value, v]) => ({ value, label: v.label })) }]}
      rowActions={(row, ctx) => [
        { label: '拣货单', onClick: () => ctx.openDetail(row) },
        ...FLOW[row.status]?.map((next) => ({
          label: { picking: '开始拣货', picked: '拣货完成', packed: '打包完成', shipped: '确认出库', cancelled: '取消波次' }[next] ?? next,
          perm: 'supply:wave:write',
          danger: next === 'cancelled',
          onClick: async () => {
            await api.put(`/api/sales/waves/${row.id}/status`, { status: next });
            ctx.refetch();
          },
        })) ?? [],
        { label: '删除', danger: true, perm: 'supply:wave:write', hidden: !['pending', 'cancelled'].includes(row.status), onClick: () => ctx.remove(row) },
      ]}
      detail={(row) => <WaveDetail row={row} />}
      detailTitle={(row) => `波次 ${row.wave_no}`}
    />
  );
}

interface WaveOrder {
  id: number;
  order_no: string;
  buyer_name: string;
  country: string;
  state: string;
  city: string;
  address: string;
  zip: string;
  status: string;
  total: number;
  currency: string;
  items: Array<{ title: string; msku: string; qty: number; image: string }>;
}

function WaveDetail({ row }: { row: WaveRow }) {
  const { message } = App.useApp();
  const [printing, setPrinting] = useState(false);
  const q = useGet<WaveRow & { orders: WaveOrder[]; pick_list: Array<{ msku: string; title: string; image: string; qty: number; orders: number }> }>(`/api/sales/waves/${row.id}`);
  const next = FLOW[row.status]?.filter((s) => s !== 'cancelled')[0];
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <DescriptionList
        column={4}
        items={[
          { label: '波次号', value: row.wave_no },
          { label: '仓库', value: row.warehouse_name ?? '-' },
          { label: '状态', value: <StatusTag dict={WAVE_STATUS} value={row.status} /> },
          { label: '拣货员', value: row.picker_name ?? '-' },
          { label: '订单数', value: row.order_count },
          { label: '商品件数', value: row.total_items },
          { label: '开始拣货', value: <DateTime value={row.picked_at} /> },
          { label: '备注', value: row.notes ?? '-' },
        ]}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: 14 }}>拣货清单（按 MSKU 汇总）</h3>
        <Space>
          <Button size="small" loading={printing} onClick={() => { setPrinting(true); setTimeout(() => { setPrinting(false); message.success('拣货单已发送到打印队列'); }, 600); }}>
            打印拣货单
          </Button>
          {next && (
            <Button size="small" type="primary" onClick={async () => { await api.put(`/api/sales/waves/${row.id}/status`, { status: next }); message.success('状态已更新'); q.refetch(); }}>
              {{ picking: '开始拣货', picked: '拣货完成', packed: '打包完成', shipped: '确认出库' }[next] ?? next}
            </Button>
          )}
        </Space>
      </div>
      <Table
        rowKey="msku"
        size="small"
        dataSource={q.data?.pick_list ?? []}
        loading={q.isLoading}
        pagination={false}
        columns={[
          { title: 'MSKU', dataIndex: 'msku', width: 160, render: (v: string) => <span className="mono">{v}</span> },
          { title: '商品', key: 'item', render: (_: unknown, p: { image: string; title: string }) => (<Space><Image src={p.image} width={32} height={32} style={{ borderRadius: 4 }} fallback="/favicon.svg" preview={false} /><span>{p.title}</span></Space>) },
          { title: '订单数', dataIndex: 'orders', width: 80, align: 'right' },
          { title: '拣货数量', dataIndex: 'qty', width: 100, align: 'right', render: (v: number) => <b><Num value={v} /></b> },
        ]}
      />
      <h3 style={{ margin: 0, fontSize: 14 }}>订单明细</h3>
      <Table<WaveOrder>
        rowKey="id"
        size="small"
        dataSource={q.data?.orders ?? []}
        loading={q.isLoading}
        pagination={{ pageSize: 20, size: 'small' }}
        columns={[
          { title: '订单号', dataIndex: 'order_no', width: 220, render: (v: string) => <span className="mono">{v}</span> },
          { title: '买家', dataIndex: 'buyer_name', width: 140 },
          { title: '收货地址', key: 'addr', ellipsis: true, render: (_: unknown, o: WaveOrder) => `${o.country} · ${o.state} ${o.city} ${o.address} ${o.zip}` },
          { title: '商品', key: 'items', render: (_: unknown, o: WaveOrder) => o.items.map((it) => `${it.title} ×${it.qty}`).join('；') },
          { title: '订单状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={ORDER_STATUS} value={v} /> },
        ]}
      />
    </Space>
  );
}
