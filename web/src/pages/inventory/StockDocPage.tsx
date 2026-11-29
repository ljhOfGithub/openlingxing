import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { PlusOutlined, TruckOutlined } from '@ant-design/icons';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { DOC_STATUS, dictOptions } from '@shared/dicts/inventory';

export type DocKind = 'stock-in' | 'stock-out' | 'adjustment' | 'transfer';

interface DocItem {
  sku_id: number;
  qty: number;
  unit_cost?: number;
  sku?: string;
  sku_name?: string;
  available?: number;
  reason?: string;
}

interface DocRow {
  id: number;
  doc_no: string;
  status: string;
  warehouse_id?: number;
  warehouse_name?: string;
  from_warehouse_id?: number;
  to_warehouse_id?: number;
  to_warehouse_name?: string;
  category: string;
  reason: string | null;
  items: DocItem[];
  total_qty: number;
  total_cost: number;
  creator_name: string | null;
  created_at: string;
  notes: string | null;
  approval?: { status: string } | null;
}

export const DOC_META: Record<DocKind, { path: string; title: string; prefix: string; categories: Array<{ value: string; label: string }>; reasons: string[]; signed: boolean }> = {
  'stock-in': { path: '/api/inventory/stock-in-orders', title: '其他入库单', prefix: 'RK', categories: [{ value: 'purchase_return', label: '供应商退回' }, { value: 'return', label: '买家退货' }, { value: 'other', label: '其他' }], reasons: ['供应商补发', '买家退货入库', '样品退回'], signed: false },
  'stock-out': { path: '/api/inventory/stock-out-orders', title: '其他出库单', prefix: 'CK', categories: [{ value: 'sample', label: '样品' }, { value: 'use', label: '领用' }, { value: 'loss', label: '损耗' }, { value: 'other', label: '其他' }], reasons: ['拍摄样品', '运营领用', '包装破损'], signed: true },
  adjustment: { path: '/api/inventory/adjustment-orders', title: '库存调整单', prefix: 'TZ', categories: [{ value: 'damage', label: '损坏' }, { value: 'loss', label: '丢失' }, { value: 'system', label: '系统校正' }, { value: 'other', label: '其他' }], reasons: ['运输破损', '盘点差异校正', '系统数量校正'], signed: true },
  transfer: { path: '/api/inventory/transfer-orders', title: '调拨单', prefix: 'DB', categories: [{ value: 'transfer', label: '仓间调拨' }, { value: 'overseas', label: '海外仓备货' }, { value: 'other', label: '其他' }], reasons: ['仓间调拨', '海外仓备货'], signed: false },
};

/** 可编辑的商品明细（新建 / 编辑单据） */
function ItemsEditor({ value, onChange, showCost, showReason }: { value?: DocItem[]; onChange?: (v: DocItem[]) => void; showCost: boolean; showReason: boolean }) {
  const items = value ?? [];
  const skus = useOptions<{ id: number; sku: string; name: string; unit_cost: number }>('/api/catalog/skus/options', { valueKey: 'id', labelKey: ['sku', 'name'], params: { limit: 500 } });
  const update = (i: number, patch: Partial<DocItem>) => onChange?.(items.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  const columns: ColumnType<DocItem>[] = [
    { title: 'SKU', dataIndex: 'sku_id', width: 260, render: (v: number | undefined, row: DocItem, i: number) => <Select showSearch optionFilterProp="label" loading={skus.isLoading} value={v} style={{ width: '100%' }} options={skus.options} onChange={(id) => { const raw = skus.data.find((s) => s.id === id) as { id: number; unit_cost: number } | undefined; update(i, { sku_id: id, unit_cost: raw?.unit_cost, sku: undefined }); }} placeholder="选择 SKU" /> },
    { title: '数量', dataIndex: 'qty', width: 140, render: (v: number | undefined, _row: DocItem, i: number) => <InputNumber min={showReason ? undefined : 0.0001} value={v} onChange={(q) => update(i, { qty: Number(q) })} style={{ width: '100%' }} placeholder={showReason ? '正=盘盈 负=盘亏' : '数量'} /> },
    ...(showCost ? [{ title: '单位成本 (CNY)', dataIndex: 'unit_cost', width: 140, render: (v: number | undefined, _row: DocItem, i: number) => <InputNumber min={0} step={0.01} value={v} onChange={(c) => update(i, { unit_cost: Number(c) })} style={{ width: '100%' }} /> } as ColumnType<DocItem>] : []),
    ...(showReason ? [{ title: '原因', dataIndex: 'reason', render: (v: string | undefined, _row: DocItem, i: number) => <Input value={v} onChange={(e) => update(i, { reason: e.target.value })} placeholder="原因" /> } as ColumnType<DocItem>] : []),
    { title: '', width: 60, render: (_: unknown, __: DocItem, i: number) => <Button type="link" danger size="small" onClick={() => onChange?.(items.filter((_, idx) => idx !== i))}>删除</Button> },
  ];
  return (
    <div>
      <Table<DocItem> rowKey={(_, i) => String(i)} size="small" dataSource={items} columns={columns} pagination={false} locale={{ emptyText: '暂无商品' }} />
      <Button type="dashed" block icon={<PlusOutlined />} style={{ marginTop: 8 }} onClick={() => onChange?.([...items, { sku_id: 0 as number, qty: 0 }])}>
        添加商品
      </Button>
    </div>
  );
}

export function StockDocPage({ kind }: { kind: DocKind }) {
  const meta = DOC_META[kind];
  const { message } = App.useApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<{ warehouse_id?: number; from_warehouse_id?: number; to_warehouse_id?: number; category: string; reason?: string; notes?: string; items: DocItem[] }>();
  const warehouses = useOptions<{ id: number; name: string; code: string }>('/api/inventory/warehouses/options');
  const whOptions = warehouses.options.map((o) => ({ value: o.value, label: `${String(o.label)}（${(o.raw as { code: string }).code}）` }));

  const create = async () => {
    const values = await form.validateFields();
    const items = (values.items ?? []).filter((it) => it.sku_id && it.qty);
    if (!items.length) return message.warning('请至少添加一行有效商品');
    setSaving(true);
    try {
      const body: Record<string, unknown> = { category: values.category, reason: values.reason, notes: values.notes, items };
      if (kind === 'transfer') {
        body.from_warehouse_id = values.from_warehouse_id;
        body.to_warehouse_id = values.to_warehouse_id;
      } else body.warehouse_id = values.warehouse_id;
      const doc = await api.post<DocRow>(meta.path, body);
      message.success(`已创建 ${doc.doc_no}`);
      setCreateOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const act = async (row: DocRow, action: 'submit' | 'cancel' | 'ship' | 'receive', ctx: ResourceContext<DocRow>) => {
    await api.post(`${meta.path}/${row.id}/${action}`);
    message.success({ submit: '已提交', cancel: '已取消', ship: '已发货，库存已从调出仓扣减', receive: '已签收，库存已入调入仓' }[action]);
    ctx.refetch();
  };

  const columns: ColumnType<DocRow>[] = [
    { title: '单号', dataIndex: 'doc_no', width: 150, render: (v: string) => <span className="mono">{v}</span> },
    kind === 'transfer'
      ? { title: '调拨', key: 'route', width: 260, render: (_: unknown, r: DocRow) => (<span>{r.warehouse_name} <span className="muted">→</span> {r.to_warehouse_name}</span>) }
      : { title: '仓库', dataIndex: 'warehouse_name', width: 180 },
    { title: '类别 / 原因', key: 'cat', width: 180, render: (_: unknown, r: DocRow) => (<span>{meta.categories.find((c) => c.value === r.category)?.label ?? r.category}<div className="muted" style={{ fontSize: 11 }}>{r.reason}</div></span>) },
    { title: '商品', dataIndex: 'items', render: (_: unknown, r: DocRow) => (<div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{r.items.slice(0, 3).map((it) => <Tag key={it.sku_id} className="mono">{it.sku} ×{it.qty}</Tag>)}{r.items.length > 3 ? <Tag>+{r.items.length - 3}</Tag> : null}</div>) },
    { title: '数量', dataIndex: 'total_qty', width: 90, align: 'right', render: (v: number) => <Num value={v} /> },
    ...(kind === 'transfer' ? [] : [{ title: '金额 (CNY)', dataIndex: 'total_cost', width: 110, align: 'right' as const, render: (v: number) => <Money value={v} /> }]),
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={DOC_STATUS} value={v} /> },
    { title: '创建人', dataIndex: 'creator_name', width: 90, render: (v: string | null) => v ?? '-' },
    { title: '创建时间', dataIndex: 'created_at', width: 150, render: (v: string) => <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> },
  ];

  return (
    <>
      <ResourcePage<DocRow>
        title={meta.title}
        desc={
          {
            'stock-in': '采购以外的入库：供应商退回、买家退货、样品退回等；提交后进入审批（若已配置）并过账',
            'stock-out': '领用、样品、损耗等非销售出库；提交后过账并扣减可用库存',
            adjustment: '盘盈盘亏、损坏、系统校正；需审批通过后过账（负数为调减）',
            transfer: '仓间 / 海外仓调拨：审批 → 发货（调出仓扣减）→ 签收（调入仓增加）',
          }[kind]
        }
        endpoint={meta.path}
        perm="supply:stock_doc:read"
        writePerm="supply:stock_doc:write"
        columns={columns}
        defaultSort="-id"
        exportName={meta.title}
        hideDefaultActions
        actionsColumnWidth={220}
        searchFields={[
          { name: 'keyword', label: '关键词', type: 'text', placeholder: '单号 / 原因 / 备注' },
          { name: 'status', label: '状态', type: 'select', options: dictOptions(DOC_STATUS) },
          { name: 'warehouse_id', label: '仓库', type: 'remoteSelect', remote: { endpoint: '/api/inventory/warehouses/options' } },
          { name: 'category', label: '类别', type: 'select', options: meta.categories },
          { name: 'date', label: '创建时间', type: 'dateRange', rangeKeys: ['from', 'to'] },
        ]}
        toolbar={() => (
          <PermissionGate perm="supply:stock_doc:write">
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新建{meta.title}
            </Button>
          </PermissionGate>
        )}
        rowActions={(row, ctx) => [
          { label: '详情', onClick: () => ctx.openDetail(row) },
          ...(row.status === 'draft' || row.status === 'rejected' ? [{ label: '提交', perm: 'supply:stock_doc:write', onClick: () => act(row, 'submit', ctx) }] : []),
          ...(row.status === 'approved' && kind === 'transfer' ? [{ label: '发货', perm: 'supply:stock_doc:write', onClick: () => act(row, 'ship', ctx) }] : []),
          ...(row.status === 'in_transit' && kind === 'transfer' ? [{ label: '签收', perm: 'supply:stock_doc:write', onClick: () => act(row, 'receive', ctx) }] : []),
          ...(['draft', 'pending_approval', 'approved', 'rejected'].includes(row.status) ? [{ label: '取消', danger: true, perm: 'supply:stock_doc:write', confirm: `取消 ${row.doc_no}？`, onClick: () => act(row, 'cancel', ctx) }] : []),
          ...(row.status === 'draft' || row.status === 'rejected' ? [{ label: '删除', danger: true, perm: 'supply:stock_doc:write', onClick: () => ctx.remove(row) }] : []),
        ]}
        detail={(row) => (
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <DescriptionList
              column={3}
              items={[
                { label: '单号', value: row.doc_no },
                { label: '状态', value: <StatusTag dict={DOC_STATUS} value={row.status} /> },
                { label: '审批', value: row.approval ? <Tag color={row.approval.status === 'approved' ? 'green' : row.approval.status === 'rejected' ? 'red' : 'blue'}>{row.approval.status}</Tag> : '无需审批 / 未提交' },
                { label: '类别', value: meta.categories.find((c) => c.value === row.category)?.label ?? row.category },
                { label: '原因', value: row.reason },
                { label: '创建人', value: row.creator_name },
                ...(kind === 'transfer' ? [{ label: '调出仓', value: row.warehouse_name }, { label: '调入仓', value: row.to_warehouse_name }] : [{ label: '仓库', value: row.warehouse_name }]),
                { label: '备注', value: row.notes },
              ]}
            />
            <Table<DocItem>
              rowKey="sku_id"
              size="small"
              dataSource={row.items}
              pagination={false}
              columns={[
                { title: 'SKU', dataIndex: 'sku', width: 160, render: (v: string) => <span className="mono">{v}</span> },
                { title: '名称', dataIndex: 'sku_name' },
                ...(kind !== 'transfer' ? [{ title: '当前可用', dataIndex: 'available', width: 90, align: 'right' as const, render: (v: number | undefined) => (v === undefined ? '-' : <Num value={v} />) }] : []),
                { title: '数量', dataIndex: 'qty', width: 100, align: 'right', render: (v: number) => <b>{v}</b> },
                ...(kind === 'stock-in' || kind === 'transfer' ? [{ title: '单位成本', dataIndex: 'unit_cost', width: 100, align: 'right' as const, render: (v: number | undefined) => (v ? <Money value={v} /> : '-') }] : []),
                ...(kind === 'adjustment' ? [{ title: '原因', dataIndex: 'reason' }] : []),
              ]}
            />
          </Space>
        )}
        detailTitle={(row) => `${meta.title} ${row.doc_no}`}
        stats={(_s, data) => {
          const summary = (data?.summary ?? {}) as Record<string, number>;
          return (
            <Space style={{ marginBottom: 10 }} wrap>
              {Object.entries(DOC_STATUS).filter(([k]) => summary[k]).map(([k, v]) => (
                <Tag key={k} color={v.color}>
                  {v.label} <b>{summary[k]}</b>
                </Tag>
              ))}
            </Space>
          );
        }}
      />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="保存草稿" cancelText="取消" title={`新建${meta.title}`} width={860} destroyOnClose>
        <Form form={form} layout="vertical" initialValues={{ category: meta.categories[0]?.value, items: [] }} style={{ marginTop: 8 }}>
          <Space style={{ display: 'flex' }} align="start" wrap>
            {kind === 'transfer' ? (
              <>
                <Form.Item name="from_warehouse_id" label="调出仓" rules={[{ required: true }]} style={{ width: 240 }}>
                  <Select options={whOptions} loading={warehouses.isLoading} />
                </Form.Item>
                <Form.Item name="to_warehouse_id" label="调入仓" rules={[{ required: true }]} style={{ width: 240 }}>
                  <Select options={whOptions} loading={warehouses.isLoading} suffixIcon={<TruckOutlined />} />
                </Form.Item>
              </>
            ) : (
              <Form.Item name="warehouse_id" label="仓库" rules={[{ required: true }]} style={{ width: 280 }}>
                <Select options={whOptions} loading={warehouses.isLoading} />
              </Form.Item>
            )}
            <Form.Item name="category" label="类别" rules={[{ required: true }]} style={{ width: 180 }}>
              <Select options={meta.categories} />
            </Form.Item>
            <Form.Item name="reason" label="原因" style={{ width: 240 }}>
              <Select allowClear showSearch mode="tags" options={meta.reasons.map((r) => ({ value: r, label: r }))} placeholder="选择或输入" />
            </Form.Item>
          </Space>
          <Form.Item name="items" label="商品明细" rules={[{ required: true, message: '请添加商品' }]}>
            <ItemsEditor showCost={kind === 'stock-in' || kind === 'transfer'} showReason={kind === 'adjustment'} />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
        <div className="muted" style={{ marginTop: 4 }}>
          流程：{kind === 'transfer' ? '保存草稿 → 提交审批 → 审批通过 → 发货（调出仓扣减、调入仓在途）→ 签收（调入仓增加）' : '保存草稿 → 提交 → 有审批流则进入审批，通过后自动过账；否则直接过账'}
        </div>
      </Modal>
    </>
  );
}

export default function StockInPage() {
  return <StockDocPage kind="stock-in" />;
}
