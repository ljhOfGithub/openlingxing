import { App, Button, Space, Table, Tag, Image } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { PrinterOutlined, SyncOutlined } from '@ant-design/icons';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { SearchFieldDef } from '../../components/fields.ts';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateTime, Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { api } from '../../api/client.ts';
import { ORDER_EXCEPTION, ORDER_STATUS, dictOptions } from '@shared/dicts/sales';
import { COUNTRIES } from '@shared/marketplaces';

export interface Item {
  id: number;
  listing_id: number | null;
  sku_id: number | null;
  asin: string | null;
  msku: string | null;
  title: string | null;
  image: string | null;
  qty: number;
  price: number;
  tax: number;
  shipping: number;
  total: number;
}

export interface OrderRow {
  id: number;
  store_id: number;
  store_name: string;
  marketplace: string;
  platform: string;
  order_no: string;
  purchase_at: string;
  purchase_date: string;
  status: string;
  fulfillment: string;
  customer_id: number | null;
  buyer_name: string | null;
  buyer_email: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
  zip: string | null;
  currency: string;
  qty: number;
  items_count: number;
  subtotal: number;
  shipping: number;
  tax: number;
  total: number;
  payment_method: string | null;
  ship_service_level: string | null;
  tracking_no: string | null;
  carrier: string | null;
  shipped_at: string | null;
  delivery_date: string | null;
  is_business: boolean;
  is_prime: boolean;
  is_replaced: boolean;
  replaced_by: string | null;
  split_from: string | null;
  notes: string | null;
  exception: string | null;
  platform_status: string | null;
  warehouse_id: number | null;
  shipping_method: string | null;
  logistics_order_no: string | null;
  label_printed: boolean;
  wave_id: number | null;
  wave_no: string | null;
  rule_applied: string | null;
  item_lines: number;
  first_item_title: string | null;
  first_item_image: string | null;
  items: Item[];
}

export const fulfillmentOptions = [
  { value: 'FBA', label: 'FBA' },
  { value: 'FBM', label: '自发货' },
  { value: 'SEMI', label: '半托管' },
  { value: 'FULL', label: '全托管' },
  { value: 'PLATFORM_WAREHOUSE', label: '平台仓' },
];

export const orderSearchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: '订单号 / 买家 / 跟踪号 / MSKU' },
  { name: 'date', label: '下单日期', type: 'dateRange', rangeKeys: ['from', 'to'] },
  { name: 'status', label: '订单状态', type: 'select', options: dictOptions(ORDER_STATUS) },
  { name: 'fulfillment', label: '配送方式', type: 'select', options: fulfillmentOptions },
  { name: 'platform', label: '平台', type: 'select', options: ['amazon', 'temu', 'tiktok', 'shopify'].map((v) => ({ value: v, label: v })) },
  { name: 'exception', label: '异常类型', type: 'select', options: dictOptions(ORDER_EXCEPTION) },
  { name: 'has_exception', label: '仅看异常', type: 'switch' },
  { name: 'country', label: '国家', type: 'select', options: Object.entries(COUNTRIES).map(([code, c]) => ({ value: code, label: c.name })) },
  { name: 'amount', label: '订单金额', type: 'numberRange', numberKeys: ['min_total', 'max_total'] },
];

export function orderColumns(): ColumnType<OrderRow>[] {
  return [
    {
      title: '订单',
      dataIndex: 'order_no',
      width: 260,
      render: (v: string, r: OrderRow) => (
        <div>
          <div className="mono" style={{ fontWeight: 500 }}>{v}</div>
          <div className="muted" style={{ fontSize: 11 }}>
            {r.store_name} · <DateTime value={r.purchase_at} />
          </div>
        </div>
      ),
    },
    {
      title: '商品',
      key: 'items',
      width: 320,
      render: (_: unknown, r: OrderRow) => (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}>
          {r.first_item_image ? <Image src={r.first_item_image} width={36} height={36} style={{ borderRadius: 6, flexShrink: 0 }} fallback="/favicon.svg" preview={false} /> : null}
          <div style={{ minWidth: 0 }}>
            <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.first_item_title}</div>
            <div className="muted" style={{ fontSize: 11 }}>
              共 {r.qty} 件{r.item_lines > 1 ? ` / ${r.item_lines} 个商品` : ''} · <span className="mono">{r.items?.[0]?.msku ?? '-'}</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      title: '买家 / 国家',
      key: 'buyer',
      width: 180,
      render: (_: unknown, r: OrderRow) => (
        <div>
          {r.buyer_name}
          {r.is_business ? <Tag color="geekblue" style={{ marginLeft: 4 }}>企业</Tag> : null}
          <div className="muted" style={{ fontSize: 11 }}>{[r.country, r.state, r.city].filter(Boolean).join(' / ')}</div>
        </div>
      ),
    },
    {
      title: '金额',
      dataIndex: 'total',
      width: 120,
      align: 'right',
      sorter: true,
      render: (v: number, r: OrderRow) => (
        <div style={{ textAlign: 'right' }}>
          <Money value={v} currency={r.currency} />
          <div className="muted" style={{ fontSize: 11 }}>{r.is_prime ? 'Prime · ' : ''}{r.ship_service_level ?? ''}</div>
        </div>
      ),
    },
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <StatusTag dict={ORDER_STATUS} value={v} /> },
    { title: '配送', dataIndex: 'fulfillment', width: 80, render: (v: string) => <Tag bordered={false} color={v === 'FBA' ? 'blue' : v === 'FBM' ? 'green' : 'orange'}>{v}</Tag> },
    {
      title: '物流',
      key: 'logistics',
      width: 190,
      ellipsis: true,
      render: (_: unknown, r: OrderRow) =>
        r.tracking_no ? (
          <div>
            <div className="mono">{r.tracking_no}</div>
            <div className="muted" style={{ fontSize: 11 }}>{[r.carrier, r.shipping_method].filter(Boolean).join(' ')}</div>
          </div>
        ) : r.exception ? (
          <StatusTag dict={ORDER_EXCEPTION} value={r.exception} />
        ) : (
          <span className="muted">-</span>
        ),
    },
  ];
}

/** 详情抽屉内容：单据信息 + 商品明细 + 自发货操作 */
export function OrderDetail({ row, refetch }: { row: OrderRow; refetch: () => void }) {
  const { message, modal } = App.useApp();
  const isFbm = row.fulfillment === 'FBM' || row.fulfillment === 'SEMI';
  const closed = ['shipped', 'delivered', 'cancelled', 'canceled'].includes(row.status);
  const act = async (path: string, ok?: string) => {
    await api.post(`/api/sales/orders/${row.id}/${path}`);
    if (ok) message.success(ok);
    refetch();
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <DescriptionList
        column={3}
        items={[
          { label: '订单号', value: <span className="mono">{row.order_no}</span> },
          { label: '状态', value: <StatusTag dict={ORDER_STATUS} value={row.status} /> },
          { label: '配送方式', value: <Tag bordered={false}>{row.fulfillment}</Tag> },
          { label: '店铺', value: row.store_name },
          { label: '下单时间', value: <DateTime value={row.purchase_at} /> },
          { label: '支付方式', value: row.payment_method },
          { label: '买家', value: row.buyer_name },
          { label: '邮箱', value: row.buyer_email },
          { label: '配送级别', value: row.ship_service_level },
          { label: '收货地址', value: [row.country, row.state, row.city, row.address, row.zip].filter(Boolean).join(' · '), span: 3 },
          { label: '物流单号', value: row.logistics_order_no || row.tracking_no ? <span className="mono">{row.logistics_order_no || row.tracking_no}</span> : '-' },
          { label: '物流商 / 方式', value: [row.carrier, row.shipping_method].filter(Boolean).join(' / ') || '-' },
          { label: '发货时间', value: <DateTime value={row.shipped_at} /> },
          { label: '异常', value: row.exception ? <StatusTag dict={ORDER_EXCEPTION} value={row.exception} /> : '无' },
          { label: '命中规则', value: row.rule_applied ?? '-' },
          { label: '备注', value: row.notes, span: 3 },
          ...(row.split_from ? [{ label: '拆分来源', value: row.split_from }] : []),
          ...(row.replaced_by ? [{ label: '合并至', value: row.replaced_by }] : []),
        ]}
      />
      <Table<Item>
        rowKey="id"
        size="small"
        dataSource={row.items ?? []}
        pagination={false}
        columns={[
          {
            title: '商品',
            key: 'item',
            render: (_: unknown, it: Item) => (
              <Space>
                <Image src={it.image ?? ''} width={36} height={36} style={{ borderRadius: 6 }} fallback="/favicon.svg" preview={false} />
                <div>
                  <div>{it.title}</div>
                  <div className="muted mono" style={{ fontSize: 11 }}>{it.msku}{it.asin ? ` · ${it.asin}` : ''}</div>
                </div>
              </Space>
            ),
          },
          { title: '单价', dataIndex: 'price', width: 100, align: 'right', render: (v: number) => <Money value={v} currency={row.currency} /> },
          { title: '数量', dataIndex: 'qty', width: 70, align: 'right' },
          { title: '小计', dataIndex: 'total', width: 110, align: 'right', render: (v: number) => <Money value={v} currency={row.currency} /> },
        ]}
        summary={() => (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0}>合计</Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="right">
              <Space direction="vertical" size={0}>
                <span>商品 <Money value={row.subtotal} currency={row.currency} /></span>
                <span>运费 <Money value={row.shipping} currency={row.currency} /></span>
                <span>税费 <Money value={row.tax} currency={row.currency} /></span>
              </Space>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={2} />
            <Table.Summary.Cell index={3} align="right">
              <b><Money value={row.total} currency={row.currency} /></b>
            </Table.Summary.Cell>
          </Table.Summary.Row>
        )}
      />
      <Space wrap>
        {isFbm && ['awaiting_shipment', 'pending', 'awaiting_logistics', 'logistics_exception'].includes(row.status) && (
          <PermissionGate perm="ops:fbm_order:write">
            <Button icon={<SyncOutlined />} onClick={() => void act('logistics', '已向物流商下单')}>
              物流下单
            </Button>
          </PermissionGate>
        )}
        {isFbm && row.logistics_order_no && !row.label_printed && (
          <PermissionGate perm="ops:fbm_order:write">
            <Button icon={<PrinterOutlined />} onClick={() => void act('print-label', '面单已生成')}>
              打印面单
            </Button>
          </PermissionGate>
        )}
        {isFbm && !closed && (
          <PermissionGate perm="ops:fbm_order:write">
            <Button type="primary" onClick={() => modal.confirm({ title: '确认标记发货？', content: '将生成跟踪号并把订单置为已发货', onOk: () => act('ship', '已标记发货') })}>
              标记发货
            </Button>
          </PermissionGate>
        )}
        {row.exception && (
          <PermissionGate perm="ops:order:write">
            <Button onClick={() => void act('resolve-exception', '异常已处理')}>处理异常</Button>
          </PermissionGate>
        )}
        {!closed && (
          <PermissionGate perm="ops:order:write">
            <Button danger onClick={() => modal.confirm({ title: '取消该订单？', okButtonProps: { danger: true }, onOk: () => act('cancel', '订单已取消') })}>
              取消订单
            </Button>
          </PermissionGate>
        )}
      </Space>
    </Space>
  );
}

/** 订单统计条：筛选结果的数量 / 金额 / 异常数 */
export function OrderStats({ summary, fbm }: { summary: Record<string, unknown> | undefined; fbm?: Record<string, { count: number; total: number }> }) {
  const s = (summary ?? {}) as { count?: number; amount?: number; qty?: number; cancelled?: number; exceptions?: number };
  return (
    <Space style={{ marginBottom: 10 }} wrap>
      <Tag>订单 <b>{s.count ?? 0}</b></Tag>
      <Tag>商品数 <b>{s.qty ?? 0}</b></Tag>
      <Tag color="blue">金额 <b>{Number(s.amount ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}</b></Tag>
      <Tag color="default">已取消 <b>{s.cancelled ?? 0}</b></Tag>
      <Tag color="red">异常 <b>{s.exceptions ?? 0}</b></Tag>
      {fbm && (['unpaid', 'pending', 'awaiting_shipment', 'awaiting_logistics', 'awaiting_label', 'shipping'] as const).map((k) => (
        <Tag key={k} color={ORDER_STATUS[k]?.color}>{ORDER_STATUS[k]?.label} <b>{fbm[k]?.count ?? 0}</b></Tag>
      ))}
    </Space>
  );
}

export default function OrdersPage() {
  return (
    <ResourcePage<OrderRow>
      title="订单管理"
      desc="亚马逊 FBA/FBM 与多平台订单统一查询；自发货处理请使用「自发货订单」"
      endpoint="/api/sales/orders"
      perm="ops:order:read"
      columns={orderColumns()}
      searchFields={orderSearchFields}
      defaultSort="-purchase_at"
      exportName="orders"
      disableCreate
      disableDelete
      detail={(row, ctx) => <OrderDetail row={row} refetch={() => void ctx.refetch()} />}
      detailTitle={(row) => (
        <span>
          {row.order_no} · {row.store_name}
        </span>
      )}
      stats={(summary) => <OrderStats summary={summary} />}
    />
  );
}

/** 合并选中订单（同一买家）后刷新 */
export async function mergeSelected(ids: number[], refetch: () => void, message: { success: (t: string) => void; error: (t: string) => void }) {
  try {
    await api.post('/api/sales/orders/merge', { order_ids: ids });
    message.success('订单已合并');
    refetch();
  } catch (err) {
    message.error(err instanceof Error ? err.message : '合并失败');
  }
}

