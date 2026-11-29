import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Segmented, Space, Table, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { PageContainer } from '../../components/PageContainer.tsx';
import { ChartCard, type EChartsOption } from '../../components/ChartCard.tsx';
import { Money, Num } from '../../components/format.tsx';
import { StatCard } from '../../components/StatCard.tsx';
import { useListQuery } from '../../api/hooks.ts';
import { AGE_BUCKETS, AGE_COLORS } from '@shared/dicts/inventory';

type GroupBy = 'warehouse' | 'type' | 'category' | 'sku';
type Method = 'fifo' | 'moving_avg' | 'month_avg';

interface ReportRow {
  key: string | number;
  name: string;
  sku?: string;
  sku_name?: string;
  category?: string;
  country?: string;
  qty: number;
  value: number;
  skus: number;
  daily_sales: number;
  turnover_days: number | null;
  ages: Record<string, number>;
  fba_available?: number;
  fba_inbound?: number;
  unit_cost?: number;
  age_days?: number | null;
}

/** 库存报表：按 仓库 / 仓库类型 / 分类 / SKU 汇总数量、货值（三种计价）、库龄与周转 */
export default function InventoryReportPage() {
  const [groupBy, setGroupBy] = useState<GroupBy>('warehouse');
  const [method, setMethod] = useState<Method>('fifo');
  const [keyword, setKeyword] = useState('');
  const list = useListQuery<ReportRow>('/api/inventory/report', { extraParams: { group_by: groupBy, cost_method: method, keyword } });
  const navigate = useNavigate();
  const data = list.query.data as unknown as { rows?: ReportRow[]; totals?: { qty: number; value: number; skus: number; fba_qty: number; fba_inbound: number; aged_90: number; aged_365: number } } | undefined;
  const rows = data?.rows ?? [];
  const totals = data?.totals;

  const valueChart: EChartsOption = {
    tooltip: { trigger: 'axis', valueFormatter: (v) => `¥${Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}` },
    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
    xAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef1f6' } } },
    yAxis: { type: 'category', data: rows.slice(0, 15).map((r) => r.sku ?? r.name).reverse() },
    series: [{ type: 'bar', data: rows.slice(0, 15).map((r) => Math.round(r.value)).reverse(), barMaxWidth: 16, itemStyle: { color: '#2563eb' } }],
  };
  const ageChart: EChartsOption = {
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    series: [{ type: 'pie', radius: ['42%', '70%'], label: { show: false }, data: AGE_BUCKETS.map((label, i) => ({ name: label, value: rows.reduce((a, r) => a + (r.ages[label] ?? 0), 0), itemStyle: { color: AGE_COLORS[i] } })).filter((d) => d.value > 0) }],
  };

  const columns: ColumnType<ReportRow>[] = [
    groupBy === 'sku'
      ? { title: 'SKU', dataIndex: 'sku', width: 170, fixed: 'left' as const, render: (v: string, r: ReportRow) => (<div><span className="mono">{v}</span><div className="muted" style={{ fontSize: 11 }}>{r.sku_name} · {r.category}</div></div>) }
      : { title: { warehouse: '仓库', type: '仓库类型', category: '分类' }[groupBy] ?? '名称', dataIndex: 'name', width: 180, fixed: 'left' as const, render: (v: string, r: ReportRow) => (groupBy === 'type' ? <Tag>{v}</Tag> : <span>{v}{r.country ? <span className="muted"> · {r.country}</span> : null}</span>) },
    { title: 'SKU 数', dataIndex: 'skus', width: 80, align: 'right' },
    { title: '数量', dataIndex: 'qty', width: 100, align: 'right', sorter: true, render: (v: number) => <Num value={v} /> },
    ...(groupBy === 'sku' ? [
      { title: 'FBA 可售', dataIndex: 'fba_available', width: 100, align: 'right' as const, render: (v: number | undefined) => <Num value={v} /> },
      { title: 'FBA 在途', dataIndex: 'fba_inbound', width: 100, align: 'right' as const, render: (v: number | undefined) => <Num value={v} /> },
      { title: '单位成本', dataIndex: 'unit_cost', width: 100, align: 'right' as const, render: (v: number | undefined) => <Money value={v} /> },
    ] : []),
    { title: '货值 (CNY)', dataIndex: 'value', width: 130, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
    ...AGE_BUCKETS.map((label) => ({ title: label, key: label, width: 90, align: 'right' as const, render: (_: unknown, r: ReportRow) => { const q = r.ages[label] ?? 0; return q ? (label === '365天以上' || label === '181-365天' ? <span style={{ color: '#dc2626' }}>{q}</span> : label === '91-180天' ? <span style={{ color: '#f97316' }}>{q}</span> : q) : '-'; } })),
    { title: '日均销量', dataIndex: 'daily_sales', width: 90, align: 'right', render: (v: number) => v.toFixed(1) },
    { title: '周转天数', dataIndex: 'turnover_days', width: 90, align: 'right', sorter: true, render: (v: number | null) => (v === null ? '-' : <span style={{ color: v > 90 ? '#dc2626' : v > 60 ? '#f97316' : undefined }}>{v} 天</span>) },
    ...(groupBy === 'sku' ? [{ title: '库龄', dataIndex: 'age_days', width: 80, align: 'right' as const, render: (v: number | null) => (v === null ? '-' : `${v} 天`) }] : []),
  ];

  return (
    <PageContainer title="库存报表" desc="本地仓 / 海外仓库存的数量、货值、库龄与周转；FBA 库存在 SKU 维度展示。计价方式影响货值与单位成本">
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        <StatCard label="在库数量（本地/海外）" value={<Num value={totals?.qty} />} />
        <StatCard label="库存货值 (CNY)" value={<Money value={totals?.value} compact />} accent="#8b5cf6" />
        <StatCard label="在库 SKU" value={<Num value={totals?.skus} />} accent="#06b6d4" />
        <StatCard label="库龄 > 90 天" value={<Num value={totals?.aged_90} />} accent="#f97316" />
        <StatCard label="库龄 > 365 天" value={<Num value={totals?.aged_365} />} accent="#dc2626" />
        <StatCard label="FBA 可售 / 在途" value={<span><Num value={totals?.fba_qty} /> / <Num value={totals?.fba_inbound} /></span>} accent="#2563eb" />
      </div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Segmented size="small" value={groupBy} options={[{ value: 'warehouse', label: '按仓库' }, { value: 'type', label: '按仓库类型' }, { value: 'category', label: '按分类' }, { value: 'sku', label: '按 SKU' }]} onChange={(v) => setGroupBy(v as GroupBy)} />
        <Segmented size="small" value={method} options={[{ value: 'fifo', label: '先进先出' }, { value: 'moving_avg', label: '移动加权' }, { value: 'month_avg', label: '月末加权' }]} onChange={(v) => setMethod(v as Method)} />
        <Link to="/inventory/stock"><Button size="small">查看明细库存</Button></Link>
      </Space>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 12, marginBottom: 12 }}>
        <ChartCard title="货值 Top（CNY）" option={valueChart} height={300} loading={list.isLoading} />
        <ChartCard title="库龄结构" option={ageChart} height={300} loading={list.isLoading} />
      </div>
      <Table<ReportRow>
        rowKey="key"
        size="small"
        dataSource={rows}
        loading={list.isLoading}
        pagination={{ pageSize: 50, size: 'small', showTotal: (t) => `共 ${t} 行` }}
        scroll={{ x: 'max-content' }}
        columns={columns}
        onRow={(r) => ({ onClick: () => (groupBy === 'sku' ? navigate(`/inventory/stock?keyword=${encodeURIComponent(r.sku ?? '')}`) : undefined), style: groupBy === 'sku' ? { cursor: 'pointer' } : undefined })}
      />
    </PageContainer>
  );
}
