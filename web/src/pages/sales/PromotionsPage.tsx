import { Progress, Space, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { DateOnly, Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { api } from '../../api/client.ts';
import { PROMO_STATUS, PROMO_TYPES, dictOptions } from '@shared/dicts/sales';

interface PromoRow {
  id: number;
  store_id: number;
  store_name: string;
  listing_id: number | null;
  msku: string | null;
  asin: string | null;
  listing_title: string | null;
  type: string;
  name: string;
  start_date: string;
  end_date: string;
  discount_type: string;
  discount_value: number;
  claim_count: number;
  budget: number | null;
  status: string;
  sales_amount: number;
  currency: string;
  notes: string | null;
}

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: '名称 / MSKU / ASIN' },
  { name: 'status', label: '状态', type: 'select', options: dictOptions(PROMO_STATUS) },
  { name: 'type', label: '类型', type: 'select', options: dictOptions(PROMO_TYPES) },
  { name: 'date', label: '活动日期', type: 'dateRange', rangeKeys: ['from', 'to'] },
];

const formFields: FieldDef[] = [
  { name: 'store_id', label: '店铺', type: 'remoteSelect', remote: { endpoint: '/api/system/stores/options' }, required: true },
  { name: 'listing_id', label: 'Listing', type: 'remoteSelect', remote: { endpoint: '/api/sales/listings/options', labelKey: ['msku', 'title'], search: true } },
  { name: 'type', label: '促销类型', type: 'select', options: dictOptions(PROMO_TYPES), required: true },
  { name: 'name', label: '活动名称', type: 'text', required: true },
  { name: 'start_date', label: '开始日期', type: 'date', required: true },
  { name: 'end_date', label: '结束日期', type: 'date', required: true },
  { name: 'discount_type', label: '折扣方式', type: 'select', options: [{ value: 'percent', label: '百分比 (%)' }, { value: 'amount', label: '固定金额' }] },
  { name: 'discount_value', label: '折扣值', type: 'number', min: 0, precision: 2 },
  { name: 'budget', label: '预算', type: 'number', min: 0, precision: 2, help: '仅秒杀类活动需要' },
  { name: 'notes', label: '备注', type: 'textarea', span: 24 },
];

const columns: ColumnType<PromoRow>[] = [
  { title: '活动', dataIndex: 'name', render: (v: string, r: PromoRow) => (<div><div>{v}</div><div className="muted" style={{ fontSize: 11 }}>{r.store_name} · <span className="mono">{r.msku ?? r.asin ?? '-'}</span></div></div>) },
  { title: '类型', dataIndex: 'type', width: 120, render: (v: string) => <StatusTag dict={PROMO_TYPES} value={v} /> },
  { title: '折扣', key: 'discount', width: 100, render: (_: unknown, r: PromoRow) => (r.discount_type === 'percent' ? `${r.discount_value}%` : `${r.discount_value} ${r.currency}`) },
  { title: '周期', key: 'range', width: 200, render: (_: unknown, r: PromoRow) => (<span><DateOnly value={r.start_date} /> ~ <DateOnly value={r.end_date} /></span>) },
  { title: '领取', dataIndex: 'claim_count', width: 80, align: 'right', sorter: true },
  { title: '销售额', dataIndex: 'sales_amount', width: 120, align: 'right', sorter: true, render: (v: number, r: PromoRow) => <Money value={v} currency={r.currency} /> },
  {
    title: '预算使用',
    key: 'budget',
    width: 160,
    render: (_: unknown, r: PromoRow) => {
      if (!r.budget) return '-';
      const pct = Math.min(100, Math.round((r.sales_amount / r.budget) * 100));
      return <Progress percent={pct} size="small" strokeColor={pct > 90 ? '#f97316' : '#2563eb'} format={(p) => `${p}% · ${r.budget}`} />;
    },
  },
  { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <StatusTag dict={PROMO_STATUS} value={v} /> },
];

export default function PromotionsPage() {
  return (
    <ResourcePage<PromoRow>
      title="促销活动"
      desc="秒杀 / 优惠券 / 促销码 / Prime 专享折扣 / 买一赠一；跟踪预算与领取效果"
      endpoint="/api/sales/promotions"
      perm="ops:promotion:read"
      writePerm="ops:promotion:write"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="-start_date"
      exportName="promotions"
      rowActions={(row, ctx) => [
        ...(row.status === 'active' || row.status === 'scheduled' ? [{ label: '取消活动', danger: true, perm: 'ops:promotion:write', confirm: `取消「${row.name}」？`, onClick: async () => { await api.post(`/api/sales/promotions/${row.id}/cancel`); ctx.refetch(); } }] : []),
      ]}
      stats={(summary) => {
        const s = (summary ?? {}) as { total?: number; active?: number; scheduled?: number; sales?: number };
        return (
          <Space style={{ marginBottom: 10 }} wrap>
            <Tag>活动 <b>{s.total ?? 0}</b></Tag>
            <Tag color="green">进行中 <b>{s.active ?? 0}</b></Tag>
            <Tag color="blue">未开始 <b>{s.scheduled ?? 0}</b></Tag>
            <Tag color="orange">促销销售额 <b><Money value={s.sales} /></b></Tag>
          </Space>
        );
      }}
    />
  );
}
