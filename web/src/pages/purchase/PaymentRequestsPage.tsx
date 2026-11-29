import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import { DateOnly, DateTime, Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { useListQuery, useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PAY_METHODS, PR_STATUS, PR_TYPE, dictOptions } from '@shared/dicts/purchase';

interface PrRow {
  id: number;
  pr_no: string;
  po_id: number | null;
  po_no: string | null;
  supplier_id: number;
  supplier_name: string;
  amount: number;
  type: string;
  status: string;
  due_date: string | null;
  paid_at: string | null;
  method: string | null;
  creator_name: string | null;
  created_at: string;
  remarks: string | null;
}

interface PaymentRow {
  id: number;
  pr_no: string;
  po_no: string | null;
  supplier_name: string;
  amount: number;
  method: string;
  paid_at: string;
  voucher_no: string | null;
  creator_name: string | null;
}

type PrForm = { po_id?: number | null; supplier_id: number; amount: number; type: 'deposit' | 'balance' | 'full'; due_date?: string; remarks?: string };

export default function PaymentRequestsPage() {
  const { message, modal } = App.useApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<PrForm>();
  const [payFormInstance] = Form.useForm<{ amount: number; method: string; paid_at?: string; voucher_no?: string }>();
  const suppliers = useOptions<{ id: number; name: string }>('/api/purchase/suppliers/options');
  const pos = useListQuery<{ id: number; po_no: string; supplier_id: number; total_amount: number; paid_amount: number; status: string }>('/api/purchase/orders', { defaultPageSize: 500, extraParams: { status: 'in_progress' } });
  const poOptions = pos.items.map((p) => ({ value: p.id, label: `${p.po_no}（未付 ¥${(p.total_amount - p.paid_amount).toFixed(2)}）` }));

  const create = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      await api.post('/api/purchase/payment-requests', { ...values, po_id: values.po_id ?? null });
      message.success('请款单已创建');
      setCreateOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const act = async (row: PrRow, action: 'submit' | 'cancel', ctx: ResourceContext<PrRow>) => {
    await api.post(`/api/purchase/payment-requests/${row.id}/${action}`);
    message.success(action === 'submit' ? '已提交审批' : '已取消');
    ctx.refetch();
  };

  const pay = (row: PrRow, ctx: ResourceContext<PrRow>) => {
    payFormInstance.resetFields();
    modal.confirm({
      title: `付款：${row.pr_no} · ${row.supplier_name}`,
      icon: null,
      content: (
        <Form form={payFormInstance} layout="vertical" style={{ marginTop: 12 }} initialValues={{ amount: row.amount, method: 'bank', paid_at: new Date().toISOString().slice(0, 10) }}>
          <Form.Item name="amount" label="付款金额" rules={[{ required: true }]}>
            <InputNumber min={0.01} step={0.01} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="method" label="付款方式" rules={[{ required: true }]}>
            <Select options={Object.entries(PAY_METHODS).map(([value, label]) => ({ value, label }))} />
          </Form.Item>
          <Form.Item name="paid_at" label="付款日期">
            <Input type="date" />
          </Form.Item>
          <Form.Item name="voucher_no" label="凭证号">
            <Input />
          </Form.Item>
        </Form>
      ),
      okText: '确认付款',
      cancelText: '取消',
      onOk: async () => {
        const v = await payFormInstance.validateFields();
        await api.post(`/api/purchase/payment-requests/${row.id}/pay`, v);
        message.success('付款成功，采购单已付金额已更新');
        ctx.refetch();
      },
    });
  };


  const columns: ColumnType<PrRow>[] = [
    { title: '请款单号', dataIndex: 'pr_no', width: 130, render: (v: string) => <span className="mono">{v}</span> },
    { title: '供应商', dataIndex: 'supplier_name', width: 200, ellipsis: true },
    { title: '采购单', dataIndex: 'po_no', width: 130, render: (v: string | null) => (v ? <span className="mono">{v}</span> : '-') },
    { title: '类型', dataIndex: 'type', width: 90, render: (v: string) => <StatusTag dict={PR_TYPE} value={v} /> },
    { title: '金额 (CNY)', dataIndex: 'amount', width: 120, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={PR_STATUS} value={v} /> },
    { title: '到期日', dataIndex: 'due_date', width: 110, render: (v: string | null, r: PrRow) => { const overdue = v && r.status === 'approved' && v < new Date().toISOString().slice(0, 10); return <span style={{ color: overdue ? '#dc2626' : undefined }}><DateOnly value={v} />{overdue ? ' 逾期' : ''}</span>; } },
    { title: '付款时间', dataIndex: 'paid_at', width: 150, render: (v: string | null) => <DateTime value={v} /> },
    { title: '创建人', dataIndex: 'creator_name', width: 90, render: (v: string | null) => v ?? '-' },
  ];

  return (
    <ResourcePage<PrRow>
      title="请款付款"
      desc="按现结 / 月结发起请款（预付款、尾款、全款）→ 审批 → 付款；付款后自动累计到采购单已付金额"
      endpoint="/api/purchase/payment-requests"
      perm="supply:payment_request:read"
      writePerm="supply:payment_request:write"
      columns={columns}
      defaultSort="-id"
      exportName="payment-requests"
      hideDefaultActions
      actionsColumnWidth={200}
      searchFields={[
        { name: 'keyword', label: '关键词', type: 'text', placeholder: '单号 / 供应商' },
        { name: 'status', label: '状态', type: 'select', options: dictOptions(PR_STATUS) },
        { name: 'supplier_id', label: '供应商', type: 'remoteSelect', remote: { endpoint: '/api/purchase/suppliers/options' } },
        { name: 'type', label: '类型', type: 'select', options: dictOptions(PR_TYPE) },
      ]}
      toolbar={({ refetch }) => (
        <Space>
          <Button size="small" type="primary" onClick={() => { form.resetFields(); setCreateOpen(true); }}>
            新建请款
          </Button>
          <Button size="small" onClick={() => refetch()}>刷新</Button>
        </Space>
      )}
      rowActions={(row, ctx) => [
        ...(row.status === 'draft' ? [{ label: '提交审批', onClick: () => act(row, 'submit', ctx) }] : []),
        ...(['approved', 'pending_approval'].includes(row.status) ? [{ label: '付款', onClick: () => pay(row, ctx) }] : []),
        ...(['draft', 'pending_approval', 'approved', 'rejected'].includes(row.status) ? [{ label: '取消', danger: true, onClick: () => act(row, 'cancel', ctx) }] : []),
        ...(row.status === 'draft' ? [{ label: '删除', danger: true, onClick: () => ctx.remove(row) }] : []),
      ]}
      stats={(_s, data) => {
        const s = (data?.summary ?? {}) as Record<string, { count: number; amount: number }>;
        return (
          <Space style={{ marginBottom: 10 }} wrap>
            {Object.entries(PR_STATUS).filter(([k]) => s[k]).map(([k, v]) => (
              <Tag key={k} color={v.color}>
                {v.label} <b>{s[k]?.count}</b> · <Money value={s[k]?.amount} compact />
              </Tag>
            ))}
          </Space>
        );
      }}
      detail={(row) => (
        <Table
          size="small"
          rowKey="id"
          dataSource={[row]}
          pagination={false}
          columns={[{ title: '供应商', dataIndex: 'supplier_name' }, { title: '采购单', dataIndex: 'po_no' }, { title: '金额', dataIndex: 'amount', render: (v: number) => <Money value={v} /> }, { title: '备注', dataIndex: 'remarks' }]}
        />
      )}
      detailTitle={(row) => `请款单 ${row.pr_no}`}
    >
      <Tabs style={{ marginTop: 16 }} items={[{ key: 'payments', label: '付款记录', children: <PaymentsTab /> }]} />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="创建" cancelText="取消" title="新建请款" destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{ type: 'balance', po_id: null }}>
          <Form.Item name="supplier_id" label="供应商" rules={[{ required: true, message: '请选择供应商' }]}>
            <Select showSearch optionFilterProp="label" options={suppliers.options} loading={suppliers.isLoading} />
          </Form.Item>
          <Form.Item name="po_id" label="关联采购单（可选，金额不能超过未付金额）" help="仅列出执行中的采购单">
            <Select allowClear showSearch optionFilterProp="label" options={poOptions} loading={pos.isLoading} />
          </Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="type" label="类型" rules={[{ required: true }]} style={{ width: 160 }}>
              <Select options={dictOptions(PR_TYPE)} />
            </Form.Item>
            <Form.Item name="amount" label="金额 (CNY)" rules={[{ required: true, message: '请输入金额' }]} style={{ width: 180 }}>
              <InputNumber min={0.01} step={0.01} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="due_date" label="到期日" style={{ width: 160 }}>
              <Input type="date" />
            </Form.Item>
          </Space>
          <Form.Item name="remarks" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </ResourcePage>
  );
}

function PaymentsTab() {
  const list = useListQuery<PaymentRow>('/api/purchase/payments', { defaultPageSize: 50 });
  return (
    <Table<PaymentRow>
      rowKey="id"
      size="small"
      dataSource={list.items}
      loading={list.isLoading}
      pagination={{ current: list.params.page, pageSize: list.params.pageSize, total: list.total, size: 'small', onChange: (p, ps) => list.setPage(p, ps) }}
      columns={[
        { title: '付款时间', dataIndex: 'paid_at', width: 150, render: (v: string) => <DateTime value={v} /> },
        { title: '请款单', dataIndex: 'pr_no', render: (v: string) => <span className="mono">{v}</span> },
        { title: '采购单', dataIndex: 'po_no', render: (v: string | null) => (v ? <span className="mono">{v}</span> : '-') },
        { title: '供应商', dataIndex: 'supplier_name', width: 200 },
        { title: '金额', dataIndex: 'amount', width: 120, align: 'right', render: (v: number) => <Money value={v} /> },
        { title: '方式', dataIndex: 'method', width: 120, render: (v: string) => PAY_METHODS[v] ?? v },
        { title: '凭证号', dataIndex: 'voucher_no', render: (v: string | null) => v ?? '-' },
        { title: '操作人', dataIndex: 'creator_name', width: 100, render: (v: string | null) => v ?? '-' },
      ]}
    />
  );
}
