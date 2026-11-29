import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import { Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { LineItemsEditor, type LineItem } from '../../components/LineItemsEditor.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { RETURN_STATUS, dictOptions } from '@shared/dicts/purchase';

interface ReturnRow {
  id: number;
  pr_no: string;
  po_id: number | null;
  po_no: string | null;
  supplier_id: number;
  supplier_name: string;
  warehouse_id: number;
  warehouse_name: string;
  items: Array<LineItem & { sku?: string; sku_name?: string }>;
  reason: string | null;
  refund_amount: number;
  status: string;
  shipped_at: string | null;
  completed_at: string | null;
  created_at: string;
}

const FLOW: Record<string, string[]> = { requested: ['approved', 'cancelled'], approved: ['shipped', 'cancelled'], shipped: ['completed', 'closed'], completed: [], closed: [], cancelled: [] };
const NEXT: Record<string, string> = { approved: '同意退回', shipped: '已退回（出库）', completed: '退款完成', closed: '关闭', cancelled: '取消' };

export default function PurchaseReturnsPage() {
  const { message } = App.useApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<{ supplier_id: number; warehouse_id: number; po_id?: number | null; reason?: string; refund_amount?: number; items: LineItem[] }>();
  const suppliers = useOptions<{ id: number; name: string }>('/api/purchase/suppliers/options');
  const warehouses = useOptions<{ id: number; name: string }>('/api/inventory/warehouses/options');

  const create = async () => {
    const values = await form.validateFields();
    const items = (values.items ?? []).filter((it) => it.sku_id && it.qty > 0).map((it) => ({ sku_id: it.sku_id, qty: it.qty, reason: it.reason }));
    if (!items.length) return message.warning('请添加商品');
    setSaving(true);
    try {
      await api.post('/api/purchase/returns', { ...values, po_id: values.po_id ?? null, items });
      message.success('退换货单已创建');
      setCreateOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const transition = async (row: ReturnRow, status: string, ctx: ResourceContext<ReturnRow>) => {
    await api.put(`/api/purchase/returns/${row.id}/status`, { status });
    message.success(NEXT[status] ?? '已更新');
    ctx.refetch();
  };

  const columns = [
    { title: '退换单号', dataIndex: 'pr_no', width: 130, render: (v: string) => <span className="mono">{v}</span> },
    { title: '供应商', dataIndex: 'supplier_name', width: 200 },
    { title: '采购单', dataIndex: 'po_no', width: 130, render: (v: string | null) => (v ? <span className="mono">{v}</span> : '-') },
    { title: '商品', dataIndex: 'items', render: (_: unknown, r: ReturnRow) => (<Space wrap>{r.items.map((it) => <Tag key={it.sku_id} className="mono">{it.sku} ×{it.qty}</Tag>)}</Space>) },
    { title: '退货仓', dataIndex: 'warehouse_name', width: 130 },
    { title: '退款金额', dataIndex: 'refund_amount', width: 110, align: 'right' as const, render: (v: number) => <Money value={v} /> },
    { title: '原因', dataIndex: 'reason', width: 160, ellipsis: true },
    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <StatusTag dict={RETURN_STATUS} value={v} /> },
  ];

  return (
    <>
      <ResourcePage<ReturnRow>
        title="采购退换货"
        desc="不合格品退回供应商：申请 → 同意 → 退回出库 → 退款完成；退回出库写入库存流水"
        endpoint="/api/purchase/returns"
        perm="supply:purchase_return:read"
        writePerm="supply:purchase_return:write"
        columns={columns}
        defaultSort="-id"
        exportName="purchase-returns"
        hideDefaultActions
        actionsColumnWidth={200}
        searchFields={[{ name: 'keyword', label: '关键词', type: 'text' }, { name: 'status', label: '状态', type: 'select', options: dictOptions(RETURN_STATUS) }, { name: 'supplier_id', label: '供应商', type: 'remoteSelect', remote: { endpoint: '/api/purchase/suppliers/options' } }]}
        toolbar={() => (<PermissionGate perm="supply:purchase_return:write"><Button size="small" type="primary" onClick={() => { form.resetFields(); setCreateOpen(true); }}>新建退换单</Button></PermissionGate>)}
        rowActions={(row, ctx) => (FLOW[row.status] ?? []).map((next) => ({ label: NEXT[next], danger: next === 'cancelled', onClick: () => transition(row, next, ctx) }))}
        detail={(row) => (<Table size="small" rowKey="sku_id" dataSource={row.items} pagination={false} columns={[{ title: 'SKU', dataIndex: 'sku', render: (v: string) => <span className="mono">{v}</span> }, { title: '名称', dataIndex: 'sku_name' }, { title: '数量', dataIndex: 'qty', width: 100, align: 'right', render: (v: number) => <Num value={v} /> }, { title: '原因', dataIndex: 'reason' }]} />)}
        detailTitle={(row) => `退换单 ${row.pr_no}`}
      />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="创建" cancelText="取消" title="新建退换单" width={820} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{ items: [] }}>
          <Form.Item name="supplier_id" label="供应商" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={suppliers.options} loading={suppliers.isLoading} /></Form.Item>
          <Form.Item name="warehouse_id" label="退货仓" rules={[{ required: true }]}><Select options={warehouses.options} loading={warehouses.isLoading} /></Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="reason" label="原因" style={{ width: 320 }}><Input placeholder="如 质量瑕疵 / 发错货" /></Form.Item>
            <Form.Item name="refund_amount" label="退款金额 (CNY)" style={{ width: 200 }}><InputNumber min={0} step={0.01} style={{ width: '100%' }} /></Form.Item>
          </Space>
          <Form.Item name="items" label="商品明细" rules={[{ required: true, message: '请添加商品' }]}><LineItemsEditor showReason /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
