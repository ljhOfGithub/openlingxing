import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { QC_STATUS, dictOptions } from '@shared/dicts/inventory';

interface QcRow {
  id: number;
  qc_no: string;
  warehouse_id: number;
  warehouse_name: string;
  sku_id: number;
  sku: string;
  sku_name: string;
  qty: number;
  passed_qty: number;
  failed_qty: number;
  status: string;
  inspector_name: string | null;
  inspected_at: string | null;
  created_at: string;
  notes: string | null;
}

export default function QualityPage() {
  const { message, modal } = App.useApp();
  const warehouses = useOptions<{ id: number; name: string }>('/api/inventory/warehouses/options');
  const skus = useOptions<{ id: number; sku: string; name: string }>('/api/catalog/skus/options', { labelKey: ['sku', 'name'] });
  const [createOpen, setCreateOpen] = useState(false);
  const [form] = Form.useForm<{ warehouse_id: number; sku_id: number; qty: number; notes?: string }>();
  const [finishForm] = Form.useForm<{ failed_qty: number; notes?: string }>();
  const [saving, setSaving] = useState(false);

  const create = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const qc = await api.post<QcRow>('/api/inventory/quality-checks', values);
      message.success(`已创建质检单 ${qc.qc_no}，${values.qty} 件已转入"质检中"`);
      setCreateOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const finish = (row: QcRow, refetch: () => void) => {
    finishForm.resetFields();
    modal.confirm({
      title: `完成质检 ${row.qc_no}`,
      icon: null,
      content: (
        <Form form={finishForm} layout="vertical" style={{ marginTop: 12 }} initialValues={{ failed_qty: 0 }}>
          <Form.Item name="failed_qty" label="不合格数量" rules={[{ required: true, message: '请输入不合格数量' }, { type: 'number', max: row.qty, message: `不能超过送检数量 ${row.qty}` }]}>
            <InputNumber min={0} max={row.qty} style={{ width: '100%' }} autoFocus />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
          <span className="muted">合格数量转入可用库存，不合格数量转入残次库存。</span>
        </Form>
      ),
      okText: '完成',
      cancelText: '取消',
      onOk: async () => {
        const v = await finishForm.validateFields();
        await api.post(`/api/inventory/quality-checks/${row.id}/finish`, v);
        message.success('质检已完成并过账');
        refetch();
      },
    });
  };

  const columns: ColumnType<QcRow>[] = [
    { title: '质检单号', dataIndex: 'qc_no', width: 140, render: (v: string) => <span className="mono">{v}</span> },
    { title: 'SKU', dataIndex: 'sku', width: 220, render: (v: string, r: QcRow) => (<div><span className="mono">{v}</span><div className="muted" style={{ fontSize: 11 }}>{r.sku_name}</div></div>) },
    { title: '仓库', dataIndex: 'warehouse_name', width: 150 },
    { title: '送检数量', dataIndex: 'qty', width: 90, align: 'right' },
    { title: '合格', dataIndex: 'passed_qty', width: 80, align: 'right', render: (v: number) => v || '-' },
    { title: '不合格', dataIndex: 'failed_qty', width: 80, align: 'right', render: (v: number) => (v ? <Tag color="red">{v}</Tag> : v || '-') },
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={QC_STATUS} value={v} /> },
    { title: '质检员', dataIndex: 'inspector_name', width: 90, render: (v: string | null) => v ?? '-' },
    { title: '创建时间', dataIndex: 'created_at', width: 150, render: (v: string) => <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> },
  ];

  return (
    <>
      <ResourcePage<QcRow>
        title="质检管理"
        desc="收货质检：送检数量先转入“质检中”（可用库存扣减），质检完成后合格品回到可用、不合格品转入残次"
        endpoint="/api/inventory/quality-checks"
        perm="supply:stock_doc:read"
        columns={columns}
        defaultSort="-id"
        exportName="quality-checks"
        hideDefaultActions
        actionsColumnWidth={140}
        searchFields={[
          { name: 'keyword', label: '关键词', type: 'text', placeholder: '质检单号 / SKU' },
          { name: 'status', label: '状态', type: 'select', options: dictOptions(QC_STATUS) },
          { name: 'warehouse_id', label: '仓库', type: 'remoteSelect', remote: { endpoint: '/api/inventory/warehouses/options' } },
        ]}
        toolbar={() => (
          <PermissionGate perm="supply:stock_doc:write">
            <Button size="small" type="primary" onClick={() => setCreateOpen(true)}>
              新建质检
            </Button>
          </PermissionGate>
        )}
        rowActions={(row, ctx) => [
          ...(row.status === 'pending' ? [{ label: '完成质检', perm: 'supply:stock_doc:write', onClick: () => finish(row, ctx.refetch) }] : []),
        ]}
        stats={(_s, data) => {
          const s = (data?.summary ?? {}) as { pending?: number; pending_qty?: number; pass_rate?: number | null };
          return (
            <div className="stat-grid" style={{ marginBottom: 12 }}>
              <div className="stat-card"><div className="accent" style={{ background: '#f97316' }} /><div className="label">待检单</div><div className="value">{s.pending ?? 0}</div></div>
              <div className="stat-card"><div className="accent" style={{ background: '#2563eb' }} /><div className="label">待检数量</div><div className="value">{s.pending_qty ?? 0}</div></div>
              <div className="stat-card"><div className="accent" style={{ background: '#16a34a' }} /><div className="label">合格率</div><div className="value">{s.pass_rate === null || s.pass_rate === undefined ? '-' : `${s.pass_rate}%`}</div></div>
            </div>
          );
        }}
      />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="送检" cancelText="取消" title="新建质检" destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item name="warehouse_id" label="仓库" rules={[{ required: true }]}>
            <Select options={warehouses.options} loading={warehouses.isLoading} />
          </Form.Item>
          <Form.Item name="sku_id" label="SKU" rules={[{ required: true }]}>
            <Select showSearch optionFilterProp="label" options={skus.options} loading={skus.isLoading} />
          </Form.Item>
          <Form.Item name="qty" label="送检数量" rules={[{ required: true, message: '请输入数量' }]}>
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
