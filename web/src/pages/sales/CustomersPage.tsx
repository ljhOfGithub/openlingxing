import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { DateOnly, Money } from '../../components/format.tsx';
import { COUNTRIES } from '@shared/marketplaces';

interface CustomerRow {
  id: number;
  store_id: number;
  store_name: string;
  buyer_id: string;
  name: string | null;
  email: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  orders_count: number;
  total_spent: number;
  refunds_count: number;
  feedback_score: number | null;
  first_order_at: string | null;
  last_order_at: string | null;
  is_business: boolean;
  notes: string | null;
  tags: number[];
  avg_order_value: number;
  refund_rate: number;
  orders?: Array<{ id: number; order_no: string; purchase_at: string; status: string; total: number; currency: string; items_summary: string }>;
}

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: '姓名 / 邮箱 / 买家 ID' },
  { name: 'country', label: '国家', type: 'select', options: Object.entries(COUNTRIES).map(([code, c]) => ({ value: code, label: c.name })) },
  { name: 'min_orders', label: '最少订单数', type: 'text', placeholder: '如 2（复购买家）' },
  { name: 'is_business', label: '企业买家', type: 'switch' },
  { name: 'date', label: '最近下单', type: 'dateRange', rangeKeys: ['from', 'to'] },
];

const formFields: FieldDef[] = [
  { name: 'name', label: '姓名', type: 'text' },
  { name: 'email', label: '邮箱', type: 'text' },
  { name: 'is_business', label: '企业买家', type: 'switch' },
  { name: 'notes', label: '备注', type: 'textarea', span: 24 },
];

const columns: ColumnType<CustomerRow>[] = [
  { title: '买家', dataIndex: 'name', width: 200, render: (v: string | null, r: CustomerRow) => (<div><div>{v ?? '-'}{r.is_business ? <Tag color="geekblue" style={{ marginLeft: 4 }}>企业</Tag> : null}</div><div className="muted" style={{ fontSize: 11 }}>{r.email}</div></div>) },
  { title: '店铺', dataIndex: 'store_name', width: 150, ellipsis: true },
  { title: '国家 / 州 / 城市', key: 'loc', width: 200, render: (_: unknown, r: CustomerRow) => [r.country, r.state, r.city].filter(Boolean).join(' / ') || '-' },
  { title: '订单数', dataIndex: 'orders_count', width: 90, align: 'right', sorter: true },
  { title: '累计消费', dataIndex: 'total_spent', width: 120, align: 'right', sorter: true, render: (v: number) => <Money value={v} /> },
  { title: '客单价', dataIndex: 'avg_order_value', width: 100, align: 'right', render: (v: number) => <Money value={v} /> },
  { title: '退款率', dataIndex: 'refund_rate', width: 90, align: 'right', sorter: true, render: (v: number, r: CustomerRow) => <span>{v ? `${v.toFixed(1)}%（${r.refunds_count}）` : '0%'}</span> },
  { title: 'Feedback', dataIndex: 'feedback_score', width: 90, render: (v: number | null) => (v !== null ? <Tag color={v >= 4 ? 'green' : v >= 3 ? 'orange' : 'red'}>{v.toFixed(1)}</Tag> : '-') },
  { title: '首次 / 最近下单', key: 'dates', width: 200, render: (_: unknown, r: CustomerRow) => (<span><DateOnly value={r.first_order_at} /> ~ <DateOnly value={r.last_order_at} /></span>) },
];

export default function CustomersPage() {
  return (
    <ResourcePage<CustomerRow>
      title="客户列表"
      desc="买家维度的订单、消费、退款与 Feedback 统计，识别复购与高价值客户"
      endpoint="/api/sales/customers"
      perm="ops:customer:read"
      writePerm="ops:customer:write"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="-total_spent"
      exportName="customers"
      disableCreate
      stats={(summary) => {
        const s = (summary ?? {}) as { total?: number; buyers?: { n: number; spent: number; repeat: number } };
        return (
          <div className="stat-grid" style={{ marginBottom: 12 }}>
            <Stat label="客户总数" value={s.total ?? 0} />
            <Stat label="有下单客户" value={s.buyers?.n ?? 0} color="#16a34a" />
            <Stat label="复购客户" value={s.buyers?.repeat ?? 0} color="#8b5cf6" tip="下单 2 次及以上" />
            <Stat label="累计消费（CNY）" value={<Money value={s.buyers?.spent} />} color="#f97316" />
          </div>
        );
      }}
      detail={(row) => (
        <div>
          <table className="ant-table ant-table-small" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={{ textAlign: 'left', padding: 6 }}>订单号</th><th style={{ textAlign: 'left', padding: 6 }}>时间</th><th style={{ textAlign: 'left', padding: 6 }}>状态</th><th style={{ textAlign: 'left', padding: 6 }}>商品</th><th style={{ textAlign: 'right', padding: 6 }}>金额</th></tr></thead>
            <tbody>
              {(row.orders ?? []).map((o) => (
                <tr key={o.id}><td style={{ padding: 6 }} className="mono">{o.order_no}</td><td style={{ padding: 6 }}>{o.purchase_at.slice(0, 16).replace('T', ' ')}</td><td style={{ padding: 6 }}>{o.status}</td><td style={{ padding: 6 }}>{o.items_summary}</td><td style={{ padding: 6, textAlign: 'right' }}><Money value={o.total} currency={o.currency} /></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      detailTitle={(row) => `${row.name ?? '买家'} · ${row.store_name}`}
    />
  );
}

function Stat({ label, value, color = '#2563eb', tip }: { label: string; value: React.ReactNode; color?: string; tip?: string }) {
  return (
    <div className="stat-card" title={tip}>
      <div className="accent" style={{ background: color }} />
      <div className="label">{label}</div>
      <div className="value">{value}</div>
    </div>
  );
}
