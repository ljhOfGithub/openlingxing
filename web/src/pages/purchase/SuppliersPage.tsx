import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Modal, Rate, Select, Space, Switch, Table, Tabs, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateOnly, DateTime, Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { api } from '../../api/client.ts';
import { PO_STATUS, SUPPLIER_TYPES, dictOptions } from '@shared/dicts/purchase';

interface SupplierRow {
  id: number;
  code: string;
  name: string;
  type: string;
  contact: string | null;
  phone: string | null;
  wechat: string | null;
  email: string | null;
  address: string | null;
  settlement_type: string;
  payment_terms_days: number;
  rating: number;
  status: string;
  portal_enabled: boolean;
  alibaba_shop: string | null;
  notes: string | null;
  po_count: number;
  total_amount: number;
  paid_amount: number;
  sku_count: number;
}

export default function SuppliersPage() {
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<Partial<SupplierRow> | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<Partial<SupplierRow>>();

  const openForm = (row?: SupplierRow) => {
    setEditing(row ?? null);
    form.resetFields();
    form.setFieldsValue((row ?? { type: 'factory', settlement_type: 'monthly', payment_terms_days: 30, rating: 4, status: 'active', currency: 'CNY' }) as never);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing?.id) await api.put(`/api/purchase/suppliers/${editing.id}`, values);
      else await api.post('/api/purchase/suppliers', { ...values, code: values.code ?? `SUP${String(Date.now()).slice(-6)}` });
      message.success('已保存');
      setOpen(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnType<SupplierRow>[] = [
    { title: '编码', dataIndex: 'code', width: 90, render: (v: string) => <span className="mono">{v}</span> },
    { title: '供应商', dataIndex: 'name', width: 240, render: (v: string, r: SupplierRow) => (<div><div>{v}</div><div className="muted" style={{ fontSize: 11 }}>{r.contact} · {r.phone} {r.alibaba_shop ? `· 1688: ${r.alibaba_shop}` : ''}</div></div>) },
    { title: '类型', dataIndex: 'type', width: 100, render: (v: string) => <StatusTag dict={SUPPLIER_TYPES} value={v} /> },
    { title: '评分', dataIndex: 'rating', width: 140, sorter: true, render: (v: number) => <Rate disabled allowHalf value={v} style={{ fontSize: 12 }} /> },
    { title: '结算', key: 'settle', width: 110, render: (_: unknown, r: SupplierRow) => (r.settlement_type === 'cash' ? <Tag>现结</Tag> : <Tag color="blue">月结 {r.payment_terms_days} 天</Tag>) },
    { title: 'SKU', dataIndex: 'sku_count', width: 70, align: 'right' },
    { title: '采购单', dataIndex: 'po_count', width: 80, align: 'right' },
    { title: '累计采购 (CNY)', dataIndex: 'total_amount', width: 140, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
    { title: '已付款', dataIndex: 'paid_amount', width: 120, align: 'right', render: (v: number) => <Money value={v} /> },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => (v === 'active' ? <Tag color="green">合作中</Tag> : v === 'blacklisted' ? <Tag color="red">黑名单</Tag> : <Tag>停用</Tag>) },
  ];

  return (
    <ResourcePage<SupplierRow>
      title="供应商"
      desc="供应商档案、结算方式、供货价与绩效（按时到货率 / 合格率）；黑名单供应商不能用于新采购单"
      endpoint="/api/purchase/suppliers"
      perm="supply:supplier:read"
      writePerm="supply:supplier:write"
      columns={columns}
      defaultSort="-total_amount"
      exportName="suppliers"
      hideDefaultActions
      actionsColumnWidth={200}
      searchFields={[
        { name: 'keyword', label: '关键词', type: 'text', placeholder: '名称 / 编码 / 联系人 / 1688 店铺' },
        { name: 'type', label: '类型', type: 'select', options: dictOptions(SUPPLIER_TYPES) },
        { name: 'settlement_type', label: '结算', type: 'select', options: [{ value: 'cash', label: '现结' }, { value: 'monthly', label: '月结' }] },
        { name: 'status', label: '状态', type: 'select', options: [{ value: 'active', label: '合作中' }, { value: 'inactive', label: '停用' }, { value: 'blacklisted', label: '黑名单' }] },
      ]}
      toolbar={() => (
        <Button size="small" type="primary" onClick={() => openForm()}>
          新建供应商
        </Button>
      )}
      rowActions={(row, ctx) => [
        { label: '编辑', onClick: () => openForm(row) },
        {
          label: row.status === 'active' ? '停用' : '启用',
          confirm: row.status === 'active' ? `停用 ${row.name}？` : false,
          onClick: async () => {
            await api.put(`/api/purchase/suppliers/${row.id}`, { status: row.status === 'active' ? 'inactive' : 'active' });
            ctx.refetch();
          },
        },
        { label: '加入黑名单', danger: true, hidden: row.status === 'blacklisted', confirm: `将 ${row.name} 加入黑名单？`, onClick: async () => { await api.put(`/api/purchase/suppliers/${row.id}`, { status: 'blacklisted' }); ctx.refetch(); } },
        { label: '删除', danger: true, hidden: row.po_count > 0, onClick: () => ctx.remove(row) },
      ]}
      detail={(row) => <SupplierDetail row={row} onEdit={() => openForm(row)} />}
      detailTitle={(row) => row.name}
      detailWidth={960}
    >
      <Modal open={open} onCancel={() => setOpen(false)} onOk={submit} confirmLoading={saving} okText="保存" cancelText="取消" title={editing?.id ? '编辑供应商' : '新建供应商'} width={720} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="code" label="编码" style={{ width: 160 }} help="留空自动生成">
              <Input />
            </Form.Item>
            <Form.Item name="name" label="供应商名称" rules={[{ required: true }]} style={{ width: 320 }}>
              <Input />
            </Form.Item>
            <Form.Item name="type" label="类型" style={{ width: 160 }}>
              <Select options={dictOptions(SUPPLIER_TYPES)} />
            </Form.Item>
          </Space>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="contact" label="联系人" style={{ width: 160 }}>
              <Input />
            </Form.Item>
            <Form.Item name="phone" label="电话" style={{ width: 160 }}>
              <Input />
            </Form.Item>
            <Form.Item name="wechat" label="微信" style={{ width: 160 }}>
              <Input />
            </Form.Item>
            <Form.Item name="alibaba_shop" label="1688 店铺" style={{ width: 160 }}>
              <Input />
            </Form.Item>
          </Space>
          <Form.Item name="email" label="邮箱">
            <Input />
          </Form.Item>
          <Form.Item name="address" label="地址">
            <Input />
          </Form.Item>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="settlement_type" label="结算方式" style={{ width: 160 }}>
              <Select options={[{ value: 'cash', label: '现结' }, { value: 'monthly', label: '月结' }]} />
            </Form.Item>
            <Form.Item name="payment_terms_days" label="账期（天）" style={{ width: 140 }}>
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="rating" label="评分" style={{ width: 200 }}>
              <Rate allowHalf />
            </Form.Item>
            <Form.Item name="portal_enabled" label="开放供应商门户" valuePropName="checked" style={{ width: 160 }}>
              <Switch />
            </Form.Item>
          </Space>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </ResourcePage>
  );
}

function SupplierDetail({ row, onEdit }: { row: SupplierRow; onEdit: () => void }) {
  const q = useQuery({ queryKey: ['supplier-detail', row.id], queryFn: () => api.get<SupplierRow & { orders: Array<{ id: number; po_no: string; status: string; total_amount: number; paid_amount: number; expected_date: string | null; received_at: string | null; warehouse_name: string; created_at: string }>; prices: Array<{ id: number; sku_id: number; sku: string; sku_name: string; price: number; sku_cost: number; moq: number; date: string; source: string }>; contracts: Array<{ id: number; name: string; effective_from: string | null; effective_to: string | null; status: string }>; payments: Array<{ id: number; amount: number; method: string; paid_at: string; pr_no: string }>; on_time_rate: number | null; quality_rate: number | null }>(`/api/purchase/suppliers/${row.id}`) });
  const d = q.data;
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Space wrap>
        <Tag>采购单 <b>{row.po_count}</b></Tag>
        <Tag color="blue">累计采购 <b><Money value={row.total_amount} /></b></Tag>
        <Tag color="green">已付款 <b><Money value={row.paid_amount} /></b></Tag>
        <Tag color="orange">应付 <b><Money value={row.total_amount - row.paid_amount} /></b></Tag>
        <Tag color="purple">按时到货率 <b>{d?.on_time_rate === null || d?.on_time_rate === undefined ? '-' : `${d.on_time_rate}%`}</b></Tag>
        <Tag color="cyan">合格率 <b>{d?.quality_rate === null || d?.quality_rate === undefined ? '-' : `${d.quality_rate}%`}</b></Tag>
      </Space>
      <DescriptionList column={4} items={[{ label: '联系人', value: row.contact }, { label: '电话', value: row.phone }, { label: '微信', value: row.wechat }, { label: '邮箱', value: row.email }, { label: '地址', value: row.address, span: 2 }, { label: '1688 店铺', value: row.alibaba_shop }, { label: '备注', value: row.notes, span: 3 }]} />
      <Tabs
        items={[
          { key: 'orders', label: '采购单', children: <Table size="small" rowKey="id" dataSource={d?.orders ?? []} pagination={{ pageSize: 10, size: 'small' }} columns={[{ title: '单号', dataIndex: 'po_no', render: (v: string) => <span className="mono">{v}</span> }, { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={PO_STATUS} value={v} /> }, { title: '金额', dataIndex: 'total_amount', width: 110, align: 'right', render: (v: number) => <Money value={v} /> }, { title: '已付', dataIndex: 'paid_amount', width: 110, align: 'right', render: (v: number) => <Money value={v} /> }, { title: '预计到货', dataIndex: 'expected_date', width: 110, render: (v: string | null) => <DateOnly value={v} /> }, { title: '创建', dataIndex: 'created_at', width: 150, render: (v: string) => <DateTime value={v} /> }]} /> },
          { key: 'prices', label: '供货价', children: <Table size="small" rowKey="id" dataSource={d?.prices ?? []} pagination={{ pageSize: 10, size: 'small' }} columns={[{ title: 'SKU', dataIndex: 'sku', render: (v: string) => <span className="mono">{v}</span> }, { title: '名称', dataIndex: 'sku_name', ellipsis: true }, { title: '供货价', dataIndex: 'price', width: 100, align: 'right', render: (v: number, r: { sku_cost: number }) => <span style={{ color: v > r.sku_cost ? '#dc2626' : v < r.sku_cost ? '#16a34a' : undefined }}><Money value={v} /></span> }, { title: 'SKU 成本', dataIndex: 'sku_cost', width: 100, align: 'right', render: (v: number) => <Money value={v} /> }, { title: 'MOQ', dataIndex: 'moq', width: 70, align: 'right', render: (v: number) => <Num value={v} /> }, { title: '日期', dataIndex: 'date', width: 110 }, { title: '来源', dataIndex: 'source', width: 80 }]} /> },
          { key: 'contracts', label: '合同', children: <Table size="small" rowKey="id" dataSource={d?.contracts ?? []} pagination={false} columns={[{ title: '名称', dataIndex: 'name' }, { title: '有效期', key: 'range', width: 220, render: (_: unknown, c: { effective_from: string | null; effective_to: string | null }) => `${c.effective_from ?? '-'} ~ ${c.effective_to ?? '-'}` }, { title: '状态', dataIndex: 'status', width: 80 }]} /> },
          { key: 'payments', label: '付款记录', children: <Table size="small" rowKey="id" dataSource={d?.payments ?? []} pagination={{ pageSize: 10, size: 'small' }} columns={[{ title: '请款单', dataIndex: 'pr_no', render: (v: string) => <span className="mono">{v}</span> }, { title: '金额', dataIndex: 'amount', width: 110, align: 'right', render: (v: number) => <Money value={v} /> }, { title: '方式', dataIndex: 'method', width: 100 }, { title: '付款时间', dataIndex: 'paid_at', width: 150, render: (v: string) => <DateTime value={v} /> }]} /> },
        ]}
      />
      <Button onClick={onEdit}>编辑供应商</Button>
    </Space>
  );
}
