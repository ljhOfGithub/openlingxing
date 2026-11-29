import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Progress, Select, Space, Table, Tabs, Tag, Timeline } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateOnly, DateTime, Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { StatCard } from '../../components/StatCard.tsx';
import { LineItemsEditor, type LineItem } from '../../components/LineItemsEditor.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PO_STATUS, dictOptions } from '@shared/dicts/purchase';

interface PoItem {
  id: number;
  sku_id: number;
  sku?: string;
  sku_name?: string;
  qty: number;
  price: number;
  received_qty: number;
  qualified_qty: number;
  defective_qty: number;
  remark: string | null;
  available?: number;
}

interface PoRow {
  id: number;
  po_no: string;
  status: string;
  supplier_id: number;
  supplier_name: string;
  supplier_code: string;
  settlement_type: string;
  warehouse_id: number;
  warehouse_name: string;
  buyer_name: string | null;
  source: string;
  external_no: string | null;
  external_status: string | null;
  expected_date: string | null;
  approved_at: string | null;
  closed_at: string | null;
  total_qty: number;
  total_amount: number;
  paid_amount: number;
  received_qty_total: number;
  item_lines: number;
  skus_summary: string | null;
  created_at: string;
  remarks: string | null;
}

type PoForm = { supplier_id: number; warehouse_id: number; expected_date?: string; buyer_id?: number; remarks?: string; items: LineItem[] };

export default function PurchaseOrdersPage() {
  const { message } = App.useApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<PoForm>();
  const [receiving, setReceiving] = useState<PoRow | null>(null);
  const [receiveItems, setReceiveItems] = useState<Record<number, { qty: number; quality: 'passed' | 'pending' | 'failed' }>>({});
  const [afterReceive, setAfterReceive] = useState<() => void>(() => undefined);
  const suppliers = useOptions<{ id: number; name: string }>('/api/purchase/suppliers/options');
  const warehouses = useOptions<{ id: number; name: string; code: string }>('/api/inventory/warehouses/options');
  const users = useOptions<{ id: number; name: string; username: string }>('/api/system/users/options', { labelKey: ['name', 'username'] });

  const create = async () => {
    const values = await form.validateFields();
    const items = (values.items ?? []).filter((it) => it.sku_id && it.qty > 0);
    if (!items.length) return message.warning('请至少添加一行有效商品');
    setSaving(true);
    try {
      const po = await api.post<PoRow>('/api/purchase/orders', { ...values, items: items.map((it) => ({ sku_id: it.sku_id, qty: it.qty, price: it.price ?? it.unit_cost ?? 0, remark: it.remark })) });
      message.success(`已创建采购单 ${po.po_no}`);
      setCreateOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const act = async (row: PoRow, action: 'submit' | 'cancel' | 'close' | 'alibaba' | 'alibaba-sync', ctx: ResourceContext<PoRow>, ok?: string) => {
    try {
      const res = await api.post<{ status?: string; external_status?: string; message?: string }>(`/api/purchase/orders/${row.id}/${action}`, {});
      message.success(ok ?? res.message ?? res.external_status ?? '已提交');
      ctx.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    }
  };

  const openReceive = (row: PoRow, ctx: ResourceContext<PoRow>) => {
    setReceiving(row);
    setAfterReceive(() => ctx.refetch);
    api.get<PoRow & { items: PoItem[] }>(`/api/purchase/orders/${row.id}`).then((d) => {
      setReceiveItems(Object.fromEntries(d.items.map((it) => [it.id, { qty: Math.max(0, it.qty - it.received_qty), quality: 'passed' }])));
    });
  };

  const submitReceive = async () => {
    if (!receiving) return;
    const items = Object.entries(receiveItems)
      .map(([id, v]) => ({ item_id: Number(id), ...v }))
      .filter((it) => it.qty > 0);
    if (!items.length) return message.warning('请输入收货数量');
    try {
      await api.post(`/api/purchase/orders/${receiving.id}/receive`, { items, remark: '' });
      message.success('收货完成，库存已更新');
      setReceiving(null);
      afterReceive?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '收货失败');
    }
  };

  const columns: ColumnType<PoRow>[] = [
    { title: '采购单号', dataIndex: 'po_no', width: 140, render: (v: string, r: PoRow) => (<div><span className="mono">{v}</span><div className="muted" style={{ fontSize: 11 }}>{r.source === '1688' ? '1688 在线' : r.source === 'replenishment' ? '补货生成' : '手动'}{r.external_status ? ` · ${r.external_status}` : ''}</div></div>) },
    { title: '供应商', dataIndex: 'supplier_name', width: 200, ellipsis: true, render: (v: string, r: PoRow) => (<div><div>{v}</div><div className="muted" style={{ fontSize: 11 }}>{r.supplier_code} · {r.settlement_type === 'cash' ? '现结' : '月结'}</div></div>) },
    { title: '商品', dataIndex: 'skus_summary', width: 240, ellipsis: true, render: (v: string | null, r: PoRow) => (<div><div>{v}</div><div className="muted" style={{ fontSize: 11 }}>{r.item_lines} 个 SKU · 共 <Num value={r.total_qty} /> 件</div></div>) },
    { title: '收货进度', key: 'progress', width: 170, render: (_: unknown, r: PoRow) => { const pct = r.total_qty ? Math.min(100, Math.round((r.received_qty_total / r.total_qty) * 100)) : 0; return <Progress percent={pct} size="small" strokeColor={pct === 100 ? '#16a34a' : '#2563eb'} format={(p) => `${p}% (${r.received_qty_total}/${r.total_qty})`} />; } },
    { title: '金额 (CNY)', dataIndex: 'total_amount', width: 130, align: 'right', sorter: true, render: (v: number, r: PoRow) => (<div style={{ textAlign: 'right' }}><Money value={v} /><div className="muted" style={{ fontSize: 11 }}>已付 <Money value={r.paid_amount} /></div></div>) },
    { title: '收货仓', dataIndex: 'warehouse_name', width: 120 },
    { title: '预计到货', dataIndex: 'expected_date', width: 110, sorter: true, render: (v: string | null, r: PoRow) => { const overdue = v && ['approved', 'partially_received'].includes(r.status) && v < new Date().toISOString().slice(0, 10); return <span style={{ color: overdue ? '#dc2626' : undefined, fontWeight: overdue ? 600 : undefined }}><DateOnly value={v} />{overdue ? ' 超期' : ''}</span>; } },
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={PO_STATUS} value={v} /> },
    { title: '采购员', dataIndex: 'buyer_name', width: 90, render: (v: string | null) => v ?? '-' },
  ];

  return (
    <>
      <ResourcePage<PoRow>
        title="采购单"
        desc="运营需求 → 采购下单 → 审批 → 收货入库 → 请款付款 全链路；支持 1688 在线下单、分批收货与质检"
        endpoint="/api/purchase/orders"
        perm="supply:purchase_order:read"
        writePerm="supply:purchase_order:write"
        columns={columns}
        defaultSort="-id"
        exportName="purchase-orders"
        hideDefaultActions
        actionsColumnWidth={260}
        searchFields={[
          { name: 'keyword', label: '关键词', type: 'text', placeholder: '单号 / 供应商 / SKU' },
          { name: 'status', label: '状态', type: 'select', options: [{ value: 'in_progress', label: '执行中（审批/部分收货）' }, ...dictOptions(PO_STATUS)] },
          { name: 'supplier_id', label: '供应商', type: 'remoteSelect', remote: { endpoint: '/api/purchase/suppliers/options' } },
          { name: 'warehouse_id', label: '收货仓', type: 'remoteSelect', remote: { endpoint: '/api/inventory/warehouses/options' } },
          { name: 'source', label: '来源', type: 'select', options: [{ value: 'manual', label: '手动' }, { value: '1688', label: '1688' }, { value: 'replenishment', label: '补货生成' }, { value: 'import', label: '导入' }] },
          { name: 'overdue', label: '仅看超期', type: 'switch' },
          { name: 'date', label: '创建时间', type: 'dateRange', rangeKeys: ['from', 'to'] },
        ]}
        toolbar={({ refetch }) => (
          <Space>
            <PermissionGate perm="supply:purchase_order:write">
              <Button size="small" type="primary" onClick={() => { form.resetFields(); setCreateOpen(true); }}>
                新建采购单
              </Button>
            </PermissionGate>
            <PermissionGate perm="supply:purchase_order:write">
              <Button size="small" onClick={() => void refetch()}>刷新</Button>
            </PermissionGate>
          </Space>
        )}
        rowActions={(row, ctx) => [
          ...(row.status === 'draft' || row.status === 'rejected' ? [{ label: '提交审批', perm: 'supply:purchase_order:write', onClick: () => act(row, 'submit', ctx, '已提交审批') }] : []),
          ...(row.status === 'draft' || row.status === 'rejected' ? [{ label: '1688 下单', perm: 'supply:purchase_order:write', confirm: '通过 1688 演示连接器下单？', onClick: () => act(row, 'alibaba', ctx, '1688 下单成功') }] : []),
          ...(['approved', 'partially_received'].includes(row.status) ? [{ label: '收货', perm: 'supply:purchase_order:write', onClick: () => openReceive(row, ctx) }] : []),
          ...(row.source === '1688' && row.external_no ? [{ label: '同步包裹', perm: 'supply:purchase_order:write', onClick: () => act(row, 'alibaba-sync', ctx) }] : []),
          ...(['approved', 'partially_received', 'received'].includes(row.status) ? [{ label: '关闭', perm: 'supply:purchase_order:write', confirm: `关闭 ${row.po_no}？未到货部分不再收货`, onClick: () => act(row, 'close', ctx, '已关闭') }] : []),
          ...(['draft', 'pending_approval', 'approved', 'rejected'].includes(row.status) ? [{ label: '取消', danger: true, perm: 'supply:purchase_order:write', onClick: () => act(row, 'cancel', ctx, '已取消') }] : []),
          ...(row.status === 'draft' ? [{ label: '删除', danger: true, perm: 'supply:purchase_order:delete', onClick: () => ctx.remove(row) }] : []),
        ]}
        stats={(_s, data) => {
          const s = (data?.summary ?? {}) as { by_status?: Record<string, number>; amount_by_status?: Record<string, number>; overdue?: number; payable?: number };
          return (
            <>
              <div className="stat-grid" style={{ marginBottom: 12 }}>
                <StatCard label="待审批" value={s.by_status?.pending_approval ?? 0} accent="#f97316" />
                <StatCard label="执行中" value={(s.by_status?.approved ?? 0) + (s.by_status?.partially_received ?? 0)} />
                <StatCard label="超期未到货" value={s.overdue ?? 0} accent="#dc2626" />
                <StatCard label="本月已收货单" value={s.by_status?.received ?? 0} accent="#16a34a" />
                <StatCard label="应付款 (CNY)" value={<Money value={s.payable} compact />} accent="#8b5cf6" tip="已审批未付款的采购单金额" />
              </div>
              <Space style={{ marginBottom: 10 }} wrap>
                {Object.entries(PO_STATUS).filter(([k]) => s.by_status?.[k]).map(([k, v]) => (
                  <Tag key={k} color={v.color}>
                    {v.label} <b>{s.by_status?.[k]}</b> · <Money value={s.amount_by_status?.[k]} compact />
                  </Tag>
                ))}
              </Space>
            </>
          );
        }}
        detail={(row) => <PoDetail row={row} />}
        detailTitle={(row) => `采购单 ${row.po_no}`}
        detailWidth={1000}
      />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="保存草稿" cancelText="取消" title="新建采购单" width={900} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{ items: [] }}>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="supplier_id" label="供应商" rules={[{ required: true }]} style={{ width: 280 }}>
              <Select showSearch optionFilterProp="label" options={suppliers.options} loading={suppliers.isLoading} />
            </Form.Item>
            <Form.Item name="warehouse_id" label="收货仓" rules={[{ required: true }]} style={{ width: 220 }}>
              <Select options={warehouses.options} loading={warehouses.isLoading} />
            </Form.Item>
            <Form.Item name="expected_date" label="预计到货日期" style={{ width: 180 }}>
              <Input type="date" />
            </Form.Item>
            <Form.Item name="buyer_id" label="采购员" style={{ width: 180 }}>
              <Select allowClear showSearch optionFilterProp="label" options={users.options} loading={users.isLoading} />
            </Form.Item>
          </Space>
          <Form.Item name="items" label="商品明细（单价默认取 SKU 采购成本）" rules={[{ required: true, message: '请添加商品' }]}>
            <LineItemsEditor costField="price" costLabel="采购单价 (CNY)" />
          </Form.Item>
          <Form.Item name="remarks" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
          <span className="muted">流程：保存草稿 → 提交审批（采购主管 → 财务）→ 审批通过后可收货、请款；1688 订单可同步包裹状态。</span>
        </Form>
      </Modal>
      <Modal
        open={!!receiving}
        onCancel={() => setReceiving(null)}
        onOk={() => void submitReceive()}
        okText="确认收货"
        cancelText="取消"
        title={receiving ? `收货：${receiving.po_no} · ${receiving.supplier_name} → ${receiving.warehouse_name}` : ''}
        width={860}
        destroyOnClose
      >
        <ReceiveEditor poId={receiving?.id} items={receiveItems} onChange={setReceiveItems} />
      </Modal>
    </>
  );
}

function ReceiveEditor({ poId, items, onChange }: { poId?: number; items: Record<number, { qty: number; quality: 'passed' | 'pending' | 'failed' }>; onChange: (v: Record<number, { qty: number; quality: 'passed' | 'pending' | 'failed' }>) => void }) {
  const q = useQuery({ queryKey: ['po-receive', poId], queryFn: () => api.get<{ items: PoItem[] }>(`/api/purchase/orders/${poId}`), enabled: !!poId });
  return (
    <Table<PoItem>
      rowKey="id"
      size="small"
      dataSource={q.data?.items ?? []}
      loading={q.isLoading}
      pagination={false}
      columns={[
        { title: 'SKU', dataIndex: 'sku', width: 160, render: (v: string) => <span className="mono">{v}</span> },
        { title: '名称', dataIndex: 'sku_name', ellipsis: true },
        { title: '采购量', dataIndex: 'qty', width: 80, align: 'right' },
        { title: '已收货', dataIndex: 'received_qty', width: 80, align: 'right' },
        { title: '本次收货', key: 'now', width: 140, render: (_: unknown, it: PoItem) => <Input type="number" min={0} max={it.qty - it.received_qty} value={items[it.id]?.qty ?? 0} onChange={(e) => onChange({ ...items, [it.id]: { ...items[it.id]!, qty: Number(e.target.value) } })} style={{ width: '100%' }} /> },
        { title: '质检', key: 'qc', width: 160, render: (_: unknown, it: PoItem) => <Select size="small" value={items[it.id]?.quality ?? 'passed'} onChange={(quality) => onChange({ ...items, [it.id]: { ...items[it.id]!, quality } })} style={{ width: '100%' }} options={[{ value: 'passed', label: '合格 → 可用' }, { value: 'pending', label: '待检 → 质检中' }, { value: 'failed', label: '不合格 → 残次' }]} /> },
      ]}
    />
  );
}

function PoDetail({ row }: { row: PoRow }) {
  const q = useQuery({ queryKey: ['po-detail', row.id], queryFn: () => api.get<PoRow & { items: PoItem[]; receipts: Array<{ id: number; sku_id: number; qty: number; balance_after: number; occurred_at: string; remark: string | null; operator_name: string | null; bucket?: string }>; payments: Array<{ id: number; amount: number; method: string; paid_at: string; voucher_no: string | null }>; requests: Array<{ id: number; pr_no: string; amount: number; type: string; status: string }>; approval: { status: string; current_level: number } | null; history: Array<{ id: number; action: string; detail: string; created_at: string; user_name: string | null }> }>(`/api/purchase/orders/${row.id}`) });
  const d = q.data;
  const skuOf = new Map((d?.items ?? []).map((it) => [it.sku_id, it.sku]));
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <DescriptionList
        column={4}
        items={[
          { label: '状态', value: <StatusTag dict={PO_STATUS} value={row.status} /> },
          { label: '审批', value: d?.approval ? <Tag color={d.approval.status === 'approved' ? 'green' : d.approval.status === 'rejected' ? 'red' : 'blue'}>{d.approval.status === 'pending' ? `审批中（第 ${d.approval.current_level} 级）` : d.approval.status}</Tag> : row.status === 'draft' ? '未提交' : '无审批流' },
          { label: '供应商', value: `${row.supplier_name}（${row.settlement_type === 'cash' ? '现结' : '月结'}）` },
          { label: '收货仓', value: row.warehouse_name },
          { label: '采购员', value: row.buyer_name },
          { label: '来源', value: row.source === '1688' ? `1688 在线 · ${row.external_no ?? ''}` : row.source },
          { label: '预计到货', value: <DateOnly value={row.expected_date} /> },
          { label: '创建 / 审批', value: (<span><DateTime value={row.created_at} /> / <DateTime value={row.approved_at} /></span>) },
          { label: '总金额 / 已付', value: (<span><Money value={row.total_amount} /> / <Money value={row.paid_amount} /></span>) },
          { label: '1688 包裹', value: row.external_status ?? '-' },
          { label: '备注', value: row.remarks, span: 2 },
        ]}
      />
      <Table<PoItem>
        size="small"
        rowKey="id"
        dataSource={d?.items ?? []}
        loading={q.isLoading}
        pagination={false}
        columns={[
          { title: 'SKU', dataIndex: 'sku', width: 160, render: (v: string) => <span className="mono">{v}</span> },
          { title: '名称', dataIndex: 'sku_name', ellipsis: true },
          { title: '单价', dataIndex: 'price', width: 100, align: 'right', render: (v: number) => <Money value={v} /> },
          { title: '采购量', dataIndex: 'qty', width: 80, align: 'right' },
          { title: '已收货', dataIndex: 'received_qty', width: 80, align: 'right' },
          { title: '合格', dataIndex: 'qualified_qty', width: 70, align: 'right' },
          { title: '不合格', dataIndex: 'defective_qty', width: 70, align: 'right', render: (v: number) => (v ? <Tag color="red">{v}</Tag> : v || '-') },
          { title: '行金额', key: 'amt', width: 110, align: 'right', render: (_: unknown, it: PoItem) => <Money value={it.qty * it.price} /> },
        ]}
      />
      <Tabs
        items={[
          { key: 'receipts', label: `收货记录 (${d?.receipts.length ?? 0})`, children: <Table size="small" rowKey="id" dataSource={d?.receipts ?? []} pagination={false} columns={[{ title: '时间', dataIndex: 'occurred_at', width: 150, render: (v: string) => <DateTime value={v} /> }, { title: 'SKU', width: 160, render: (_: unknown, r: { sku_id: number }) => <span className="mono">{skuOf.get(r.sku_id) ?? r.sku_id}</span> }, { title: '数量', dataIndex: 'qty', width: 90, align: 'right', render: (v: number) => <Tag color="green">+{v}</Tag> }, { title: '结存', dataIndex: 'balance_after', width: 90, align: 'right' }, { title: '操作人', dataIndex: 'operator_name', width: 100 }, { title: '备注', dataIndex: 'remark', ellipsis: true }]} /> },
          { key: 'payments', label: `请款 / 付款 (${d?.requests.length ?? 0})`, children: <Space direction="vertical" style={{ width: '100%' }}><Table size="small" rowKey="id" dataSource={d?.requests ?? []} pagination={false} columns={[{ title: '请款单', dataIndex: 'pr_no', render: (v: string) => <span className="mono">{v}</span> }, { title: '类型', dataIndex: 'type', width: 90, render: (v: string) => ({ deposit: '预付款', balance: '尾款', full: '全款' } as Record<string, string>)[v] ?? v }, { title: '金额', dataIndex: 'amount', width: 110, align: 'right', render: (v: number) => <Money value={v} /> }, { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={PO_STATUS} value={v === 'paid' ? 'received' : v === 'approved' ? 'approved' : v === 'pending_approval' ? 'pending_approval' : v === 'rejected' ? 'rejected' : v === 'cancelled' ? 'cancelled' : 'draft'} />} ]} /><Table size="small" rowKey="id" dataSource={d?.payments ?? []} pagination={false} columns={[{ title: '付款单', key: 'pay', render: (_: unknown, p: { voucher_no: string | null }) => <span className="mono">{p.voucher_no ?? '-'}</span> }, { title: '金额', dataIndex: 'amount', width: 110, align: 'right', render: (v: number) => <Money value={v} /> }, { title: '方式', dataIndex: 'method', width: 100, render: (v: string) => ({ bank: '银行转账', alipay: '支付宝', wechat: '微信', '1688': '1688', other: '其他' } as Record<string, string>)[v] ?? v }, { title: '付款时间', dataIndex: 'paid_at', width: 150, render: (v: string) => <DateTime value={v} /> }]} /></Space> },
          { key: 'history', label: '单据动态', children: <Timeline style={{ marginTop: 8 }} items={(d?.history ?? []).map((e) => ({ children: (<span>{e.detail} <span className="muted" style={{ fontSize: 11 }}>{e.user_name ?? ''} · {e.created_at.slice(0, 16).replace('T', ' ')}</span></span>) }))} /> },
        ]}
      />
    </Space>
  );
}
