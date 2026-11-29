import { useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Alert, Button, Card, Form, Input, InputNumber, Radio, Select, Space, Table, Tag } from 'antd';
import { InboxOutlined, ScanOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { Money } from '../../components/format.tsx';
import { useListQuery, useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { MOVEMENT_TYPES } from '@shared/dicts/inventory';

interface ReceiveResult {
  sku: { id: number; sku: string; name: string; unit_cost: number };
  lot_id: number;
  balance: number;
  cost: number;
}

/** 扫码收货：输入 / 扫描 SKU 编码、条码或 MSKU，快速入库；可关联采购单明细与质检状态 */
export default function ReceivePage() {
  const { message } = App.useApp();
  const warehouses = useOptions<{ id: number; name: string; code: string }>('/api/inventory/warehouses/options');
  const [form] = Form.useForm<{ warehouse_id: number; code: string; qty: number; quality: 'passed' | 'pending' | 'failed'; unit_cost?: number; po_item_id?: number }>();
  const [last, setLast] = useState<ReceiveResult | null>(null);
  const [saving, setSaving] = useState(false);
  const recent = useListQuery<MovementRow>('/api/inventory/movements', { defaultPageSize: 20, extraParams: { type: 'purchase_in' } });

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const res = await api.post<ReceiveResult>('/api/inventory/receive/scan', values);
      setLast(res);
      message.success(`已收货 ${res.sku.sku} ×${values.qty}，结存 ${res.balance}`);
      form.setFieldsValue({ code: '', qty: values.qty });
      recent.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '收货失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageContainer title="扫码收货" desc="扫码枪 / 手输 SKU、条码或 MSKU；回车即收货。质检不合格品直接进残次库存，待检品进入“质检中”">
      <div style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: 16 }}>
        <Card size="small" title={<span><ScanOutlined /> 收货录入</span>}>
          <Form form={form} layout="vertical" initialValues={{ quality: 'passed', qty: 1 }} onFinish={submit}>
            <Form.Item name="warehouse_id" label="收货仓" rules={[{ required: true }]}>
              <Select options={warehouses.options.map((o) => ({ value: o.value, label: `${String(o.label)}（${(o.raw as { code: string }).code}）` }))} loading={warehouses.isLoading} showSearch optionFilterProp="label" />
            </Form.Item>
            <Form.Item name="code" label="SKU / 条码 / MSKU" rules={[{ required: true, message: '请扫描或输入编码' }]}>
              <Input autoFocus size="large" placeholder="扫描后回车" onPressEnter={(e) => { e.preventDefault(); void submit(); }} />
            </Form.Item>
            <Space style={{ display: 'flex' }} align="start">
              <Form.Item name="qty" label="数量" rules={[{ required: true }]} style={{ width: 140 }}>
                <InputNumber min={0.0001} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="unit_cost" label="单位成本（留空用默认）" style={{ width: 180 }}>
                <InputNumber min={0} step={0.01} style={{ width: '100%' }} />
              </Form.Item>
            </Space>
            <Form.Item name="quality" label="质检结果">
              <Radio.Group
                optionType="button"
                buttonStyle="solid"
                options={[
                  { value: 'passed', label: '合格' },
                  { value: 'pending', label: '待检' },
                  { value: 'failed', label: '不合格' },
                ]}
              />
            </Form.Item>
            <Form.Item name="po_item_id" label="采购单明细 ID（可选）">
              <InputNumber style={{ width: '100%' }} placeholder="关联后自动更新采购单收货量" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block size="large" loading={saving} icon={<InboxOutlined />}>
              确认收货
            </Button>
          </Form>
          {last && (
            <Alert
              type="success"
              showIcon
              style={{ marginTop: 12 }}
              message={`已入库：${last.sku.sku} ${last.sku.name}`}
              description={<>批次 #{last.lot_id} · 结存 <b>{last.balance}</b> · 单位成本 <Money value={last.cost} /></>}
            />
          )}
          <div className="muted" style={{ marginTop: 12 }}>
            需要完整的采购收货流程（含审批、分批到货、质检）请使用 <Link to="/purchase/orders">采购单</Link>；需要先检后收请到 <Link to="/inventory/quality-checks">质检管理</Link>。
          </div>
        </Card>
        <Card size="small" title="最近采购入库" styles={{ body: { padding: 0 } }}>
          <Table<MovementRow>
            rowKey="id"
            size="small"
            dataSource={recent.items}
            loading={recent.isLoading}
            pagination={{ current: recent.params.page, pageSize: recent.params.pageSize, total: recent.total, size: 'small', onChange: (p, ps) => recent.setPage(p, ps) }}
            columns={[
              { title: '时间', dataIndex: 'occurred_at', width: 150, render: (v: string) => <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> },
              { title: 'SKU', dataIndex: 'sku', width: 160, render: (v: string) => <span className="mono">{v}</span> },
              { title: '名称', dataIndex: 'sku_name', ellipsis: true },
              { title: '仓库', dataIndex: 'warehouse_name', width: 140 },
              { title: '类型', dataIndex: 'type', width: 100, render: (v: string) => <StatusTag dict={MOVEMENT_TYPES} value={v} /> },
              { title: '数量', dataIndex: 'qty', width: 90, align: 'right', render: (v: number) => <Tag color="green">+{v}</Tag> },
              { title: '结存', dataIndex: 'balance_after', width: 90, align: 'right' },
              { title: '备注', dataIndex: 'remark', ellipsis: true },
            ]}
          />
        </Card>
      </div>
    </PageContainer>
  );
}

interface MovementRow {
  id: number;
  occurred_at: string;
  sku: string;
  sku_name: string;
  warehouse_name: string;
  type: string;
  qty: number;
  balance_after: number;
  remark: string | null;
}
