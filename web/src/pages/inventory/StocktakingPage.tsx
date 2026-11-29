import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { STOCKTAKE_STATUS, dictOptions } from '@shared/dicts/inventory';
import { StatCard } from '../../components/StatCard.tsx';

interface TakeItem {
  sku_id: number;
  sku?: string;
  sku_name?: string;
  system_qty: number;
  counted_qty: number | null;
}

interface TakeRow {
  id: number;
  doc_no: string;
  warehouse_id: number;
  warehouse_name: string;
  status: string;
  items: TakeItem[];
  started_at: string | null;
  completed_at: string | null;
  counter_name: string | null;
  total_items: number;
  diff_items: number;
  diff_rate: number;
  notes: string | null;
}

export default function StocktakingPage() {
  const { message } = App.useApp();
  const warehouses = useOptions<{ id: number; name: string }>('/api/inventory/warehouses/options');
  const [createOpen, setCreateOpen] = useState(false);
  const [counting, setCounting] = useState<TakeRow | null>(null);
  const [counts, setCounts] = useState<Record<number, number | null>>({});
  const [form] = Form.useForm<{ warehouse_id: number; notes?: string }>();
  const [saving, setSaving] = useState(false);

  const create = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const doc = await api.post<TakeRow>('/api/inventory/stocktaking-orders', values);
      message.success(`已创建盘点单 ${doc.doc_no}，共 ${doc.total_items} 个 SKU`);
      setCreateOpen(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const openCounting = (row: TakeRow) => {
    setCounting(row);
    setCounts(Object.fromEntries(row.items.map((it) => [it.sku_id, it.counted_qty])));
  };

  const saveCounts = async (complete: boolean) => {
    if (!counting) return;
    const counted = Object.entries(counts).map(([sku_id, qty]) => ({ sku_id: Number(sku_id), counted_qty: qty ?? 0 }));
    await api.put(`/api/inventory/stocktaking-orders/${counting.id}`, { counted });
    if (complete) await api.post(`/api/inventory/stocktaking-orders/${counting.id}/complete`);
    message.success(complete ? '盘点完成，差异已过账' : '实盘数已保存');
    setCounting(null);
  };

  const columns: ColumnType<TakeRow>[] = [
    { title: '盘点单号', dataIndex: 'doc_no', width: 150, render: (v: string) => <span className="mono">{v}</span> },
    { title: '仓库', dataIndex: 'warehouse_name', width: 180 },
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={STOCKTAKE_STATUS} value={v} /> },
    { title: 'SKU 数', dataIndex: 'total_items', width: 90, align: 'right' },
    { title: '差异 SKU', dataIndex: 'diff_items', width: 90, align: 'right', render: (v: number) => (v ? <Tag color="orange">{v}</Tag> : v) },
    { title: '差异率', dataIndex: 'diff_rate', width: 90, align: 'right', render: (v: number) => `${(v * 100).toFixed(1)}%` },
    { title: '盘点人', dataIndex: 'counter_name', width: 100, render: (v: string | null) => v ?? '-' },
    { title: '开始', dataIndex: 'started_at', width: 150, render: (v: string | null) => (v ? <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> : '-') },
    { title: '完成', dataIndex: 'completed_at', width: 150, render: (v: string | null) => (v ? <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> : '-') },
  ];

  return (
    <>
      <ResourcePage<TakeRow>
        title="盘点单"
        desc="锁定系统数量 → 录入实盘数量 → 完成：盘盈 / 盘亏自动过账并写库存流水"
        endpoint="/api/inventory/stocktaking-orders"
        perm="supply:stock_doc:read"
        writePerm="supply:stock_doc:write"
        columns={columns}
        defaultSort="-id"
        exportName="stocktaking-orders"
        hideDefaultActions
        actionsColumnWidth={200}
        searchFields={[
          { name: 'keyword', label: '盘点单号', type: 'text' },
          { name: 'status', label: '状态', type: 'select', options: dictOptions(STOCKTAKE_STATUS) },
          { name: 'warehouse_id', label: '仓库', type: 'remoteSelect', remote: { endpoint: '/api/inventory/warehouses/options' } },
        ]}
        toolbar={() => (
          <PermissionGate perm="supply:stock_doc:write">
            <Button size="small" type="primary" onClick={() => setCreateOpen(true)}>
              新建盘点单
            </Button>
          </PermissionGate>
        )}
        rowActions={(row, ctx) => [
          ...(row.status !== 'completed' && row.status !== 'cancelled' ? [{ label: row.status === 'pending' ? '录入实盘' : '继续盘点', perm: 'supply:stock_doc:write', onClick: () => openCounting(row) }] : []),
          { label: '详情', onClick: () => ctx.openDetail(row) },
          ...(row.status !== 'completed' && row.status !== 'cancelled' ? [{ label: '取消', danger: true, perm: 'supply:stock_doc:write', confirm: `取消盘点单 ${row.doc_no}？`, onClick: async () => { await api.post(`/api/inventory/stocktaking-orders/${row.id}/cancel`); ctx.refetch(); } }] : []),
        ]}
        detail={(row) => (
          <DescriptionList
            column={3}
            items={[
              { label: '盘点单号', value: row.doc_no },
              { label: '仓库', value: row.warehouse_name },
              { label: '状态', value: <StatusTag dict={STOCKTAKE_STATUS} value={row.status} /> },
              { label: '差异 SKU / 总 SKU', value: `${row.diff_items} / ${row.total_items}` },
              { label: '差异率', value: `${(row.diff_rate * 100).toFixed(1)}%` },
              { label: '盘点人', value: row.counter_name },
              { label: '备注', value: row.notes, span: 3 },
              {
                label: '明细',
                span: 3,
                value: (
                  <Table<TakeItem>
                    size="small"
                    rowKey="sku_id"
                    dataSource={row.items}
                    pagination={false}
                    columns={[
                      { title: 'SKU', dataIndex: 'sku', render: (v: string) => <span className="mono">{v}</span> },
                      { title: '名称', dataIndex: 'sku_name' },
                      { title: '系统数量', dataIndex: 'system_qty', width: 100, align: 'right' },
                      { title: '实盘数量', dataIndex: 'counted_qty', width: 100, align: 'right', render: (v: number | null) => v ?? '-' },
                      { title: '差异', key: 'diff', width: 100, align: 'right', render: (_: unknown, it: TakeItem) => { const d = (it.counted_qty ?? 0) - it.system_qty; return <span style={{ color: d > 0 ? '#16a34a' : d < 0 ? '#dc2626' : undefined, fontWeight: 600 }}>{d > 0 ? '+' : ''}{d}</span>; } },
                    ]}
                  />
                ),
              },
            ]}
          />
        )}
        detailTitle={(row) => `盘点单 ${row.doc_no}`}
      />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="创建" cancelText="取消" title="新建盘点单" destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{}}>
          <Form.Item name="warehouse_id" label="盘点仓库" rules={[{ required: true }]}>
            <Select options={warehouses.options} loading={warehouses.isLoading} placeholder="选择仓库（默认盘点全部有库存 SKU）" />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
          <span className="muted">创建时锁定系统数量；如需只盘点部分 SKU，可在创建后通过 API 传入 sku_ids。</span>
        </Form>
      </Modal>
      <Modal
        open={!!counting}
        onCancel={() => setCounting(null)}
        width={860}
        title={counting ? `盘点录入：${counting.doc_no} · ${counting.warehouse_name}` : ''}
        footer={[
          <Button key="cancel" onClick={() => setCounting(null)}>
            取消
          </Button>,
          <Button key="save" onClick={() => void saveCounts(false)}>
            保存实盘数
          </Button>,
          <Button key="complete" type="primary" onClick={() => void saveCounts(true)}>
            保存并完成盘点
          </Button>,
        ]}
        destroyOnClose
      >
        {counting && (
          <Table<TakeItem>
            size="small"
            rowKey="sku_id"
            dataSource={counting.items}
            pagination={{ pageSize: 20, size: 'small' }}
            columns={[
              { title: 'SKU', dataIndex: 'sku', width: 160, render: (v: string) => <span className="mono">{v}</span> },
              { title: '名称', dataIndex: 'sku_name', ellipsis: true },
              { title: '系统数量', dataIndex: 'system_qty', width: 100, align: 'right' },
              {
                title: '实盘数量',
                key: 'counted',
                width: 160,
                render: (_: unknown, it: TakeItem) => (
                  <Space>
                    <InputNumber min={0} value={counts[it.sku_id] ?? undefined} onChange={(v) => setCounts({ ...counts, [it.sku_id]: v === null ? null : Number(v) })} style={{ width: 110 }} autoFocus={it.sku_id === counting.items[0]?.sku_id} />
                    <Button size="small" type="text" onClick={() => setCounts({ ...counts, [it.sku_id]: it.system_qty })}>
                      一致
                    </Button>
                  </Space>
                ),
              },
              {
                title: '差异',
                key: 'diff',
                width: 80,
                align: 'right',
                render: (_: unknown, it: TakeItem) => {
                  const c = counts[it.sku_id];
                  if (c === undefined || c === null) return '-';
                  const d = c - it.system_qty;
                  return <span style={{ color: d > 0 ? '#16a34a' : d < 0 ? '#dc2626' : undefined, fontWeight: 600 }}>{d > 0 ? '+' : ''}{d}</span>;
                },
              },
            ]}
            summary={() => {
              const diffs = counting.items.filter((it) => counts[it.sku_id] !== undefined && counts[it.sku_id] !== null && counts[it.sku_id] !== it.system_qty).length;
              return (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={4}>
                    <Space>
                      <StatCard label="差异 SKU" value={diffs} accent={diffs ? '#f97316' : '#16a34a'} />
                      <span className="muted">未录入 {counting.items.filter((it) => counts[it.sku_id] === undefined || counts[it.sku_id] === null).length} 个 SKU；完成盘点前需录入全部实盘数</span>
                    </Space>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              );
            }}
          />
        )}
      </Modal>
    </>
  );
}
