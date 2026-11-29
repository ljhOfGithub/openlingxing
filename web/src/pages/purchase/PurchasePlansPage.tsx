import { useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateTime, Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { LineItemsEditor, type LineItem } from '../../components/LineItemsEditor.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PLAN_STATUS, dictOptions } from '@shared/dicts/purchase';

interface PlanItem extends LineItem {
  sku?: string;
  sku_name?: string;
  supplier_id: number | null;
  suggest_qty?: number;
  reason?: string;
}

interface PlanRow {
  id: number;
  plan_no: string;
  name: string;
  status: string;
  source: string;
  items: PlanItem[];
  total_qty: number;
  total_amount: number;
  notes: string | null;
  created_at: string;
  converted_at: string | null;
  pos?: Array<{ id: number; po_no: string; status: string; total_amount: number }>;
}

export default function PurchasePlansPage() {
  const { message } = App.useApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<{ name: string; items: LineItem[]; notes?: string }>();
  const [genForm] = Form.useForm<{ name: string; warehouse_id?: number; cover_days: number; min_shortage: number }>();
  const warehouses = useOptions<{ id: number; name: string; code: string }>('/api/inventory/warehouses/options');

  const create = async () => {
    const values = await form.validateFields();
    const items = (values.items ?? []).filter((it) => it.sku_id && it.qty > 0).map((it) => ({ sku_id: it.sku_id, qty: it.qty, reason: it.reason }));
    if (!items.length) return message.warning('请添加商品');
    setSaving(true);
    try {
      await api.post('/api/purchase/plans', { ...values, items });
      message.success('采购计划已创建');
      setCreateOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const generate = async () => {
    const values = await genForm.validateFields();
    setSaving(true);
    try {
      const res = await api.post<PlanRow & { message?: string }>('/api/purchase/plans/generate', values);
      if (res.message) message.info(res.message);
      else message.success(`已生成计划 ${res.plan_no}，共 ${res.items?.length ?? 0} 个 SKU`);
      setGenOpen(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '生成失败');
    } finally {
      setSaving(false);
    }
  };

  const toOrders = async (row: PlanRow, ctx: ResourceContext<PlanRow>) => {
    const res = await api.post<{ created: Array<{ po_no: string; items: number }>; skipped_no_supplier: number[] }>(`/api/purchase/plans/${row.id}/to-orders`, {});
    message.success(`已生成 ${res.created.length} 张采购单${res.skipped_no_supplier.length ? `，${res.skipped_no_supplier.length} 个无供应商 SKU 已跳过` : ''}`);
    ctx.refetch();
  };

  const columns: ColumnType<PlanRow>[] = [
    { title: '计划号', dataIndex: 'plan_no', width: 130, render: (v: string) => <span className="mono">{v}</span> },
    { title: '计划名称', dataIndex: 'name', width: 220 },
    { title: '来源', dataIndex: 'source', width: 100, render: (v: string) => <Tag color={v === 'replenishment' ? 'blue' : 'default'}>{v === 'replenishment' ? '补货建议' : '手动'}</Tag> },
    { title: 'SKU 数', key: 'skus', width: 80, align: 'right', render: (_: unknown, r: PlanRow) => r.items.length },
    { title: '总数量', dataIndex: 'total_qty', width: 100, align: 'right', render: (v: number) => <Num value={v} /> },
    { title: '预估金额 (CNY)', dataIndex: 'total_amount', width: 140, align: 'right', render: (v: number) => <Money value={v} /> },
    { title: '状态', dataIndex: 'status', width: 110, render: (v: string) => <StatusTag dict={PLAN_STATUS} value={v} /> },
    { title: '创建时间', dataIndex: 'created_at', width: 150, render: (v: string) => <DateTime value={v} /> },
  ];

  return (
    <>
      <ResourcePage<PlanRow>
        title="采购计划"
        desc="手动创建或从补货建议生成采购计划，一键按供应商拆分为采购单"
        endpoint="/api/purchase/plans"
        perm="supply:purchase_order:read"
        writePerm="supply:purchase_order:write"
        columns={columns}
        defaultSort="-id"
        exportName="purchase-plans"
        disableExport
        hideDefaultActions
        actionsColumnWidth={200}
        searchFields={[{ name: 'keyword', label: '关键词', type: 'text' }, { name: 'status', label: '状态', type: 'select', options: dictOptions(PLAN_STATUS) }]}
        toolbar={() => (
          <Space>
            <PermissionGate perm="supply:purchase_order:write">
              <Button size="small" type="primary" onClick={() => { form.resetFields(); setCreateOpen(true); }}>手动新建</Button>
            </PermissionGate>
            <PermissionGate perm="supply:purchase_order:write">
              <Button size="small" onClick={() => { genForm.resetFields(); setGenOpen(true); }}>从补货建议生成</Button>
            </PermissionGate>
          </Space>
        )}
        rowActions={(row, ctx) => [
          ...(row.status === 'draft' ? [{ label: '转采购单', perm: 'supply:purchase_order:write', confirm: `按供应商将「${row.name}」拆分为采购单？`, onClick: () => toOrders(row, ctx) }] : []),
          ...(row.status === 'draft' ? [{ label: '删除', danger: true, perm: 'supply:purchase_order:write', onClick: () => ctx.remove(row) }] : []),
        ]}
        detail={(row) => (
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <DescriptionList column={3} items={[{ label: '计划号', value: row.plan_no }, { label: '状态', value: <StatusTag dict={PLAN_STATUS} value={row.status} /> }, { label: '来源', value: row.source }, { label: '总数量', value: <Num value={row.total_qty} /> }, { label: '预估金额', value: <Money value={row.total_amount} /> }, { label: '备注', value: row.notes }]} />
            <Table<PlanItem> size="small" rowKey="sku_id" dataSource={row.items} pagination={false} columns={[{ title: 'SKU', dataIndex: 'sku', render: (v: string) => <span className="mono">{v}</span> }, { title: '名称', dataIndex: 'sku_name', ellipsis: true }, { title: '计划数量', dataIndex: 'qty', width: 100, align: 'right' }, { title: '建议数量', dataIndex: 'suggest_qty', width: 100, align: 'right', render: (v: number | undefined) => v ?? '-' }, { title: '供应商', key: 'sup', width: 200, render: (_: unknown, it: PlanItem) => it.supplier_name ?? (it.supplier_id ? `#${it.supplier_id}` : <Tag color="red">未配供应商</Tag>) }, { title: '依据', dataIndex: 'reason', ellipsis: true }]} />
            {!!row.pos?.length && (
              <div>
                <div className="muted">已生成的采购单</div>
                {row.pos.map((p) => (<Link key={p.id} to={`/purchase/orders?keyword=${p.po_no}`}><Tag color="blue">{p.po_no}</Tag></Link>))}
              </div>
            )}
          </Space>
        )}
        detailTitle={(row) => `${row.plan_no} · ${row.name}`}
      />
      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} onOk={create} confirmLoading={saving} okText="创建" cancelText="取消" title="手动新建采购计划" width={860} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{ items: [] }}>
          <Form.Item name="name" label="计划名称" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="items" label="商品明细" rules={[{ required: true, message: '请添加商品' }]}><LineItemsEditor showReason /></Form.Item>
          <Form.Item name="notes" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
      <Modal open={genOpen} onCancel={() => setGenOpen(false)} onOk={generate} confirmLoading={saving} okText="生成" cancelText="取消" title="从补货建议生成" destroyOnClose>
        <Form form={genForm} layout="vertical" style={{ marginTop: 8 }} initialValues={{ cover_days: 45, min_shortage: 10 }}>
          <Form.Item name="name" label="计划名称"><Input placeholder="默认：补货计划 + 日期" /></Form.Item>
          <Form.Item name="warehouse_id" label="补货到仓库（留空 = 全部本地仓）"><Select allowClear options={warehouses.options} loading={warehouses.isLoading} /></Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="cover_days" label="目标备货天数" rules={[{ required: true }]} style={{ width: 180 }}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="min_shortage" label="最小缺口（低于则不纳入）" style={{ width: 200 }}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
          </Space>
          <span className="muted">建议量 = 近 30 天日均销量 ×（备货天数 + 采购周期/2）− 本地可用 − 在途 − 未到货采购</span>
        </Form>
      </Modal>
    </>
  );
}
