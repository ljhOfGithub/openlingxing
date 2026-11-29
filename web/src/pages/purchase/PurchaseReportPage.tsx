import { useState } from 'react';
import { useListQuery, useOptions } from '../../api/hooks.ts';
import { PageContainer } from '../../components/PageContainer.tsx';
import { ChartCard, type EChartsOption } from '../../components/ChartCard.tsx';
import { StatCard } from '../../components/StatCard.tsx';
import { Money, Num } from '../../components/format.tsx';
import { Button, Segmented, Space, Table, Tag } from 'antd';
import { downloadFile } from '../../api/client.ts';

interface ReportRow { key: string | number; label: string; orders: number; qty: number; received: number; fulfillment_rate: number; quality_rate: number | null; on_time_rate: number | null; amount: number; avg_price: number }
type GroupBy = 'supplier' | 'sku' | 'month' | 'buyer';

export default function PurchaseReportPage() {
  const [groupBy, setGroupBy] = useState<GroupBy>('supplier');
  const [range, setRange] = useState('month');
  const today = new Date().toISOString().slice(0, 10);
  const from = range === 'month' ? today.slice(0, 8) + '01' : range === 'quarter' ? `${today.slice(0, 7)}-01`.slice(0, 7) + '-01' : today.slice(0, 4) + '-01-01';
  const [fromDate, setFromDate] = useState(from);
  const [supplierId, setSupplierId] = useState<number | undefined>();
  const suppliers = useOptions<{ id: number; name: string }>('/api/purchase/suppliers/options');
  const q = useListQuery<ReportRow>('/api/purchase/report', { extraParams: { group_by: groupBy, from: fromDate, to: today, supplier_id: supplierId } });
  const data = q.query.data as unknown as { rows?: ReportRow[]; months?: Array<{ month: string; amount: number; qty: number }>; totals?: { amount: number; qty: number; orders: number; suppliers: number; payable: number; overdue: number } } | undefined;
  const rows = data?.rows ?? [];
  const trend: EChartsOption = { tooltip: { trigger: 'axis' }, legend: { data: ['采购金额 (CNY)', '采购数量'] }, xAxis: { type: 'category', data: data?.months?.map((m) => m.month) ?? [] }, yAxis: [{ type: 'value', splitLine: { lineStyle: { color: '#eef1f6' } } }, { type: 'value', name: '数量', splitLine: { show: false } }], series: [{ name: '采购金额 (CNY)', type: 'bar', data: data?.months?.map((m) => Math.round(m.amount)) ?? [], barMaxWidth: 36 }, { name: '采购数量', type: 'line', yAxisIndex: 1, data: data?.months?.map((m) => m.qty) ?? [], smooth: true }] };
  const t = data?.totals;
  return (
    <PageContainer title="采购报表" desc="按供应商 / SKU / 月份 / 采购员分析采购金额、到货率、合格率与按时到货率" extra={<Space><Segmented size="small" value={range} options={[{ value: 'month', label: '本月' }, { value: 'quarter', label: '本季' }, { value: 'year', label: '本年' }]} onChange={(v) => { setRange(String(v)); setFromDate(String(v) === 'month' ? today.slice(0, 8) + '01' : String(v) === 'quarter' ? today.slice(0, 5) + '01-01' : today.slice(0, 4) + '-01-01'); }} /><Button size="small" onClick={() => void downloadFile('/api/purchase/report', `采购报表-${today}.csv`, { group_by: groupBy, from: fromDate, to: today, supplier_id: supplierId, export: '1' })}>导出</Button></Space>}>
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        <StatCard label="采购金额 (CNY)" value={<Money value={t?.amount} compact />} />
        <StatCard label="采购数量" value={<Num value={t?.qty} />} accent="#10b981" />
        <StatCard label="采购单数" value={t?.orders ?? 0} accent="#06b6d4" />
        <StatCard label="供应商数" value={t?.suppliers ?? 0} accent="#8b5cf6" />
        <StatCard label="应付款 (CNY)" value={<Money value={t?.payable} compact />} accent="#f97316" />
        <StatCard label="超期未到货单" value={t?.overdue ?? 0} accent="#dc2626" />
      </div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Segmented size="small" value={groupBy} options={[{ value: 'supplier', label: '按供应商' }, { value: 'sku', label: '按 SKU' }, { value: 'month', label: '按月份' }, { value: 'buyer', label: '按采购员' }]} onChange={(v) => setGroupBy(v as GroupBy)} />
        <span className="muted">起算日期</span>
        <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} style={{ height: 26, borderRadius: 6, border: '1px solid #d9d9d9' }} />
        <select value={supplierId ?? ''} onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : undefined)} style={{ height: 26, borderRadius: 6, border: '1px solid #d9d9d9' }}>
          <option value="">全部供应商</option>
          {suppliers.options.map((o) => (<option key={o.value} value={o.value}>{String(o.label)}</option>))}
        </select>
      </Space>
      <ChartCard title="采购金额 / 数量趋势" option={trend} height={260} loading={q.isLoading} style={{ marginBottom: 12 }} />
      <Table<ReportRow> rowKey="key" size="small" dataSource={rows} loading={q.isLoading} pagination={{ pageSize: 50, size: 'small' }} columns={[
        { title: { supplier: '供应商', sku: 'SKU', month: '月份', buyer: '采购员' }[groupBy] ?? '', dataIndex: 'label', fixed: 'left' as const, render: (v: string) => (groupBy === 'sku' ? <span className="mono">{v}</span> : v) },
        { title: '采购单数', dataIndex: 'orders', width: 90, align: 'right' },
        { title: '采购数量', dataIndex: 'qty', width: 100, align: 'right', render: (v: number) => <Num value={v} /> },
        { title: '到货数量', dataIndex: 'received', width: 100, align: 'right', render: (v: number) => <Num value={v} /> },
        { title: '到货率', dataIndex: 'fulfillment_rate', width: 90, align: 'right', render: (v: number) => <Tag color={v >= 95 ? 'green' : v >= 80 ? 'orange' : 'red'}>{v}%</Tag> },
        { title: '合格率', dataIndex: 'quality_rate', width: 90, align: 'right', render: (v: number | null) => (v === null ? '-' : `${v}%`) },
        { title: '按时到货率', dataIndex: 'on_time_rate', width: 100, align: 'right', render: (v: number | null) => (v === null ? '-' : `${v}%`) },
        { title: '采购金额 (CNY)', dataIndex: 'amount', width: 130, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
        { title: '均价', dataIndex: 'avg_price', width: 100, align: 'right', render: (v: number) => <Money value={v} /> },
      ]} />
    </PageContainer>
  );
}
