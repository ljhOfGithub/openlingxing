import { useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Modal, Select, Space, Tag } from 'antd';
import { PlayCircleOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { OrderDetail, OrderStats, orderColumns, orderSearchFields, mergeSelected, type OrderRow } from './OrdersPage.tsx';
import { ORDER_STATUS } from '@shared/dicts/sales';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';

/** 状态看板：点击卡片即按该状态筛选 */
function PipelineCards({ summary, onPick }: { summary: Record<string, { count: number; total: number }> | undefined; onPick: (status: string | undefined) => void }) {
  const keys = ['unpaid', 'pending', 'awaiting_shipment', 'awaiting_logistics', 'awaiting_label', 'shipping'] as const;
  return (
    <div className="stat-grid" style={{ marginBottom: 12 }}>
      {keys.map((k) => (
        <div key={k} className="stat-card" onClick={() => onPick(k)} style={{ cursor: 'pointer' }}>
          <div className="accent" style={{ background: ORDER_STATUS[k]?.color === 'red' ? '#dc2626' : ORDER_STATUS[k]?.color === 'orange' ? '#f97316' : '#2563eb' }} />
          <div className="label">{ORDER_STATUS[k]?.label}</div>
          <div className="value">{summary?.[k]?.count ?? 0}</div>
          <div className="sub">
            <span className="muted">金额 {Number(summary?.[k]?.total ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function FbmOrdersPage() {
  const { message } = App.useApp();
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [waveOpen, setWaveOpen] = useState(false);
  const [waveIds, setWaveIds] = useState<number[]>([]);
  const [warehouseId, setWarehouseId] = useState<number | undefined>(undefined);
  const warehouses = useGet<Array<{ id: number; name: string; code: string }>>('/api/inventory/warehouses/options');

  const openWave = (rows: OrderRow[]) => {
    setWaveIds(rows.map((r) => r.id));
    setWaveOpen(true);
  };

  const createWave = async () => {
    await api.post('/api/sales/waves', { order_ids: waveIds, warehouse_id: warehouseId ?? null });
    message.success(`已生成波次，包含 ${waveIds.length} 个订单`);
    setWaveOpen(false);
  };

  const applyRules = async (refetch: () => void) => {
    const res = await api.post<Array<{ name: string; affected: number }>>('/api/sales/rules/apply', {});
    if (!res.length) return message.info('没有订单命中规则');
    message.success(`已执行 ${res.length} 条规则：${res.map((r) => `${r.name}（${r.affected}）`).join('，')}`);
    refetch();
  };

  return (
    <>
      <ResourcePage<OrderRow>
        title="自发货订单"
        desc="多平台 / 半托管 / 自发货订单的履约看板：物流下单 → 打单 → 拣货打包 → 标记发货"
        endpoint="/api/sales/orders"
        perm="ops:fbm_order:read"
        columns={orderColumns()}
        searchFields={orderSearchFields}
        defaultSort="-purchase_at"
        exportName="fbm-orders"
        disableCreate
        disableDelete
        actionsColumnWidth={220}
        extraParams={{ pipeline: 'fbm', ...(status ? { status } : {}) }}
        stats={(summary, data) => (
          <>
            <PipelineCards summary={data?.fbm as Record<string, { count: number; total: number }> | undefined} onPick={(s) => setStatus(s === status ? undefined : s)} />
            <OrderStats summary={summary} />
          </>
        )}
        toolbar={({ refetch }) => (
          <Space>
            <Button size="small" icon={<PlayCircleOutlined />} onClick={() => void applyRules(refetch)}>
              执行自动规则
            </Button>
            <Link to="/sales/order-rules">
              <Button size="small">规则设置</Button>
            </Link>
            <Link to="/sales/waves">
              <Button size="small">波次列表</Button>
            </Link>
          </Space>
        )}
        batchActions={(ctx) => [
          { label: '生成拣货波次', perm: 'supply:wave:write', onClick: (rows) => openWave(rows) },
          {
            label: '批量物流下单',
            perm: 'ops:fbm_order:write',
            confirm: '为选中的待处理订单向物流商下单？',
            onClick: async (rows) => {
              for (const r of rows) await api.post(`/api/sales/orders/${r.id}/logistics`);
              message.success(`已为 ${rows.length} 个订单下单`);
              ctx.refetch();
            },
          },
          { label: '合并订单（同一买家）', perm: 'ops:order:write', onClick: (rows) => void mergeSelected(rows.map((r) => r.id), ctx.refetch, message) },
        ]}
        rowActions={(row, ctx) => [
          { label: '详情', onClick: () => ctx.openDetail(row) },
          ...(row.status === 'awaiting_shipment' || row.status === 'pending' || row.status === 'logistics_exception' ? [{ label: '物流下单', perm: 'ops:fbm_order:write', onClick: async () => { await api.post(`/api/sales/orders/${row.id}/logistics`); message.success('已下单'); ctx.refetch(); } }] : []),
          ...(row.status === 'awaiting_label' ? [{ label: '打印面单', perm: 'ops:fbm_order:write', onClick: async () => { await api.post(`/api/sales/orders/${row.id}/print-label`); message.success('面单已生成'); ctx.refetch(); } }] : []),
          ...(row.status === 'shipping' || row.status === 'awaiting_shipment' ? [{ label: '标记发货', perm: 'ops:fbm_order:write', confirm: '确认标记发货？', onClick: async () => { await api.post(`/api/sales/orders/${row.id}/ship`); message.success('已发货'); ctx.refetch(); } }] : []),
          ...(row.exception ? [{ label: '处理异常', perm: 'ops:order:write', onClick: async () => { await api.post(`/api/sales/orders/${row.id}/resolve-exception`); ctx.refetch(); } }] : []),
        ]}
        detail={(row, ctx) => <OrderDetail row={row} refetch={() => void ctx.refetch()} />}
        detailTitle={(row) => `${row.order_no} · ${row.store_name}`}
      />
      <Modal open={waveOpen} onCancel={() => setWaveOpen(false)} onOk={createWave} okText="生成波次" cancelText="取消" title={`生成拣货波次（${waveIds.length} 个订单）`} destroyOnClose>
        <Space direction="vertical" style={{ width: '100%' }}>
          <span className="muted">仅「待处理 / 待发货」且尚未加入波次的订单可被加入；生成后订单进入拣货流程。</span>
          <Select placeholder="选择发货仓（可选）" allowClear style={{ width: 320 }} value={warehouseId} onChange={setWarehouseId} loading={warehouses.isLoading} options={(warehouses.data ?? []).map((w) => ({ value: w.id, label: `${w.name}（${w.code}）` }))} />
        </Space>
      </Modal>
    </>
  );
}
