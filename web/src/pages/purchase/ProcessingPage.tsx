import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateTime, Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PROC_STATUS, dictOptions } from '@shared/dicts/purchase';

interface BomLine {
  sku_id: number;
  qty: number;
  sku?: string;
  sku_name?: string;
  unit_cost?: number;
  available?: number;
}

interface ProcRow {
  id: number;
  po_no: string;
  type: string;
  target_sku_id: number;
  target_sku: string;
  target_sku_name: string;
  qty: number;
  bom: BomLine[];
  source_warehouse_id: number;
  target_warehouse_id: number;
  source_warehouse_name: string;
  target_warehouse_name: string;
  supplier_name: string | null;
  status: string;
  planned_date: string | null;
  material_cost: number;
  labor_cost: number;
  started_at: string | null;
  finished_at: string | null;
  creator_name: string | null;
  remarks: string | null;
}

type ProcForm = { type: 'processing' | 'outsourcing'; target_sku_id: number; qty: number; source_warehouse_id: number; target_warehouse_id: number; supplier_id?: number | null; planned_date?: string; labor_cost?: number; remarks?: string };

export default function ProcessingPage() {
  const { message } = App.useApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<ProcForm>();
  const skus = useOptions<{ id: number; sku: string; name: string; is_combo: boolean }>('/api/catalog/skus/options', { labelKey: ['sku', 'name'], params: { limit: 1000 } });
  const warehouses = useOptions<{ id: number; name: string }>('/api/inventory/warehouses/options');
  const suppliers = useOptions<{ id: number; name: string }>('/api/purchase/suppliers/options');

  const create = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const row = await api.post<ProcRow>('/api/purchase/processing-orders', { ...values, supplier_id: values.supplier_id ?? null });
      message.success(`已创建加工单 ${row.po_no}，物料成本 ¥${row.material_cost}`);
      setCreateOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const act = async (row: ProcRow, action: 'submit' | 'start' | 'finish' | 'cancel', ctx: ResourceContext<ProcRow>) => {
    if (action === 'finish') {
      const body = await new Promise<{ finished_qty?: number; labor_cost?: number }>((resolve) => {
        modal.confirm({
          title: `完工入库：${row.po_no}`,
          icon: null,
          content: (
            <Form form={finishForm} layout="vertical" style={{ marginTop: 12 }} initialValues={{ finished_qty: row.qty, labor_cost: row.labor_cost }}>
              <Form.Item name="finished_qty" label="成品数量" rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item>
              <Form.Item name="labor_cost" label="加工费 (CNY)" rules={[{ required: true }]}><InputNumber min={0} step={0.01} style={{ width: '100%' }} /></Form.Item>
              <span className="muted">成品单位成本 =（物料成本 + 加工费）÷ 成品数量 = ¥{((row.material_cost + row.labor_cost) / row.qty).toFixed(3)}</span>
            </Form>
          ),
          okText: '完工入库',
          cancelText: '取消',
          onOk: () => finishForm.validateFields().then(resolve),
          onCancel: () => resolve({}),
        });
      });
      if (!body.finished_qty) return;
      await api.post(`/api/purchase/processing-orders/${row.id}/finish`, body);
    } else await api.post(`/api/purchase/processing-orders/${row.id}/${action}`);
    message.success({ submit: '已提交审批', start: '已领料，开始加工', finish: '完工入库完成', cancel: '已取消' }[action]);
    ctx.refetch();
  };
  const { modal } = App.useApp();
  const [finishForm] = Form.useForm<{ finished_qty: number; labor_cost: number }>();

  const columns: ColumnType<ProcRow>[] = [
    { title: '加工单号', dataIndex: 'po_no', width: 130, render: (v: string) => <span className="mono">{v}</span> },
    { title: '类型', dataIndex: 'type', width: 90, render: (v: string) => <Tag color={v === 'outsourcing' ? 'orange' : 'blue'}>{v === 'outsourcing' ? '委外' : '组装'}</Tag> },
    { title: '成品', dataIndex: 'target_sku', width: 240, render: (v: string, r: ProcRow) => (<div><span className="mono">{v}</span><div className="muted" style={{ fontSize: 11 }}>{r.target_sku_name} × {r.qty}</div></div>) },
    { title: '物料', dataIndex: 'bom', render: (_: unknown, r: ProcRow) => (<div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{r.bom.map((b) => <Tag key={b.sku_id} className="mono">{b.sku} ×{b.qty}</Tag>)}</div>) },
    { title: '领料仓 → 入库仓', key: 'wh', width: 220, render: (_: unknown, r: ProcRow) => (<span>{r.source_warehouse_name} → {r.target_warehouse_name}</span>) },
    { title: '物料 / 加工费', key: 'cost', width: 170, align: 'right', render: (_: unknown, r: ProcRow) => (<span><Money value={r.material_cost} /> / <Money value={r.labor_cost} /></span>) },
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={PROC_STATUS} value={v} /> },
    { title: '计划日期', dataIndex: 'planned_date', width: 110, render: (v: string | null) => v ?? '-' },
  ];

  return (
    <>
      <ResourcePage<ProcRow>
        title="委外加工"
        desc="组合装 / 套装组装或委外加工：BOM 自动取自组合装 SKU；领料 → 加工 → 完工入库，成品按（物料 + 加工费）÷ 数量计算单位成本"
        endpoint="/api/purchase/processing-orders"
        perm="supply:processing:read"
        writePerm="supply:processing:write"
        columns={columns}
        defaultSort="-id"
        exportName="processing-orders"
        hideDefaultActions
        actionsColumnWidth={240}
        searchFields={[
          { name: 'keyword', label: '关键词', type: 'text', placeholder: '单号 / SKU' },
          { name: 'status', label: '状态', type: 'select', options: dictOptions(PROC_STATUS) },
          { name: 'type', label: '类型', type: 'select', options: [{ value: 'processing', label: '组装加工' }, { value: 'outsourcing', label: '委外加工' }] },
        ]}
        toolbar={() => (
          <PermissionGate perm="supply:processing:write">
            <Button size="small" type="primary" onClick={() => { form.resetFields(); setCreateOpen(true); }}>
              新建加工单
            </Button>
          </PermissionGate>
        )}
        rowActions={(row, ctx) => [
          ...(row.status === 'draft' || row.status === 'rejected' ? [{ label: '提交', onClick: () => act(row, 'submit', ctx) }] : []),
          ...(row.status === 'approved' ? [{ label: '开始加工（领料）', onClick: () => act(row, 'start', ctx) }] : []),
          ...(row.status === 'in_progress' ? [{ label: '完工入库', onClick: () => act(row, 'finish', ctx) }] : []),
          ...(['draft', 'pending_approval', 'approved', 'rejected'].includes(row.status) ? [{ label: '取消', danger: true, onClick: () => act(row, 'cancel', ctx) }] : []),
        ]}
        stats={(_s, data) => {
          const s = (data?.summary ?? {}) as Record<string, number>;
          return (
            <Space style={{ marginBottom: 10 }} wrap>
              {Object.entries(PROC_STATUS).filter(([k]) => s[k]).map(([k, v]) => (<Tag key={k} color={v.color}>{v.label} <b>{s[k]}</b></Tag>))}
            </Space>
          );
        }}
        detail={(row) => (
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <DescriptionList column={4} items={[{ label: '加工单号', value: row.po_no }, { label: '状态', value: <StatusTag dict={PROC_STATUS} value={row.status} /> }, { label: '成品', value: `${row.target_sku} × ${row.qty}` }, { label: '加工费', value: <Money value={row.labor_cost} /> }, { label: '开始', value: <DateTime value={row.started_at} /> }, { label: '完工', value: <DateTime value={row.finished_at} /> }, { label: '创建人', value: row.creator_name }, { label: '委外供应商', value: row.supplier_name }, { label: '备注', value: row.remarks, span: 3 }]} />
            <Table<BomLine> size="small" rowKey="sku_id" dataSource={row.bom} pagination={false} columns={[{ title: '物料 SKU', dataIndex: 'sku', render: (v: string) => <span className="mono">{v}</span> }, { title: '名称', dataIndex: 'sku_name' }, { title: '需求数量', dataIndex: 'qty', width: 100, align: 'right', render: (v: number) => <Num value={v} /> }, { title: '单位成本', dataIndex: 'unit_cost', width: 100, align: 'right', render: (v: number | undefined) => <Money value={v} /> }, { title: '领料仓可用', dataIndex: 'available', width: 100, align: 'right', render: (v: number | undefined, b: BomLine) => (v === undefined ? '-' : <span style={{ color: v < b.qty ? '#dc2626' : undefined }}><Num value={v} /></span>) }]} />
          </Space>
        )}
        detailTitle={(row) => `加工单 ${row.po_no}`}
      />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="保存草稿" cancelText="取消" title="新建加工单" width={720} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{ type: 'processing', qty: 10, labor_cost: 0 }}>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="type" label="类型" style={{ width: 180 }}><Select options={[{ value: 'processing', label: '组装加工' }, { value: 'outsourcing', label: '委外加工' }]} /></Form.Item>
            <Form.Item name="target_sku_id" label="成品 SKU（组合装自动带 BOM）" rules={[{ required: true }]} style={{ width: 360 }}><Select showSearch optionFilterProp="label" options={skus.options} loading={skus.isLoading} /></Form.Item>
            <Form.Item name="qty" label="成品数量" rules={[{ required: true }]} style={{ width: 140 }}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item>
          </Space>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="source_warehouse_id" label="领料仓" rules={[{ required: true }]} style={{ width: 220 }}><Select options={warehouses.options} loading={warehouses.isLoading} /></Form.Item>
            <Form.Item name="target_warehouse_id" label="成品入库仓" rules={[{ required: true }]} style={{ width: 220 }}><Select options={warehouses.options} loading={warehouses.isLoading} /></Form.Item>
            <Form.Item name="labor_cost" label="加工费 (CNY)" style={{ width: 160 }}><InputNumber min={0} step={0.01} style={{ width: '100%' }} /></Form.Item>
          </Space>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="supplier_id" label="委外供应商（可选）" style={{ width: 300 }}><Select allowClear showSearch optionFilterProp="label" options={suppliers.options} loading={suppliers.isLoading} /></Form.Item>
            <Form.Item name="planned_date" label="计划日期" style={{ width: 160 }}><Input type="date" /></Form.Item>
          </Space>
          <Form.Item name="remarks" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
