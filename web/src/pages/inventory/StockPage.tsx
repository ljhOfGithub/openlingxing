import { useState } from 'react';
import { Space, Segmented, Table, Tabs, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useQuery } from '@tanstack/react-query';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { ChartCard, type EChartsOption } from '../../components/ChartCard.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { StatCard } from '../../components/StatCard.tsx';
import { api } from '../../api/client.ts';
import { useListQuery } from '../../api/hooks.ts';
import { MovementsTable } from './MovementsPage.tsx';
import { AGE_BUCKETS, AGE_COLORS, MOVEMENT_TYPES, WAREHOUSE_TYPES, dictOptions } from '@shared/dicts/inventory';

interface StockRow {
  sku_id: number;
  warehouse_id: number;
  sku: string;
  sku_name: string;
  product_name: string;
  spu: string;
  category_name: string | null;
  warehouse_name: string;
  warehouse_code: string;
  warehouse_type: string;
  warehouse_country: string | null;
  available: number;
  reserved: number;
  locked: number;
  damaged: number;
  in_transit: number;
  unit_cost_valued: number;
  value: number;
  age_days: number | null;
  daily_sales: number;
  days_of_cover: number | null;
}

interface FbaRow {
  listing_id: number;
  store_name: string;
  marketplace: string;
  msku: string;
  asin: string;
  title: string;
  sku_id: number;
  sku_name: string;
  fba_available: number;
  fba_inbound: number;
  daily_sales: number;
  days_of_cover: number | null;
}

type Method = 'fifo' | 'moving_avg' | 'month_avg';

export default function StockPage() {
  const [method, setMethod] = useState<Method>('fifo');
  const columns: ColumnType<StockRow>[] = [
    { title: 'SKU', dataIndex: 'sku', width: 170, render: (v: string, r: StockRow) => (<div><span className="mono">{v}</span><div className="muted" style={{ fontSize: 11 }}>{r.sku_name}</div></div>) },
    { title: '分类', dataIndex: 'category_name', width: 100, render: (v: string | null) => v ?? '-' },
    { title: '仓库', dataIndex: 'warehouse_name', width: 170, render: (v: string, r: StockRow) => (<span>{v} <StatusTag dict={WAREHOUSE_TYPES} value={r.warehouse_type} /></span>) },
    { title: '可用', dataIndex: 'available', width: 90, align: 'right', sorter: true, render: (v: number, r: StockRow) => (<span><b>{v}</b>{r.reserved ? <span className="muted"> 占 {r.reserved}</span> : null}</span>) },
    { title: '质检中', dataIndex: 'locked', width: 80, align: 'right', render: (v: number) => (v ? <Tag color="orange">{v}</Tag> : '-') },
    { title: '残次', dataIndex: 'damaged', width: 80, align: 'right', render: (v: number) => (v ? <Tag color="red">{v}</Tag> : '-') },
    { title: '在途', dataIndex: 'in_transit', width: 80, align: 'right', render: (v: number) => (v ? <Tag color="blue">{v}</Tag> : '-') },
    { title: '单位成本', dataIndex: 'unit_cost_valued', width: 100, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
    { title: '货值 (CNY)', dataIndex: 'value', width: 120, align: 'right', render: (v: number) => <Money value={v} /> },
    { title: '库龄', dataIndex: 'age_days', width: 80, align: 'right', render: (v: number | null) => (v === null ? '-' : `${v} 天`) },
    { title: '日均销量', dataIndex: 'daily_sales', width: 90, align: 'right', render: (v: number) => v.toFixed(1) },
    {
      title: '可售天数',
      dataIndex: 'days_of_cover',
      width: 100,
      align: 'right',
      render: (v: number | null) => (v === null ? <span className="muted">无销量</span> : <span style={{ color: v < 15 ? '#dc2626' : v < 30 ? '#f97316' : '#16a34a', fontWeight: 600 }}>{v} 天</span>),
    },
  ];

  return (
    <>
      <ResourcePage<StockRow>
        title="库存查询"
        desc="SKU × 仓库 的实时库存、批次成本与库龄；FBA 库存来自各站点 Listing 日度同步"
        endpoint="/api/inventory/stock"
        perm="supply:stock:read"
        columns={columns}
        defaultSort="-available"
        exportName="stock"
        defaultPageSize={50}
        disableCreate
        disableDelete
        disableEdit
        extraParams={{ cost_method: method }}
        searchFields={[
          { name: 'keyword', label: '关键词', type: 'text', placeholder: 'SKU / 名称 / SPU' },
          { name: 'warehouse_id', label: '仓库', type: 'remoteSelect', remote: { endpoint: '/api/inventory/warehouses/options' } },
          { name: 'warehouse_type', label: '仓库类型', type: 'select', options: dictOptions(WAREHOUSE_TYPES) },
          { name: 'category_id', label: '分类', type: 'remoteSelect', remote: { endpoint: '/api/catalog/categories/options' } },
          { name: 'only_stock', label: '仅显示有库存', type: 'switch' },
        ]}
        toolbar={() => (
          <Space>
            <span className="muted">计价方式</span>
            <Segmented size="small" value={method} options={[{ value: 'fifo', label: '先进先出' }, { value: 'moving_avg', label: '移动加权' }, { value: 'month_avg', label: '月末加权' }]} onChange={(v) => setMethod(v as Method)} />
          </Space>
        )}
        stats={(summary) => {
          const s = (summary ?? {}) as { qty?: number; locked?: number; damaged?: number; value?: number; low?: number };
          return (
            <div className="stat-grid" style={{ marginBottom: 12 }}>
              <StatCard label="可用库存（件）" value={<Num value={s.qty} />} />
              <StatCard label="库存货值 (CNY)" value={<Money value={s.value} compact />} accent="#8b5cf6" />
              <StatCard label="质检中" value={<Num value={s.locked} />} accent="#f97316" />
              <StatCard label="残次" value={<Num value={s.damaged} />} accent="#dc2626" />
              <StatCard label="低库存 SKU×仓" value={<Num value={s.low} />} accent="#ef4444" tip="可售天数 < 15 天" />
            </div>
          );
        }}
        detail={(row) => <StockDetail row={row} />}
        detailTitle={(row) => `${row.sku} · ${row.warehouse_name}`}
        detailWidth={900}
      />
      <div style={{ marginTop: 16 }}>
        <Tabs
          items={[
            { key: 'fba', label: 'FBA 库存（按 Listing）', children: <FbaStock /> },
            { key: 'movements', label: '库存流水', children: <MovementsTable /> },
          ]}
        />
      </div>
    </>
  );
}

function StockDetail({ row }: { row: StockRow }) {
  const q = useQuery({ queryKey: ['stock-detail', row.sku_id, row.warehouse_id], queryFn: () => api.get<{ stock: { available: number; reserved: number; locked: number; damaged: number }; lots: Array<{ id: number; lot_no: string; qty: number; unit_cost: number; received_at: string }>; ages: Array<{ label: string; qty: number }>; movements: Array<{ id: number; occurred_at: string; type: string; qty: number; balance_after: number; remark: string | null }> }>(`/api/inventory/stock/${row.sku_id}/${row.warehouse_id}`) });
  const ages = q.data?.ages ?? [];
  const option: EChartsOption = {
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    series: [{ type: 'pie', radius: ['45%', '70%'], center: ['50%', '50%'], label: { show: false }, data: ages.filter((a) => a.qty > 0).map((a, i) => ({ name: a.label, value: a.qty, itemStyle: { color: AGE_COLORS[AGE_BUCKETS.indexOf(a.label)] } })) }],
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <DescriptionList
        column={4}
        items={[
          { label: '可用 / 占用', value: `${row.available} / ${row.reserved}` },
          { label: '质检中 / 残次', value: `${row.locked} / ${row.damaged}` },
          { label: '在途', value: row.in_transit },
          { label: '日均销量', value: row.daily_sales },
          { label: '可售天数', value: row.days_of_cover === null ? '-' : `${row.days_of_cover} 天` },
          { label: '单位成本', value: <Money value={row.unit_cost_valued} /> },
          { label: '货值', value: <Money value={row.value} /> },
          { label: '库龄', value: row.age_days === null ? '-' : `${row.age_days} 天` },
        ]}
      />
      <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 12 }}>
        <ChartCard title="库龄分布" option={option} height={240} />
        <ChartCard title="成本批次（FIFO）">
          <Table
            size="small"
            rowKey="id"
            style={{ padding: 12 }}
            dataSource={q.data?.lots ?? []}
            loading={q.isLoading}
            pagination={false}
            columns={[
              { title: '批次', dataIndex: 'lot_no', render: (v: string) => <span className="mono">{v}</span> },
              { title: '入库日期', dataIndex: 'received_at', width: 110, render: (v: string) => v.slice(0, 10) },
              { title: '数量', dataIndex: 'qty', width: 90, align: 'right' },
              { title: '单位成本', dataIndex: 'unit_cost', width: 110, align: 'right', render: (v: number) => <Money value={v} /> },
            ]}
          />
        </ChartCard>
      </div>
      <ChartCard title="最近流水">
        <Table
          size="small"
          rowKey="id"
          style={{ padding: 12 }}
          dataSource={q.data?.movements ?? []}
          loading={q.isLoading}
          pagination={{ pageSize: 10, size: 'small' }}
          columns={[
            { title: '时间', dataIndex: 'occurred_at', width: 150, render: (v: string) => <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span> },
            { title: '类型', dataIndex: 'type', width: 110, render: (v: string) => <StatusTag dict={MOVEMENT_TYPES} value={v} /> },
            { title: '数量', dataIndex: 'qty', width: 90, align: 'right', render: (v: number) => <span style={{ color: v > 0 ? '#16a34a' : '#dc2626' }}>{v > 0 ? '+' : ''}{v}</span> },
            { title: '结存', dataIndex: 'balance_after', width: 90, align: 'right' },
            { title: '备注', dataIndex: 'remark', ellipsis: true },
          ]}
        />
      </ChartCard>
    </Space>
  );
}

function FbaStock() {
  const list = useListQuery<FbaRow>('/api/inventory/stock/fba', { defaultPageSize: 50 });
  const s = (Array.isArray(list.query.data) ? undefined : list.query.data?.summary) as { listings?: number; available?: number; inbound?: number; low?: number; out?: number } | undefined;
  return (
    <>
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        <StatCard label="Listing 数" value={s?.listings ?? 0} />
        <StatCard label="FBA 可售" value={<Num value={s?.available} />} accent="#2563eb" />
        <StatCard label="FBA 在途" value={<Num value={s?.inbound} />} accent="#06b6d4" />
        <StatCard label="低库存" value={s?.low ?? 0} accent="#f97316" tip="可售天数 < 15 天" />
        <StatCard label="已断货" value={s?.out ?? 0} accent="#dc2626" />
      </div>
      <Table<FbaRow>
        rowKey="listing_id"
        size="small"
        dataSource={list.items}
        loading={list.isLoading}
        pagination={{ current: list.params.page, pageSize: list.params.pageSize, total: list.total, size: 'small', onChange: (p, ps) => list.setPage(p, ps) }}
        columns={[
          { title: 'Listing', dataIndex: 'title', ellipsis: true, render: (v: string, r: FbaRow) => (<div><div>{v}</div><div className="muted mono" style={{ fontSize: 11 }}>{r.msku} · {r.asin} · {r.store_name}</div></div>) },
          { title: '可售', dataIndex: 'fba_available', width: 90, align: 'right', sorter: true, render: (v: number) => (v <= 0 ? <Tag color="red">断货</Tag> : v) },
          { title: '在途', dataIndex: 'fba_inbound', width: 90, align: 'right', render: (v: number) => v || '-' },
          { title: '日均销量', dataIndex: 'daily_sales', width: 90, align: 'right', render: (v: number) => v.toFixed(1) },
          { title: '可售天数', dataIndex: 'days_of_cover', width: 100, align: 'right', render: (v: number | null) => (v === null ? '-' : <span style={{ color: v < 15 ? '#dc2626' : undefined }}>{v} 天</span>) },
        ]}
      />
    </>
  );
}
