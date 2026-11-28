import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Button, Modal, Select, Space, Table, Tag, Timeline, InputNumber, Form } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import type { SearchFieldDef } from '../../components/fields.ts';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { ChartCard, type EChartsOption } from '../../components/ChartCard.tsx';
import { Money, Num, Pct, DateTime } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { LISTING_STATUS } from '@shared/dicts/sales';
import { MARKETPLACES } from '@shared/marketplaces';
import { PLATFORMS } from '@shared/platforms';

interface ListingRow {
  id: number;
  store_id: number;
  store_name: string;
  marketplace: string;
  platform: string;
  msku: string;
  asin: string;
  parent_asin: string | null;
  sku: string;
  spu: string;
  sku_name: string;
  product_name: string;
  title: string;
  price: number;
  currency: string;
  status: string;
  rating: number;
  reviews_count: number;
  bsr: number | null;
  bsr_category: string | null;
  main_image: string | null;
  owner_name: string | null;
  launch_date: string | null;
  seller_type: string;
  fulfillment: string;
  is_transparency: boolean;
  tag_ids: number[];
  buybox_pct: number;
  seller_count: number;
  fba_available: number;
  fba_inbound: number;
  units_30d: number;
  notes: string | null;
}

interface Daily {
  date: string;
  sessions: number;
  page_views: number;
  units_ordered: number;
  sales_amount: number;
  ad_spend: number;
  ad_sales: number;
  ad_clicks: number;
  ad_impressions: number;
  rating: number | null;
  bsr: number | null;
  fba_available: number;
  buybox_pct: number | null;
}

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: '标题 / MSKU / ASIN / SKU' },
  { name: 'marketplace', label: '站点', type: 'select', options: MARKETPLACES.map((m) => ({ value: m.code, label: `${m.name} (${m.code})` })) },
  { name: 'status', label: '状态', type: 'select', options: Object.entries(LISTING_STATUS).map(([value, v]) => ({ value, label: v.label })) },
  { name: 'owner_id', label: '负责人', type: 'remoteSelect', remote: { endpoint: '/api/system/users/options', valueKey: 'id', labelKey: ['name', 'username'] } },
  { name: 'fulfillment', label: '配送', type: 'select', options: [{ value: 'FBA', label: 'FBA' }, { value: 'FBM', label: '自发货' }] },
  { name: 'hijacked', label: '仅看被跟卖', type: 'switch' },
  { name: 'price', label: '售价', type: 'numberRange' },
];

const columns: ColumnType<ListingRow>[] = [
  {
    title: 'Listing',
    dataIndex: 'title',
    width: 340,
    render: (v: string, r: ListingRow) => (
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
        <img src={r.main_image ?? ''} alt="" width={40} height={40} style={{ borderRadius: 6, background: '#f1f5f9', objectFit: 'cover', flexShrink: 0 }} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
        <div style={{ minWidth: 0 }}>
          <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v}</div>
          <div className="muted" style={{ fontSize: 11 }}>
            <span className="mono">{r.msku}</span> · ASIN <span className="mono">{r.asin}</span>
            {r.seller_count > 1 ? <Tag color="red" style={{ marginLeft: 4 }}>被跟卖</Tag> : null}
          </div>
        </div>
      </div>
    ),
  },
  { title: '店铺', dataIndex: 'store_name', width: 150, ellipsis: true, render: (v: string, r: ListingRow) => (<div><div>{v}</div><div className="muted" style={{ fontSize: 11 }}>{r.marketplace} · {r.seller_type}</div></div>) },
  { title: '售价', dataIndex: 'price', width: 90, align: 'right', sorter: true, render: (v: number, r: ListingRow) => <Money value={v} currency={r.currency} /> },
  { title: '评分', dataIndex: 'rating', width: 80, align: 'right', sorter: true, render: (v: number, r: ListingRow) => (<span>{v > 0 ? v.toFixed(2) : '-'} <span className="muted">({r.reviews_count})</span></span>) },
  { title: 'BSR', dataIndex: 'bsr', width: 90, align: 'right', sorter: true, render: (v: number | null) => <Num value={v} /> },
  { title: '30天销量', dataIndex: 'units_30d', width: 100, align: 'right', sorter: true, render: (v: number) => <Num value={v} /> },
  {
    title: 'FBA 库存',
    key: 'stock',
    width: 120,
    sorter: true,
    render: (_: unknown, r: ListingRow) => {
      const total = r.fba_available + r.fba_inbound;
      const days = r.units_30d ? Math.round((r.fba_available / r.units_30d) * 30) : null;
      const color = r.fulfillment === 'FBM' ? '#94a3b8' : r.fba_available <= 0 ? '#dc2626' : days !== null && days < 15 ? '#f97316' : '#16a34a';
      return (
        <div style={{ color }}>
          <b>{r.fba_available}</b>
          {r.fba_inbound ? <span className="muted"> +{r.fba_inbound} 在途</span> : null}
          {days !== null && r.fulfillment === 'FBA' ? <div className="muted" style={{ fontSize: 11 }}>可售 {days} 天</div> : null}
          {total === 0 && r.fulfillment === 'FBM' ? <div className="muted" style={{ fontSize: 11 }}>自发货</div> : null}
        </div>
      );
    },
  },
  { title: '购物车', dataIndex: 'buybox_pct', width: 90, render: (v: number) => <span style={{ color: v < 90 ? '#dc2626' : undefined }}>{v ? `${v.toFixed(0)}%` : '-'}</span> },
  { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <StatusTag dict={LISTING_STATUS} value={v} /> },
  { title: '负责人', dataIndex: 'owner_name', width: 90, render: (v: string | null) => v ?? '-' },
];

export default function ListingsPage() {
  const { modal, message } = App.useApp();
  const [bulkForm] = Form.useForm<{ pct: number; owner_id: number }>();
  const users = useGet<Array<{ id: number; name: string; username: string }>>('/api/system/users/options');

  const bulkPrice = (ctx: ResourceContext<ListingRow>) => (rows: ListingRow[]) =>
    new Promise<void>((resolve) => {
      bulkForm.resetFields();
      modal.confirm({
        title: `批量调整 ${rows.length} 个 Listing 的售价`,
        icon: null,
        content: (
          <Form form={bulkForm} layout="vertical" style={{ marginTop: 12 }}>
            <Form.Item name="pct" label="涨跌幅（%）" rules={[{ required: true, message: '请输入涨跌幅' }]} help="正数为涨价，负数为降价，例如 5 或 -3；会写入运营日志">
              <InputNumber style={{ width: '100%' }} step={0.5} autoFocus />
            </Form.Item>
          </Form>
        ),
        okText: '执行',
        cancelText: '取消',
        onOk: async () => {
          const { pct } = await bulkForm.validateFields();
          const res = await api.post<{ changed: number }>('/api/sales/listings/bulk', { ids: rows.map((r) => r.id), patch: { price_pct: pct } });
          message.success(`已调整 ${res.changed} 个 Listing`);
          ctx.refetch();
          ctx.setSelected([]);
          resolve();
        },
        onCancel: () => resolve(),
      });
    });

  const bulkOwner = (ctx: ResourceContext<ListingRow>) => (rows: ListingRow[]) =>
    new Promise<void>((resolve) => {
      bulkForm.resetFields();
      modal.confirm({
        title: `为 ${rows.length} 个 Listing 分配负责人`,
        icon: null,
        content: (
          <Form form={bulkForm} layout="vertical" style={{ marginTop: 12 }}>
            <Form.Item name="owner_id" label="负责人" rules={[{ required: true, message: '请选择负责人' }]}>
              <Select showSearch optionFilterProp="label" loading={users.isLoading} options={users.data?.map((u) => ({ value: u.id, label: `${u.name}（${u.username}）` }))} />
            </Form.Item>
          </Form>
        ),
        okText: '分配',
        cancelText: '取消',
        onOk: async () => {
          const { owner_id } = await bulkForm.validateFields();
          const res = await api.post<{ changed: number }>('/api/sales/listings/bulk', { ids: rows.map((r) => r.id), patch: { owner_id } });
          message.success(`已分配 ${res.changed} 个 Listing`);
          ctx.refetch();
          ctx.setSelected([]);
          resolve();
        },
        onCancel: () => resolve(),
      });
    });

  return (
    <ResourcePage<ListingRow>
      title="Listing 管理"
      desc="所有店铺的销售链接：价格、评分、BSR、库存与负责人；支持批量调价与批量分配负责人"
      endpoint="/api/sales/listings"
      perm="ops:listing:read"
      writePerm="ops:listing:write"
      deletePerm="ops:listing:delete"
      columns={columns}
      searchFields={searchFields}
      defaultSort="-units_30d"
      exportName="listings"
      actionsColumnWidth={160}
      stats={(summary) => {
        const s = (summary ?? {}) as { total?: number; active?: number; suppressed?: number; hijacked?: number; low_stock?: number };
        return (
          <Space style={{ marginBottom: 10 }} wrap>
            <Tag>Listing <b>{s.total ?? 0}</b></Tag>
            <Tag color="green">在售 <b>{s.active ?? 0}</b></Tag>
            <Tag color="red">被抑制 <b>{s.suppressed ?? 0}</b></Tag>
            <Tag color="volcano">被跟卖 <b>{s.hijacked ?? 0}</b></Tag>
            <Tag color="orange">低库存 <b>{s.low_stock ?? 0}</b></Tag>
          </Space>
        );
      }}
      batchActions={(ctx) => [
        { label: '批量调价', perm: 'ops:listing:write', onClick: bulkPrice(ctx) },
        { label: '批量分配负责人', perm: 'ops:listing:write', onClick: bulkOwner(ctx) },
        { label: '批量恢复在售', perm: 'ops:listing:write', onClick: async (rows) => { await api.post('/api/sales/listings/bulk', { ids: rows.map((r) => r.id), patch: { status: 'active' } }); ctx.refetch(); ctx.setSelected([]); } },
      ]}
      rowActions={(row, ctx) => [
        { label: '详情', onClick: () => ctx.openDetail(row) },
        ...(row.status === 'active' ? [{ label: '停售', perm: 'ops:listing:write', confirm: `停售 ${row.msku}？`, onClick: async () => { await api.put(`/api/sales/listings/${row.id}`, { status: 'inactive' }); ctx.refetch(); } }] : [{ label: '恢复在售', perm: 'ops:listing:write', onClick: async () => { await api.put(`/api/sales/listings/${row.id}`, { status: 'active' }); ctx.refetch(); } }]),
      ]}
      detail={(row, ctx) => <ListingDetail row={row} refetch={() => void ctx.refetch()} />}
      detailTitle={(row) => `${row.title}`}
      detailWidth={1000}
    />
  );
}

function ListingDetail({ row, refetch }: { row: ListingRow; refetch: () => void }) {
  const daily = useGet<Daily[]>(`/api/sales/listings/${row.id}/daily`, { from: new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) });
  const detail = useGet<ListingRow & { totals_30d: { units: number; sales: number; sessions: number; page_views: number; ad_spend: number; ad_sales: number; refunds: number }; logs: Array<{ id: number; date: string; type: string; content: string; author_name: string | null; auto: boolean }>; promotions: Array<{ id: number; name: string; type: string; status: string; start_date: string; end_date: string }> }>(`/api/sales/listings/${row.id}`);
  const t = detail.data?.totals_30d;
  const sessions = t?.sessions ?? 0;
  const cvr = sessions ? (t?.units ?? 0) / sessions : 0;
  const acos = t?.ad_sales ? (t?.ad_spend ?? 0) / t.ad_sales : 0;
  const tacOS = t?.sales ? (t?.ad_spend ?? 0) / t.sales : 0;
  const dates = daily.data?.map((d) => d.date.slice(5)) ?? [];
  const salesOption: EChartsOption = {
    tooltip: { trigger: 'axis', valueFormatter: (v) => (typeof v === 'number' ? v.toFixed(2) : String(v)) },
    legend: { data: ['销售额', '广告花费', '广告销售额'] },
    xAxis: { type: 'category', data: dates },
    yAxis: [{ type: 'value', axisLabel: { formatter: (v: number) => (v >= 1000 ? `${v / 1000}k` : String(v)) }, splitLine: { lineStyle: { color: '#eef1f6' } } }],
    series: [
      { name: '销售额', type: 'line', smooth: true, data: daily.data?.map((d) => d.sales_amount), areaStyle: { opacity: 0.08 } },
      { name: '广告花费', type: 'line', smooth: true, data: daily.data?.map((d) => d.ad_spend) },
      { name: '广告销售额', type: 'line', smooth: true, data: daily.data?.map((d) => d.ad_sales), lineStyle: { type: 'dashed' } },
    ],
  };
  const trafficOption: EChartsOption = {
    tooltip: { trigger: 'axis' },
    legend: { data: ['Sessions', '销量', 'FBA 可售'] },
    xAxis: { type: 'category', data: dates },
    yAxis: [{ type: 'value', splitLine: { lineStyle: { color: '#eef1f6' } } }, { type: 'value', name: '库存', splitLine: { show: false } }],
    series: [
      { name: 'Sessions', type: 'bar', data: daily.data?.map((d) => d.sessions), itemStyle: { color: '#93c5fd' }, barMaxWidth: 14 },
      { name: '销量', type: 'line', smooth: true, data: daily.data?.map((d) => d.units_ordered) },
      { name: 'FBA 可售', type: 'line', yAxisIndex: 1, data: daily.data?.map((d) => d.fba_available), areaStyle: { opacity: 0.06 }, itemStyle: { color: '#f97316' } },
    ],
  };
  const navigate = useNavigate();
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <DescriptionList
        column={4}
        items={[
          { label: '店铺 / 站点', value: `${row.store_name} · ${row.marketplace}` },
          { label: 'MSKU / SKU', value: (<span className="mono">{row.msku}<br />{row.sku}</span>) },
          { label: 'ASIN / 父 ASIN', value: (<span className="mono">{row.asin}<br />{row.parent_asin ?? '-'}</span>) },
          { label: '状态', value: (<Space><StatusTag dict={LISTING_STATUS} value={row.status} />{row.is_transparency ? <Tag color="cyan">透明计划</Tag> : null}</Space>) },
          { label: '售价', value: <Money value={row.price} currency={row.currency} /> },
          { label: '评分 / 评论', value: `${row.rating.toFixed(2)}（${row.reviews_count}）` },
          { label: 'BSR', value: <span>{row.bsr ? <Num value={row.bsr} /> : '-'} <span className="muted">{row.bsr_category ?? ''}</span></span> },
          { label: '负责人', value: row.owner_name },
          { label: 'FBA 可售 / 在途', value: <span><b>{row.fba_available}</b> / {row.fba_inbound}</span> },
          { label: '近30天销量', value: <Num value={t?.units} /> },
          { label: '转化率', value: <Pct value={cvr} /> },
          { label: 'ACOS / TACOS', value: (<span><Pct value={acos} /> / <Pct value={tacOS} /></span>) },
          { label: '30天广告花费', value: <Money value={t?.ad_spend} currency={row.currency} /> },
          { label: '30天退款', value: <Num value={t?.refunds} /> },
          { label: '购物车占比', value: `${row.buybox_pct.toFixed(0)}%` },
          { label: '上架日期', value: row.launch_date },
        ]}
      />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <ChartCard title="销售额与广告（近 30 天）" option={salesOption} height={260} empty={!daily.data?.length} loading={daily.isLoading} />
        <ChartCard title="流量、销量与库存" option={trafficOption} height={260} empty={!daily.data?.length} loading={daily.isLoading} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <ChartCard title="运营日志" style={{ minHeight: 200 }}>
          <Timeline
            style={{ padding: '12px 16px 16px', marginTop: 0 }}
            items={(detail.data?.logs ?? []).slice(0, 8).map((l) => ({ color: l.auto ? 'gray' : 'blue', children: (<div><div>{l.content}</div><div className="muted" style={{ fontSize: 11 }}>{l.date} · {l.author_name ?? '系统'}{l.auto ? '（自动）' : ''}</div></div>) }))}
          />
          <Button type="link" size="small" style={{ marginLeft: 16 }} onClick={() => navigate(`/sales/ops-logs?listing_id=${row.id}`)}>
            查看全部
          </Button>
        </ChartCard>
        <ChartCard title="促销活动" style={{ minHeight: 200 }}>
          <Table
            size="small"
            rowKey="id"
            style={{ padding: 12 }}
            dataSource={detail.data?.promotions ?? []}
            pagination={false}
            locale={{ emptyText: '暂无促销' }}
            columns={[
              { title: '名称', dataIndex: 'name' },
              { title: '类型', dataIndex: 'type', width: 110, render: (v: string) => <Tag>{v}</Tag> },
              { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag color={v === 'active' ? 'green' : v === 'scheduled' ? 'blue' : 'default'}>{v}</Tag> },
              { title: '周期', key: 'range', width: 200, render: (_: unknown, p: { start_date: string; end_date: string }) => `${p.start_date} ~ ${p.end_date}` },
            ]}
          />
        </ChartCard>
      </div>
      <Space>
        <PermissionGate perm="ops:listing:write">
          <ChangePrice row={row} refetch={refetch} />
        </PermissionGate>
      </Space>
    </Space>
  );
}

function ChangePrice({ row, refetch }: { row: ListingRow; refetch: () => void }) {
  const { message, modal } = App.useApp();
  const [form] = Form.useForm<{ price: number }>();
  return (
    <Button
      onClick={() => {
        form.setFieldsValue({ price: row.price });
        modal.confirm({
          title: `调整售价（${row.currency}）`,
          icon: null,
          content: (
            <Form form={form} layout="vertical" style={{ marginTop: 12 }}>
              <Form.Item name="price" label="新售价" rules={[{ required: true }]}>
                <InputNumber min={0.01} step={0.01} style={{ width: '100%' }} autoFocus />
              </Form.Item>
            </Form>
          ),
          onOk: async () => {
            const { price } = await form.validateFields();
            await api.put(`/api/sales/listings/${row.id}`, { price });
            message.success('售价已更新');
            refetch();
          },
        });
      }}
    >
      调整售价
    </Button>
  );
}
