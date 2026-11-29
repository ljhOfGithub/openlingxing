import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Timeline,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import {
  ResourcePage,
  type ResourceContext,
} from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateTime, Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { StatCard } from '../../components/StatCard.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { FL_STATUS, TRACK_STATUS, dictOptions } from '@shared/dicts/logistics';

interface FlRow {
  id: number;
  order_no: string;
  shipment_id: number | null;
  shipment_type: string;
  carrier_id: number | null;
  carrier_name: string | null;
  channel_id: number | null;
  channel_name: string | null;
  channel_kind: string | null;
  origin: string | null;
  destination: string | null;
  boxes: number;
  actual_weight_kg: number;
  volumetric_weight_kg: number;
  chargeable_weight_kg: number;
  declared_value: number;
  estimated_cost: number;
  actual_cost: number;
  currency: string;
  vat_no: string | null;
  status: string;
  tracking_no: string | null;
  booked_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  allocated: boolean;
  remarks: string | null;
  created_at: string;
}

const FLOW: Record<string, string[]> = {
  quoted: ['booked', 'cancelled'],
  booked: ['picked_up', 'cancelled'],
  picked_up: ['in_transit'],
  in_transit: ['delivered'],
  delivered: ['closed'],
  closed: [],
  cancelled: [],
};
const NEXT_LABEL: Record<string, string> = {
  booked: '确认订舱',
  picked_up: '确认提货',
  in_transit: '标记运输中',
  delivered: '确认签收',
  closed: '结算关闭',
  cancelled: '取消',
};
type Box = {
  length_cm: number;
  width_cm: number;
  height_cm: number;
  weight_kg: number;
};
type FlForm = {
  shipment_id?: number | null;
  shipment_type: 'fba' | 'overseas';
  carrier_id?: number | null;
  channel_id?: number | null;
  origin?: string;
  destination?: string;
  boxes: number;
  box_details: Box[];
  declared_value: number;
  customs_value_cny: number;
  vat_no?: string;
  incoterm: string;
  estimated_cost?: number;
  remarks?: string;
};

export default function FirstLegPage() {
  const { message, modal } = App.useApp();
  const [deliverForm] = Form.useForm<{ actual_cost: number }>();
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<FlForm>();
  const [allocating, setAllocating] = useState<FlRow | null>(null);
  const [allocForm] = Form.useForm<{
    basis: 'chargeable_weight' | 'actual_weight' | 'volume' | 'value';
    update_sku_cost: boolean;
  }>();
  const carriers = useOptions<{ id: number; name: string }>(
    '/api/logistics/carriers/options',
  );
  const channels = useOptions<{
    id: number;
    name: string;
    label: string;
    carrier_id: number;
  }>('/api/logistics/channels/options', {
    params: { mode: 'first_leg' },
    labelKey: 'label',
  });
  const shipments = useOptions<{
    id: number;
    shipment_no: string;
    store_name: string;
    status: string;
  }>('/api/shipping/shipments', {
    valueKey: 'id',
    labelKey: ['shipment_no', 'store_name'],
    params: { pageSize: 200 },
  });

  const create = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const row = await api.post<FlRow>('/api/logistics/first-leg-orders', {
        ...values,
        carrier_id: values.carrier_id ?? null,
        channel_id: values.channel_id ?? null,
        shipment_id: values.shipment_id ?? null,
      });
      message.success(
        `已创建头程单 ${row.order_no}，预估费用 ¥${row.estimated_cost}`,
      );
      setCreateOpen(false);
      form.resetFields();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  /** 根据发货单的 SKU 重量体积自动报价并把报价写入表单 */
  const quote = async () => {
    const shipmentId = form.getFieldValue('shipment_id');
    if (!shipmentId) return;
    const res = await api.post<{
      weight_g: number;
      volumetric_hint_kg: number;
      declared_value: number;
      results: Array<{ channel: { id: number }; total: number }>;
    }>('/api/logistics/first-leg-orders/quote', {
      shipment_id: shipmentId,
      shipment_type: form.getFieldValue('shipment_type') ?? 'fba',
    });
    form.setFieldsValue({
      box_details: [
        {
          length_cm: 60,
          width_cm: 40,
          height_cm: 40,
          weight_kg: Math.round((res.weight_g / 1000) * 100) / 100,
        },
      ],
      declared_value: Math.round(res.declared_value * 100) / 100,
      boxes: 1,
    });
    if (res.results[0]) {
      form.setFieldsValue({
        channel_id: res.results[0].channel.id,
        estimated_cost: res.results[0].total,
        carrier_id: channels.data.find(
          (c) => c.id === res.results[0]!.channel.id,
        )?.carrier_id,
      });
      message.success(
        `已按最便宜渠道 ${channels.options.find((o) => o.value === res.results[0]!.channel.id)?.label} 报价 ¥${res.results[0].total}`,
      );
    }
  };

  const transition = async (
    row: FlRow,
    status: string,
    ctx: ResourceContext<FlRow>,
    extra?: Record<string, unknown>,
  ) => {
    try {
      await api.post(`/api/logistics/first-leg-orders/${row.id}/status`, {
        status,
        ...extra,
      });
      message.success(NEXT_LABEL[status] ?? '已更新');
      ctx.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    }
  };

  const columns: ColumnType<FlRow>[] = [
    {
      title: '头程单号',
      dataIndex: 'order_no',
      width: 130,
      render: (v: string, r: FlRow) => (
        <div>
          <span className="mono">{v}</span>
          <div className="muted" style={{ fontSize: 11 }}>
            {r.shipment_type === 'fba' ? 'FBA' : '海外仓'}
            {r.allocated ? ' · 已分摊' : ''}
          </div>
        </div>
      ),
    },
    {
      title: '物流商 / 渠道',
      key: 'ch',
      width: 240,
      render: (_: unknown, r: FlRow) => (
        <div>
          <div>{r.carrier_name ?? '-'}</div>
          <div className="muted" style={{ fontSize: 11 }}>
            {r.channel_name ?? '-'}
          </div>
        </div>
      ),
    },
    {
      title: '路线',
      key: 'route',
      width: 220,
      ellipsis: true,
      render: (_: unknown, r: FlRow) =>
        `${r.origin ?? ''} → ${r.destination ?? ''}`,
    },
    { title: '箱数', dataIndex: 'boxes', width: 60, align: 'right' },
    {
      title: '重量 (kg)',
      key: 'w',
      width: 190,
      render: (_: unknown, r: FlRow) => (
        <div style={{ fontSize: 11 }}>
          <div>
            实重 {r.actual_weight_kg} · 体积重 {r.volumetric_weight_kg}
          </div>
          <div>
            计费重 <b>{r.chargeable_weight_kg}</b>
          </div>
        </div>
      ),
    },
    {
      title: '费用 (CNY)',
      key: 'cost',
      width: 170,
      render: (_: unknown, r: FlRow) => (
        <div style={{ fontSize: 12 }}>
          <div>
            预估 <Money value={r.estimated_cost} />
          </div>
          <div>
            {r.actual_cost ? (
              <>
                实际 <Money value={r.actual_cost} />
              </>
            ) : (
              <span className="muted">实际 -</span>
            )}
          </div>
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (v: string) => <StatusTag dict={FL_STATUS} value={v} />,
    },
    {
      title: '跟踪号',
      dataIndex: 'tracking_no',
      width: 160,
      render: (v: string | null) =>
        v ? <span className="mono">{v}</span> : '-',
    },
    {
      title: '签收时间',
      dataIndex: 'delivered_at',
      width: 150,
      render: (v: string | null) => <DateTime value={v} />,
    },
  ];

  async function submitAllocate() {
    if (!allocating) return;
    const v = await allocForm.validateFields();
    const res = await api.post<{
      lines: Array<{ sku: string; amount: number }>;
    }>(`/api/logistics/first-leg-orders/${allocating.id}/allocate`, v);
    message.success(`已分摊到 ${res.lines.length} 个 SKU`);
    setAllocating(null);
  }

  function deliver(row: FlRow, ctx: ResourceContext<FlRow>) {
    modal.confirm({
      title: `确认签收：${row.order_no}`,
      icon: null,
      content: (
        <Form
          form={deliverForm}
          layout="vertical"
          style={{ marginTop: 12 }}
          initialValues={{ actual_cost: row.actual_cost || row.estimated_cost }}
        >
          <Form.Item
            name="actual_cost"
            label="实际费用 (CNY)"
            rules={[{ required: true }]}
          >
            <InputNumber min={0} step={0.01} style={{ width: '100%' }} />
          </Form.Item>
          <span className="muted">
            签收后可对实际费用做 SKU 分摊；预估 ¥{row.estimated_cost}。
          </span>
        </Form>
      ),
      okText: '签收',
      cancelText: '取消',
      onOk: async () => {
        const v = await deliverForm.validateFields();
        await api.post(`/api/logistics/first-leg-orders/${row.id}/status`, {
          status: 'delivered',
          actual_cost: v.actual_cost,
        });
        message.success('已签收');
        ctx.refetch();
      },
    });
  }

  return (
    <>
      <ResourcePage<FlRow>
        title="头程物流单"
        desc="国内仓 → 亚马逊 FC / 海外仓 的头程运输：报价 → 订舱 → 提货 → 运输 → 签收 → 结算；实际费用可按计费重/实重/体积/货值分摊到 SKU"
        endpoint="/api/logistics/first-leg-orders"
        perm="logistics:first_leg:read"
        writePerm="logistics:first_leg:write"
        columns={columns}
        defaultSort="-id"
        exportName="first-leg-orders"
        hideDefaultActions
        actionsColumnWidth={260}
        searchFields={[
          {
            name: 'keyword',
            label: '关键词',
            type: 'text',
            placeholder: '单号 / 跟踪号 / 目的地',
          },
          {
            name: 'status',
            label: '状态',
            type: 'select',
            options: dictOptions(FL_STATUS),
          },
          {
            name: 'carrier_id',
            label: '物流商',
            type: 'remoteSelect',
            remote: { endpoint: '/api/logistics/carriers/options' },
          },
          {
            name: 'shipment_type',
            label: '类型',
            type: 'select',
            options: [
              { value: 'fba', label: 'FBA' },
              { value: 'overseas', label: '海外仓' },
            ],
          },
          {
            name: 'date',
            label: '创建时间',
            type: 'dateRange',
            rangeKeys: ['from', 'to'],
          },
        ]}
        toolbar={() => (
          <PermissionGate perm="logistics:first_leg:write">
            <Button
              size="small"
              type="primary"
              onClick={() => {
                form.resetFields();
                setCreateOpen(true);
              }}
            >
              新建头程单
            </Button>
          </PermissionGate>
        )}
        rowActions={(row, ctx) => [
          ...(FLOW[row.status]?.map((next) => ({
            label: NEXT_LABEL[next],
            danger: next === 'cancelled',
            onClick: () =>
              next === 'delivered'
                ? deliver(row, ctx)
                : transition(
                    row,
                    next,
                    ctx,
                    next === 'booked'
                      ? { tracking_no: `TC${String(row.id).padStart(6, '0')}` }
                      : {},
                  ),
          })) ?? []),
          ...(row.actual_cost > 0 && !row.allocated && row.shipment_id
            ? [
                {
                  label: '费用分摊',
                  onClick: () => {
                    setAllocating(row);
                    allocForm.setFieldsValue({
                      basis: 'chargeable_weight',
                      update_sku_cost: true,
                    });
                  },
                },
              ]
            : []),
          ...(row.status === 'quoted' || row.status === 'cancelled'
            ? [{ label: '删除', danger: true, onClick: () => ctx.remove(row) }]
            : []),
        ]}
        stats={(_s, data) => {
          const s = (data?.summary ?? {}) as {
            by_status?: Record<string, number>;
            estimated?: number;
            actual?: number;
          };
          return (
            <>
              <div className="stat-grid" style={{ marginBottom: 12 }}>
                <StatCard
                  label="运输中"
                  value={s.by_status?.in_transit ?? 0}
                  accent="#f97316"
                />
                <StatCard
                  label="已签收"
                  value={s.by_status?.delivered ?? 0}
                  accent="#16a34a"
                />
                <StatCard
                  label="预估费用 (CNY)"
                  value={<Money value={s.estimated} compact />}
                />
                <StatCard
                  label="实际费用 (CNY)"
                  value={<Money value={s.actual} compact />}
                  accent="#8b5cf6"
                />
              </div>
              <Space style={{ marginBottom: 10 }} wrap>
                {Object.entries(FL_STATUS)
                  .filter(([k]) => s.by_status?.[k])
                  .map(([k, v]) => (
                    <Tag key={k} color={v.color}>
                      {v.label} <b>{s.by_status?.[k]}</b>
                    </Tag>
                  ))}
              </Space>
            </>
          );
        }}
        detail={(row) => <FlDetail row={row} />}
        detailTitle={(row) => `头程单 ${row.order_no}`}
        detailWidth={960}
      />
      <Modal
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={create}
        confirmLoading={saving}
        okText="保存（已报价）"
        cancelText="取消"
        title="新建头程单"
        width={860}
        destroyOnClose
      >
        <Form
          form={form}
          layout="vertical"
          style={{ marginTop: 8 }}
          initialValues={{
            shipment_type: 'fba',
            boxes: 1,
            box_details: [
              { length_cm: 60, width_cm: 40, height_cm: 40, weight_kg: 20 },
            ],
            declared_value: 0,
            customs_value_cny: 0,
            incoterm: 'DDP',
          }}
        >
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item
              name="shipment_type"
              label="关联类型"
              style={{ width: 140 }}
            >
              <Select
                options={[
                  { value: 'fba', label: 'FBA 发货单' },
                  { value: 'overseas', label: '海外仓备货单' },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="shipment_id"
              label="关联发货单（可选）"
              style={{ width: 320 }}
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                options={shipments.options}
                loading={shipments.isLoading}
              />
            </Form.Item>
            <Button onClick={() => void quote()}>按发货单报价</Button>
          </Space>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="carrier_id" label="物流商" style={{ width: 220 }}>
              <Select
                allowClear
                options={carriers.options}
                loading={carriers.isLoading}
              />
            </Form.Item>
            <Form.Item
              name="channel_id"
              label="头程渠道"
              style={{ width: 320 }}
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                options={channels.options}
                loading={channels.isLoading}
              />
            </Form.Item>
            <Form.Item
              name="estimated_cost"
              label="预估费用 (CNY)"
              style={{ width: 160 }}
            >
              <InputNumber min={0} step={0.01} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item
              name="origin"
              label="起运地"
              style={{ width: 200 }}
              initialValue="Shenzhen, CN"
            >
              <Input />
            </Form.Item>
            <Form.Item name="destination" label="目的地" style={{ width: 240 }}>
              <Input placeholder="LAX9, US" />
            </Form.Item>
            <Form.Item
              name="boxes"
              label="箱数"
              style={{ width: 100 }}
              rules={[{ required: true }]}
            >
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="incoterm" label="贸易条款" style={{ width: 120 }}>
              <Select
                options={['DDP', 'DAP', 'FOB', 'EXW'].map((v) => ({
                  value: v,
                  label: v,
                }))}
              />
            </Form.Item>
          </Space>
          <Form.List name="box_details">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f) => (
                  <Space
                    key={f.key}
                    align="baseline"
                    style={{ display: 'flex', marginBottom: 6 }}
                    wrap
                  >
                    <span>箱 {f.name + 1}</span>
                    <Form.Item
                      name={[f.name, 'length_cm']}
                      rules={[{ required: true }]}
                    >
                      <InputNumber
                        min={1}
                        placeholder="长(cm)"
                        style={{ width: 100 }}
                      />
                    </Form.Item>
                    <Form.Item
                      name={[f.name, 'width_cm']}
                      rules={[{ required: true }]}
                    >
                      <InputNumber
                        min={1}
                        placeholder="宽(cm)"
                        style={{ width: 100 }}
                      />
                    </Form.Item>
                    <Form.Item
                      name={[f.name, 'height_cm']}
                      rules={[{ required: true }]}
                    >
                      <InputNumber
                        min={1}
                        placeholder="高(cm)"
                        style={{ width: 100 }}
                      />
                    </Form.Item>
                    <Form.Item
                      name={[f.name, 'weight_kg']}
                      rules={[{ required: true }]}
                    >
                      <InputNumber
                        min={0.1}
                        step={0.1}
                        placeholder="实重(kg)"
                        style={{ width: 110 }}
                      />
                    </Form.Item>
                    <Button type="link" danger onClick={() => remove(f.name)}>
                      删除
                    </Button>
                  </Space>
                ))}
                <Button
                  type="dashed"
                  block
                  onClick={() =>
                    add({
                      length_cm: 60,
                      width_cm: 40,
                      height_cm: 40,
                      weight_kg: 20,
                    })
                  }
                >
                  + 添加箱
                </Button>
              </>
            )}
          </Form.List>
          <Space style={{ display: 'flex', marginTop: 8 }} align="start" wrap>
            <Form.Item
              name="declared_value"
              label="申报价值 (CNY)"
              style={{ width: 180 }}
            >
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="customs_value_cny"
              label="报关金额 (CNY)"
              style={{ width: 180 }}
            >
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="vat_no" label="VAT 税号" style={{ width: 200 }}>
              <Input />
            </Form.Item>
          </Space>
          <Form.Item name="remarks" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
          <span className="muted">
            计费重 = max(实重, 体积重=长×宽×高÷渠道除数)，向上取整到 0.1kg。
          </span>
        </Form>
      </Modal>
      <Modal
        open={!!allocating}
        onCancel={() => setAllocating(null)}
        onOk={() => void submitAllocate()}
        okText="分摊"
        cancelText="取消"
        title={`费用分摊：${allocating?.order_no ?? ''} · 实际费用 ¥${allocating?.actual_cost ?? 0}`}
        destroyOnClose
      >
        <Form form={allocForm} layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item name="basis" label="分摊依据" rules={[{ required: true }]}>
            <Select
              options={[
                {
                  value: 'chargeable_weight',
                  label: '计费重（max(实重, 体积重)）',
                },
                { value: 'actual_weight', label: '实重' },
                { value: 'volume', label: '体积重' },
                { value: 'value', label: '货值' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="update_sku_cost"
            label="同步更新 SKU 头程成本（first_leg_cost）"
            valuePropName="checked"
          >
            <Select
              options={[
                { value: true, label: '是' },
                { value: false, label: '否' },
              ]}
            />
          </Form.Item>
          <span className="muted">
            按 SKU
            在发货单中的占比分摊实际费用，写入发货单明细的「分摊头程」字段。
          </span>
        </Form>
      </Modal>
    </>
  );
}

function FlDetail({ row }: { row: FlRow }) {
  const q = useQuery({
    queryKey: ['fl-detail', row.id],
    queryFn: () =>
      api.get<
        FlRow & {
          box_details: Box[];
          allocations: Array<{
            sku: string;
            sku_name: string;
            qty: number;
            weight_kg: number;
            amount: number;
            basis: string;
          }>;
          tracking_events: Array<{
            occurred_at: string;
            location: string | null;
            status: string;
            description: string | null;
          }>;
          shipment_items: Array<{
            sku: string;
            sku_name: string;
            qty_shipped: number;
            weight_g: number;
            unit_cost: number;
            allocated_cost: number;
          }>;
        }
      >(`/api/logistics/first-leg-orders/${row.id}`),
  });
  const d = q.data;
  const vol = (d?.box_details ?? []).reduce(
    (a, b) => a + (b.length_cm * b.width_cm * b.height_cm) / 6000,
    0,
  );
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <DescriptionList
        column={4}
        items={[
          {
            label: '状态',
            value: <StatusTag dict={FL_STATUS} value={row.status} />,
          },
          {
            label: '物流商 / 渠道',
            value: `${row.carrier_name ?? '-'} / ${row.channel_name ?? '-'}`,
          },
          {
            label: '路线',
            value: `${row.origin ?? ''} → ${row.destination ?? ''}`,
          },
          { label: '箱数', value: row.boxes },
          {
            label: '实重 / 体积重',
            value: `${row.actual_weight_kg} / ${row.volumetric_weight_kg} kg`,
          },
          { label: '计费重', value: <b>{row.chargeable_weight_kg} kg</b> },
          {
            label: '预估 / 实际费用',
            value: (
              <span>
                <Money value={row.estimated_cost} /> /{' '}
                <Money value={row.actual_cost} />
              </span>
            ),
          },
          {
            label: '跟踪号',
            value: row.tracking_no ? (
              <span className="mono">{row.tracking_no}</span>
            ) : (
              '-'
            ),
          },
          {
            label: '订舱 / 提货',
            value: (
              <span>
                <DateTime value={row.booked_at} /> /{' '}
                <DateTime value={row.picked_up_at} />
              </span>
            ),
          },
          { label: '签收', value: <DateTime value={row.delivered_at} /> },
          { label: 'VAT 税号', value: row.vat_no },
          { label: '备注', value: row.remarks },
        ]}
      />
      <Tabs
        items={[
          {
            key: 'boxes',
            label: `装箱 (${d?.box_details.length ?? 0})`,
            children: (
              <Table
                size="small"
                rowKey={(_, i) => String(i)}
                dataSource={d?.box_details ?? []}
                pagination={false}
                columns={[
                  {
                    title: '箱号',
                    key: 'n',
                    width: 60,
                    render: (_: unknown, __: unknown, i: number) => i + 1,
                  },
                  {
                    title: '长(cm)',
                    dataIndex: 'length_cm',
                    width: 80,
                    align: 'right',
                  },
                  {
                    title: '宽(cm)',
                    dataIndex: 'width_cm',
                    width: 80,
                    align: 'right',
                  },
                  {
                    title: '高(cm)',
                    dataIndex: 'height_cm',
                    width: 80,
                    align: 'right',
                  },
                  {
                    title: '实重(kg)',
                    dataIndex: 'weight_kg',
                    width: 90,
                    align: 'right',
                  },
                  {
                    title: '体积重(kg)',
                    key: 'v',
                    width: 100,
                    align: 'right',
                    render: (_: unknown, b: Box) => (
                      <Num
                        value={(b.length_cm * b.width_cm * b.height_cm) / 6000}
                        digits={2}
                      />
                    ),
                  },
                  {
                    title: '计费重(kg)',
                    key: 'c',
                    width: 100,
                    align: 'right',
                    render: (_: unknown, b: Box) => (
                      <b>
                        <Num
                          value={
                            Math.ceil(
                              Math.max(
                                b.weight_kg,
                                (b.length_cm * b.width_cm * b.height_cm) / 6000,
                              ) * 10,
                            ) / 10
                          }
                          digits={1}
                        />
                      </b>
                    ),
                  },
                ]}
              />
            ),
          },
          {
            key: 'items',
            label: `发货明细 (${d?.shipment_items.length ?? 0})`,
            children: (
              <Table
                size="small"
                rowKey="sku"
                dataSource={d?.shipment_items ?? []}
                pagination={false}
                columns={[
                  {
                    title: 'SKU',
                    dataIndex: 'sku',
                    render: (v: string) => <span className="mono">{v}</span>,
                  },
                  { title: '名称', dataIndex: 'sku_name', ellipsis: true },
                  {
                    title: '数量',
                    dataIndex: 'qty_shipped',
                    width: 90,
                    align: 'right',
                  },
                  {
                    title: '重量(g)',
                    dataIndex: 'weight_g',
                    width: 80,
                    align: 'right',
                  },
                  {
                    title: '采购成本',
                    dataIndex: 'unit_cost',
                    width: 100,
                    align: 'right',
                    render: (v: number) => <Money value={v} />,
                  },
                  {
                    title: '分摊头程/件',
                    dataIndex: 'allocated_cost',
                    width: 110,
                    align: 'right',
                    render: (v: number) => (v ? <Money value={v} /> : '-'),
                  },
                ]}
              />
            ),
          },
          {
            key: 'alloc',
            label: `费用分摊 (${d?.allocations.length ?? 0})`,
            children: (
              <Table
                size="small"
                rowKey="sku"
                dataSource={d?.allocations ?? []}
                pagination={false}
                columns={[
                  {
                    title: 'SKU',
                    dataIndex: 'sku',
                    render: (v: string) => <span className="mono">{v}</span>,
                  },
                  { title: '名称', dataIndex: 'sku_name', ellipsis: true },
                  { title: '依据', dataIndex: 'basis', width: 140 },
                  {
                    title: '重量(kg)',
                    dataIndex: 'weight_kg',
                    width: 90,
                    align: 'right',
                  },
                  {
                    title: '分摊金额',
                    dataIndex: 'amount',
                    width: 110,
                    align: 'right',
                    render: (v: number) => <Money value={v} />,
                  },
                ]}
              />
            ),
          },
          {
            key: 'track',
            label: '轨迹',
            children: (
              <Timeline
                style={{ marginTop: 8 }}
                items={(d?.tracking_events ?? []).map((e) => ({
                  color: e.status === 'delivered' ? 'green' : 'blue',
                  children: (
                    <div>
                      <b>{TRACK_STATUS[e.status]?.label ?? e.status}</b>{' '}
                      <span className="muted">{e.description}</span>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {e.location} · <DateTime value={e.occurred_at} />
                      </div>
                    </div>
                  ),
                }))}
              />
            ),
          },
        ]}
      />
    </Space>
  );
}
