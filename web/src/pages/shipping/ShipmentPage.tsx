import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Timeline,
} from 'antd';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import {
  LineItemsEditor,
  type LineItem,
} from '../../components/LineItemsEditor.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { DateTime, Money } from '../../components/format.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';

type Shipment = {
  id: number;
  shipment_no?: string;
  order_no?: string;
  status: string;
  store_name?: string;
  warehouse_name: string;
  source_warehouse_name?: string;
  destination_fc?: string;
  boxes: number;
  total_weight_kg?: number;
  freight_cost: number;
  tracking_no?: string;
  skus_summary?: string;
  created_at: string;
};
type Detail = Shipment & {
  items: Array<{
    id: number;
    sku_id: number;
    sku: string;
    sku_name: string;
    qty_planned: number;
    qty_shipped: number;
    qty_received: number;
    allocated_cost: number;
  }>;
  events: Array<{
    id: number;
    action: string;
    description?: string;
    content?: string;
    detail?: string;
    created_at: string;
  }>;
};
const labels: Record<string, string> = {
  draft: '草稿',
  pending_approval: '待审批',
  approved: '已审批',
  packing: '待装箱',
  label_created: '已装箱',
  in_transit: '运输中',
  checked_in: '已到仓',
  delivered: '已签收',
  received: '已入库',
  closed: '已关闭',
  cancelled: '已取消',
  rejected: '已驳回',
};
const colors: Record<string, string> = {
  pending_approval: 'orange',
  in_transit: 'blue',
  delivered: 'green',
  received: 'green',
  rejected: 'red',
  label_created: 'cyan',
};

export function ShipmentPage({ overseas = false }: { overseas?: boolean }) {
  const endpoint = `/api/shipping/${overseas ? 'overseas-orders' : 'shipments'}`;
  const perm = `supply:${overseas ? 'overseas_stocking' : 'shipment'}`;
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [quantityTask, setQuantityTask] = useState<{
    detail: Detail;
    mode: 'ship' | 'receive';
    refetch: () => void;
  } | null>(null);
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [refresh, setRefresh] = useState(0);
  const [form] = Form.useForm();
  const warehouses = useOptions<{ id: number; name: string; type: string }>(
    '/api/inventory/warehouses/options',
  );
  const stores = useOptions('/api/system/stores/options');
  const create = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      await api.post(endpoint, {
        ...values,
        items: (values.items as LineItem[]).map((i) => ({
          sku_id: i.sku_id,
          qty_planned: i.qty,
          box_no: 1,
        })),
      });
      message.success('已保存草稿');
      setOpen(false);
      form.resetFields();
      setRefresh((v) => v + 1);
    } catch (e) {
      message.error(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <ResourcePage<Shipment>
        key={refresh}
        title={overseas ? '海外仓备货单' : 'FBA 发货'}
        desc={
          overseas
            ? '备货审批、装箱出库、在途跟踪与签收入库。'
            : '发货审批、装箱标签、库存出库、到仓签收和头程费用分摊。'
        }
        endpoint={endpoint}
        perm={`${perm}:read`}
        disableCreate
        disableDelete
        disableEdit
        hideDefaultActions
        disableExport={overseas}
        defaultSort="-id"
        actionsColumnWidth={260}
        searchFields={[
          { name: 'keyword', label: '单号 / SKU', type: 'text' },
          {
            name: 'status',
            label: '状态',
            type: 'select',
            options: Object.entries(labels).map(([value, label]) => ({
              value,
              label,
            })),
          },
        ]}
        toolbar={
          <PermissionGate perm={`${perm}:write`}>
            <Button type="primary" onClick={() => setOpen(true)}>
              新建{overseas ? '备货单' : '发货单'}
            </Button>
          </PermissionGate>
        }
        columns={[
          {
            title: '单号',
            key: 'no',
            width: 170,
            render: (_, r) => (
              <span className="mono">{r.shipment_no ?? r.order_no}</span>
            ),
          },
          {
            title: '状态',
            dataIndex: 'status',
            width: 100,
            render: (v: string) => (
              <Tag color={colors[v]}>{labels[v] ?? v}</Tag>
            ),
          },
          {
            title: overseas ? '目标仓' : '店铺',
            key: 'target',
            width: 180,
            render: (_, r) => (overseas ? r.warehouse_name : r.store_name),
          },
          {
            title: '发货仓',
            key: 'source',
            width: 160,
            render: (_, r) =>
              overseas ? r.source_warehouse_name : r.warehouse_name,
          },
          {
            title: '商品',
            dataIndex: 'skus_summary',
            width: 200,
            ellipsis: true,
          },
          { title: '箱数', dataIndex: 'boxes', width: 70 },
          {
            title: '头程费用',
            dataIndex: 'freight_cost',
            width: 110,
            render: (v: number) => <Money value={v} />,
          },
          { title: '跟踪号', dataIndex: 'tracking_no', width: 180 },
        ]}
        rowActions={(r, ctx) => {
          const action = (label: string, path: string, body: object = {}) => ({
            label,
            perm: `${perm}:write`,
            confirm: `确认${label}？`,
            onClick: async () => {
              await api.post(`${endpoint}/${r.id}/${path}`, body);
              message.success(`${label}成功`);
              ctx.refetch();
            },
          });
          const result = [];
          if (['draft', 'rejected'].includes(r.status))
            result.push(action('提交审批', 'submit'));
          if (overseas ? r.status === 'approved' : r.status === 'packing')
            result.push(action('确认装箱', 'pack'));
          if (overseas ? r.status === 'packing' : r.status === 'label_created')
            result.push(action('确认发货', 'ship'));
          if (
            (!overseas && r.status === 'label_created') ||
            (overseas && r.status === 'in_transit')
          )
            result.push({
              label: overseas ? '分批签收入库' : '录入实际发货',
              perm: `${perm}:write`,
              confirm: false as const,
              onClick: async () => {
                const detail = await api.get<Detail>(`${endpoint}/${r.id}`);
                setQuantities({});
                setQuantityTask({
                  detail,
                  mode: overseas ? 'receive' : 'ship',
                  refetch: ctx.refetch,
                });
              },
            });
          if (overseas && r.status === 'in_transit')
            result.push(action('全部签收入库', 'receive'));
          if (!overseas && r.status === 'in_transit')
            result.push(action('确认到仓', 'status', { status: 'checked_in' }));
          if (!overseas && ['in_transit', 'checked_in'].includes(r.status))
            result.push(action('全部签收', 'status', { status: 'delivered' }));
          if (!overseas && r.status === 'delivered')
            result.push(action('关闭单据', 'status', { status: 'closed' }));
          if (
            !overseas &&
            ['in_transit', 'checked_in', 'delivered', 'closed'].includes(
              r.status,
            ) &&
            r.freight_cost > 0
          )
            result.push(
              action('按重量分摊费用', 'allocate', {
                basis: 'weight',
                update_sku_cost: true,
              }),
            );
          if (
            [
              'draft',
              'rejected',
              'pending_approval',
              'approved',
              'packing',
              'label_created',
            ].includes(r.status)
          )
            result.push(
              action(
                '取消单据',
                overseas ? 'cancel' : 'status',
                overseas ? {} : { status: 'cancelled' },
              ),
            );
          return result;
        }}
        detail={(r) => (
          <ShipmentDetail endpoint={endpoint} row={r} overseas={overseas} />
        )}
        detailWidth={1100}
        detailTitle={(r) => r.shipment_no ?? r.order_no}
      />
      <Modal
        open={!!quantityTask}
        title={
          quantityTask?.mode === 'ship' ? '录入实际发货数量' : '海外仓分批签收'
        }
        okText="确认本次数量"
        cancelText="取消"
        confirmLoading={saving}
        onCancel={() => setQuantityTask(null)}
        onOk={async () => {
          const lines = Object.entries(quantities)
            .filter(([, qty]) => qty > 0)
            .map(([sku_id, qty]) => ({ sku_id: Number(sku_id), qty }));
          if (!lines.length)
            return message.warning('请至少填写一个商品的实际数量');
          setSaving(true);
          try {
            const mode = quantityTask!.mode;
            await api.post(`${endpoint}/${quantityTask!.detail.id}/${mode}`, {
              [mode === 'ship' ? 'shipped' : 'received']: lines,
            });
            message.success(
              mode === 'ship'
                ? '已按实际数量出库，未发商品已释放占用'
                : '本次签收已入库，未收数量继续保留在途',
            );
            quantityTask!.refetch();
            setQuantityTask(null);
          } catch (e) {
            message.error(e instanceof Error ? e.message : '操作失败');
          } finally {
            setSaving(false);
          }
        }}
      >
        <p>
          {quantityTask?.mode === 'ship'
            ? '填写实际发出的数量；未填写的商品本次不出库。'
            : '仅填写本次收到的数量，未收部分继续保留在途。'}
        </p>
        <Table
          rowKey="sku_id"
          size="small"
          pagination={false}
          dataSource={quantityTask?.detail.items ?? []}
          columns={[
            { title: 'SKU', dataIndex: 'sku' },
            {
              title: '可操作数量',
              render: (_, it) =>
                quantityTask?.mode === 'ship'
                  ? it.qty_planned
                  : it.qty_shipped - it.qty_received,
            },
            {
              title: '本次数量',
              render: (_, it) => (
                <InputNumber
                  min={0}
                  max={
                    quantityTask?.mode === 'ship'
                      ? it.qty_planned
                      : it.qty_shipped - it.qty_received
                  }
                  value={quantities[it.sku_id] ?? 0}
                  onChange={(qty) =>
                    setQuantities((v) => ({
                      ...v,
                      [it.sku_id]: Number(qty ?? 0),
                    }))
                  }
                />
              ),
            },
          ]}
        />
      </Modal>
      <Modal
        open={open}
        title={overseas ? '新建海外仓备货单' : '新建 FBA 发货单'}
        width={940}
        confirmLoading={saving}
        onOk={() => void create()}
        onCancel={() => setOpen(false)}
        okText="保存草稿"
        cancelText="取消"
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            boxes: 1,
            freight_cost: 0,
            channel_kind: 'sea',
            items: [],
          }}
        >
          <Space wrap align="start">
            {!overseas && (
              <Form.Item
                name="store_id"
                label="店铺"
                rules={[{ required: true }]}
              >
                <Select style={{ width: 260 }} options={stores.options} />
              </Form.Item>
            )}
            <Form.Item
              name={overseas ? 'source_warehouse_id' : 'warehouse_id'}
              label="发货仓"
              rules={[{ required: true }]}
            >
              <Select style={{ width: 250 }} options={warehouses.options} />
            </Form.Item>
            {overseas ? (
              <Form.Item
                name="warehouse_id"
                label="目标海外仓"
                rules={[{ required: true }]}
              >
                <Select
                  style={{ width: 250 }}
                  options={warehouses.options.filter(
                    (o) =>
                      warehouses.data.find((w) => w.id === o.value)?.type ===
                      'overseas',
                  )}
                />
              </Form.Item>
            ) : (
              <Form.Item
                name="destination_fc"
                label="Amazon 目的仓"
                rules={[{ required: true }]}
              >
                <Input placeholder="填写仓库代码" style={{ width: 180 }} />
              </Form.Item>
            )}
            <Form.Item name="boxes" label="箱数" rules={[{ required: true }]}>
              <InputNumber min={1} />
            </Form.Item>
            <Form.Item name="freight_cost" label="头程费用（CNY）">
              <InputNumber min={0} precision={2} />
            </Form.Item>
          </Space>
          <Form.Item
            name="items"
            label="备货明细"
            rules={[
              {
                validator: (_, v: LineItem[]) =>
                  v?.length &&
                  v.every((i) => i.sku_id > 0 && i.qty > 0) &&
                  new Set(v.map((i) => i.sku_id)).size === v.length
                    ? Promise.resolve()
                    : Promise.reject(
                        new Error('请填写商品及正数数量，同一 SKU 只添加一次'),
                      ),
              },
            ]}
          >
            <LineItemsEditor />
          </Form.Item>
          <Form.Item name="remarks" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function ShipmentDetail({
  endpoint,
  row,
  overseas,
}: {
  endpoint: string;
  row: Shipment;
  overseas: boolean;
}) {
  const { message } = App.useApp();
  const { data } = useQuery({
    queryKey: ['shipment', endpoint, row.id, row.status],
    queryFn: () => api.get<Detail>(`${endpoint}/${row.id}`),
  });
  const download = async (kind: string) => {
    try {
      const res = await fetch(`${endpoint}/${row.id}/export?type=${kind}`, {
        credentials: 'include',
      });
      if (!res.ok) throw new Error('资料导出失败');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${row.shipment_no}-${kind}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      message.error(e instanceof Error ? e.message : '资料导出失败');
    }
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <DescriptionList
        items={[
          { label: '状态', value: labels[row.status] },
          {
            label: '发货仓',
            value: row.source_warehouse_name ?? row.warehouse_name,
          },
          { label: '目的仓', value: row.destination_fc ?? row.warehouse_name },
          { label: '头程费用', value: <Money value={row.freight_cost} /> },
          { label: '跟踪号', value: row.tracking_no },
          { label: '创建时间', value: <DateTime value={row.created_at} /> },
        ]}
      />
      {!overseas && (
        <Space wrap>
          {[
            ['packing', '装箱单'],
            ['fnsku', 'FNSKU 标签'],
            ['invoice', '商业发票'],
            ['customs', '报关资料'],
          ].map(([type, label]) => (
            <Button key={type} onClick={() => void download(type!)}>
              {label}
            </Button>
          ))}
        </Space>
      )}
      <Table
        rowKey="id"
        size="small"
        loading={!data}
        dataSource={data?.items ?? []}
        pagination={false}
        columns={[
          { title: 'SKU', dataIndex: 'sku' },
          { title: '品名', dataIndex: 'sku_name' },
          { title: '计划数量', dataIndex: 'qty_planned' },
          { title: '发货数量', dataIndex: 'qty_shipped' },
          { title: '签收数量', dataIndex: 'qty_received' },
          {
            title: '分摊头程 / 件',
            dataIndex: 'allocated_cost',
            render: (v: number) => <Money value={v} />,
          },
        ]}
      />
      <Timeline
        style={{ marginTop: 16 }}
        items={(data?.events ?? []).map((e) => ({
          children: (
            <>
              <b>{labels[e.action] ?? e.action}</b>{' '}
              {e.description ?? e.content ?? e.detail}{' '}
              <DateTime value={e.created_at} />
            </>
          ),
        }))}
      />
    </Space>
  );
}
