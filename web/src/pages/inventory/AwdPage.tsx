import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { ColumnType } from 'antd/es/table';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { AWD_STATUS, dictOptions } from '@shared/dicts/inventory';
import { StatCard } from '../../components/StatCard.tsx';

interface AwdItem {
  sku_id: number;
  sku?: string;
  sku_name?: string;
  qty: number;
}

interface AwdRow {
  id: number;
  task_no: string;
  store_id: number;
  store_name: string;
  type: string;
  status: string;
  items: AwdItem[];
  tracking_no: string | null;
  requested_at: string | null;
  completed_at: string | null;
  notes: string | null;
}

const FLOW: Record<string, string[]> = { requested: ['processing', 'cancelled'], processing: ['shipped', 'cancelled'], shipped: ['received', 'closed'], received: ['closed'], closed: [], cancelled: [] };
const NEXT_LABEL: Record<string, string> = { processing: '开始处理', shipped: '标记运输', received: '确认签收', closed: '关闭', cancelled: '取消' };

export default function AwdPage() {
  const { message } = App.useApp();
  const stores = useOptions<{ id: number; name: string }>('/api/system/stores/options');
  const [createOpen, setCreateOpen] = useState(false);
  const [form] = Form.useForm<{ store_id: number; type: 'inbound' | 'outbound'; items: AwdItem[]; notes?: string }>();
  const [saving, setSaving] = useState(false);

  const create = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const task = await api.post<AwdRow>('/api/inventory/awd-tasks', { ...values, items: (values.items ?? []).filter((i) => i.sku_id && i.qty) });
      message.success(`已创建 AWD 任务 ${task.task_no}`);
      setCreateOpen(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnType<AwdRow>[] = [
    { title: '任务号', dataIndex: 'task_no', width: 150, render: (v: string) => <span className="mono">{v}</span> },
    { title: '店铺', dataIndex: 'store_name', width: 160 },
    { title: '类型', dataIndex: 'type', width: 80, render: (v: string) => <Tag color={v === 'inbound' ? 'blue' : 'orange'}>{v === 'inbound' ? '入库' : '出库'}</Tag> },
    { title: '商品', dataIndex: 'items', render: (_: unknown, r: AwdRow) => (<div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{r.items.map((it) => <Tag key={it.sku_id} className="mono">{it.sku} ×{it.qty}</Tag>)}</div>) },
    { title: '跟踪号', dataIndex: 'tracking_no', width: 170, render: (v: string | null) => (v ? <span className="mono">{v}</span> : '-') },
    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <StatusTag dict={AWD_STATUS} value={v} /> },
    { title: '申请时间', dataIndex: 'requested_at', width: 150, render: (v: string | null) => (v ? <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> : '-') },
  ];

  return (
    <>
      <ResourcePage<AwdRow>
        title="AWD 库存"
        desc="亚马逊 AWD（仓储配送网络）入库 / 出库任务与库存；入库签收后写入 AWD 仓，补货建议按近 30 天销量 × 45 天计算"
        endpoint="/api/inventory/awd-tasks"
        perm="supply:awd:read"
        columns={columns}
        writePerm="supply:awd:write"
        defaultSort="-id"
        exportName="awd-tasks"
        disableExport
        hideDefaultActions
        actionsColumnWidth={180}
        searchFields={[
          { name: 'keyword', label: '任务号 / 跟踪号', type: 'text' },
          { name: 'type', label: '类型', type: 'select', options: [{ value: 'inbound', label: '入库' }, { value: 'outbound', label: '出库' }] },
          { name: 'status', label: '状态', type: 'select', options: dictOptions(AWD_STATUS) },
          { name: 'store_id', label: '店铺', type: 'remoteSelect', remote: { endpoint: '/api/system/stores/options' } },
        ]}
        toolbar={() => (
          <PermissionGate perm="supply:awd:write">
            <Button size="small" type="primary" onClick={() => { form.resetFields(); setCreateOpen(true); }}>
              新建 AWD 任务
            </Button>
          </PermissionGate>
        )}
        rowActions={(row, ctx) => (FLOW[row.status] ?? []).map((next) => ({ label: NEXT_LABEL[next], danger: next === 'cancelled', perm: 'supply:awd:write', onClick: async () => { await api.put(`/api/inventory/awd-tasks/${row.id}/status`, { status: next }); message.success('状态已更新'); ctx.refetch(); } }))}
        stats={(_s, data) => {
          const s = (data?.summary ?? {}) as { by_status?: Record<string, number>; awd_skus?: number };
          return (
            <div className="stat-grid" style={{ marginBottom: 12 }}>
              {Object.entries(AWD_STATUS).filter(([k]) => s.by_status?.[k]).map(([k, v]) => (
                <StatCard key={k} label={v.label} value={s.by_status?.[k] ?? 0} />
              ))}
              <StatCard label="AWD 在库 SKU" value={s.awd_skus ?? 0} accent="#8b5cf6" />
            </div>
          );
        }}
        detail={(row, ctx) => {
          const suggestions = ((ctx.list.query.data as unknown as { suggestions?: Array<{ sku: string; available: number; daily_sales: number; suggest_qty: number }> } | undefined)?.suggestions ?? []) as Array<{ sku: string; available: number; daily_sales: number; suggest_qty: number }>;
          return (
            <Space direction="vertical" style={{ width: '100%' }} size="middle">
              <DescriptionList
                column={3}
                items={[
                  { label: '任务号', value: row.task_no },
                  { label: '店铺', value: row.store_name },
                  { label: '类型 / 状态', value: (<span><Tag>{row.type === 'inbound' ? '入库' : '出库'}</Tag> <StatusTag dict={AWD_STATUS} value={row.status} /></span>) },
                  { label: '跟踪号', value: row.tracking_no ? <span className="mono">{row.tracking_no}</span> : '-' },
                  { label: '申请时间', value: row.requested_at?.slice(0, 16).replace('T', ' ') },
                  { label: '完成时间', value: row.completed_at?.slice(0, 16).replace('T', ' ') ?? '-' },
                  { label: '备注', value: row.notes, span: 3 },
                ]}
              />
              <Table<AwdItem> size="small" rowKey="sku_id" dataSource={row.items} pagination={false} columns={[{ title: 'SKU', dataIndex: 'sku', render: (v: string) => <span className="mono">{v}</span> }, { title: '名称', dataIndex: 'sku_name' }, { title: '数量', dataIndex: 'qty', width: 100, align: 'right', render: (v: number) => <Num value={v} /> }]} />
              <div>
                <div style={{ fontWeight: 600, marginBottom: 8 }}>AWD 补货建议</div>
                <Table size="small" rowKey="sku" dataSource={suggestions} pagination={false} locale={{ emptyText: 'AWD 仓暂无库存，无补货建议' }} columns={[{ title: 'SKU', dataIndex: 'sku', render: (v: string) => <span className="mono">{v}</span> }, { title: 'AWD 可用', dataIndex: 'available', width: 100, align: 'right' }, { title: '日均销量', dataIndex: 'daily_sales', width: 100, align: 'right' }, { title: '建议补货', dataIndex: 'suggest_qty', width: 100, align: 'right', render: (v: number) => <Tag color="orange">{v}</Tag> }]} />
              </div>
            </Space>
          );
        }}
        detailTitle={(row) => `AWD 任务 ${row.task_no}`}
      />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="创建" cancelText="取消" title="新建 AWD 任务" destroyOnClose>
        <AWDTaskForm form={form} stores={stores.options} loading={stores.isLoading} />
      </Modal>
    </>
  );
}

function AWDTaskForm({ form, stores, loading }: { form: ReturnType<typeof Form.useForm<AwdFormValues>>[0]; stores: Array<{ value: string | number; label: string }>; loading: boolean }) {
  const skus = useOptions<{ id: number; sku: string; name: string }>('/api/catalog/skus/options', { labelKey: ['sku', 'name'] });
  return (
    <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{ type: 'inbound', items: [{ sku_id: undefined, qty: 10 }] }}>
      <Space style={{ display: 'flex' }} align="start">
        <Form.Item name="store_id" label="店铺" rules={[{ required: true }]} style={{ width: 260 }}>
          <Select options={stores} loading={loading} />
        </Form.Item>
        <Form.Item name="type" label="类型" rules={[{ required: true }]} style={{ width: 160 }}>
          <Select options={[{ value: 'inbound', label: '入库' }, { value: 'outbound', label: '出库' }]} />
        </Form.Item>
      </Space>
      <Form.List name="items" rules={[{ validator: async (_, rows) => { if (!rows?.some((r: AwdItem) => r?.sku_id && r?.qty > 0)) throw new Error('请至少添加一行有效商品'); } }]}>
        {(fields, { add, remove }, { errors }) => (
          <>
            {fields.map((f) => (
              <Space key={f.key} align="baseline" style={{ display: 'flex', marginBottom: 6 }} wrap>
                <Form.Item name={[f.name, 'sku_id']} rules={[{ required: true, message: '选择 SKU' }]} style={{ width: 320 }}>
                  <Select showSearch optionFilterProp="label" loading={skus.isLoading} options={skus.options} placeholder="选择 SKU" />
                </Form.Item>
                <Form.Item name={[f.name, 'qty']} rules={[{ required: true, message: '数量' }]} style={{ width: 140 }}>
                  <InputNumber min={1} style={{ width: '100%' }} placeholder="数量" />
                </Form.Item>
                <Button type="link" danger onClick={() => remove(f.name)}>
                  删除
                </Button>
              </Space>
            ))}
            <Form.Item>
              <Button type="dashed" onClick={() => add({ qty: 10 })} block>
                + 添加商品
              </Button>
            </Form.Item>
            <Form.ErrorList errors={errors} />
          </>
        )}
      </Form.List>
      <Form.Item name="notes" label="备注">
        <Input.TextArea rows={2} />
      </Form.Item>
    </Form>
  );
}

interface AwdFormValues {
  store_id: number;
  type: 'inbound' | 'outbound';
  items: AwdItem[];
  notes?: string;
}
