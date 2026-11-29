import { Link, useNavigate } from 'react-router-dom';
import { Card, Col, Progress, Row, Space, Table, Typography } from 'antd';
import { ArrowRightOutlined, ShoppingOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { StatCard } from '../../components/StatCard.tsx';
import { ChartCard, type EChartsOption } from '../../components/ChartCard.tsx';
import { Delta, Money, Num, Pct } from '../../components/format.tsx';
import { useGet } from '../../api/hooks.ts';
import { percentChange } from '@shared/utils';
import { useAuthStore } from '../../stores/auth.ts';

interface Overview {
  from: string;
  to: string;
  totals: {
    units: number;
    sales_cny: number;
    ad_cny: number;
    ad_sales_cny: number;
    sessions: number;
    orders: number;
    refunds: number;
  };
  previous: {
    units: number;
    sales_cny: number;
    ad_cny: number;
    ad_sales_cny: number;
    sessions: number;
  };
  daily: Array<{
    date: string;
    units: number;
    sales_cny: number;
    ad_cny: number;
    sessions: number;
  }>;
  by_store: Array<{
    store_id: number;
    name: string;
    marketplace: string;
    currency: string;
    units: number;
    sales_cny: number;
    ad_cny: number;
    ad_sales_cny: number;
    sales: number;
  }>;
  top_listings: Array<{
    listing_id: number;
    title: string;
    msku: string;
    asin: string;
    store_id: number;
    units: number;
    sales_cny: number;
    sales: number;
    currency: string;
  }>;
}

const QUICK: Array<{ to: string; label: string; desc: string; perm: string }> =
  [
    {
      to: '/sales/orders',
      label: '订单管理',
      desc: 'FBA / 自发货 / 多平台订单',
      perm: 'ops:order:read',
    },
    {
      to: '/sales/listings',
      label: 'Listing',
      desc: '价格、评分、库存与负责人',
      perm: 'ops:listing:read',
    },
    {
      to: '/supply/replenishment',
      label: '补货建议',
      desc: 'FBA / 海外仓 / 本地仓',
      perm: 'supply:replenishment:read',
    },
    {
      to: '/purchase/orders',
      label: '采购单',
      desc: '采购、收货与请款',
      perm: 'supply:purchase_order:read',
    },
    {
      to: '/ads/dashboard',
      label: '广告仪表盘',
      desc: '花费、ACOS 与投放结构',
      perm: 'ads:dashboard:read',
    },
    {
      to: '/finance/profit',
      label: '利润报表',
      desc: '订单级利润与费用',
      perm: 'finance:profit:read',
    },
    {
      to: '/stats/products',
      label: '产品表现',
      desc: '流量、销量、广告联动',
      perm: 'stats:product_performance:read',
    },
    {
      to: '/cs/messages',
      label: '邮件中心',
      desc: '站内信与买家邮件',
      perm: 'cs:message:read',
    },
  ];

export default function DashboardPage() {
  const navigate = useNavigate();
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const ov = useGet<Overview>('/api/sales/overview');
  const fbm = useGet<Record<string, { count: number; total: number }>>(
    '/api/sales/orders/fbm-summary',
  );
  const approvals = useGet<{ pendingMine: number; pendingAll: number }>(
    '/api/system/approvals/summary',
  );
  const profit = useGet<{ summary: { profit: number; margin: number } }>(
    '/api/finance/profit',
    { from: ov.data?.from, to: ov.data?.to },
    hasPerm('finance:profit:read') && !!ov.data,
  );
  const warnings = useGet<{ total: number }>(
    '/api/warnings/events',
    { status: 'open', pageSize: 1 },
    hasPerm('system:warning_event:read'),
  );
  const listings = useGet<{
    summary: {
      total: number;
      active: number;
      suppressed: number;
      hijacked: number;
      low_stock: number;
    };
  }>('/api/sales/listings', { pageSize: 1 });
  const d = ov.data;
  const delta = (cur?: number, prev?: number) => (
    <Delta
      value={
        cur !== undefined && prev !== undefined
          ? percentChange(cur, prev)
          : null
      }
    />
  );
  const acos = d?.totals.ad_sales_cny
    ? d.totals.ad_cny / d.totals.ad_sales_cny
    : null;
  const prevAcos = d?.previous.ad_sales_cny
    ? d.previous.ad_cny / d.previous.ad_sales_cny
    : null;
  const cvr = d?.totals.sessions ? d.totals.units / d.totals.sessions : null;

  const trend: EChartsOption = {
    tooltip: { trigger: 'axis' },
    legend: { data: ['销售额', '广告花费', '销量'] },
    xAxis: {
      type: 'category',
      data: d?.daily.map((x) => x.date.slice(5)) ?? [],
      boundaryGap: false,
    },
    yAxis: [
      { type: 'value', splitLine: { lineStyle: { color: '#eef1f6' } } },
      { type: 'value', name: '销量', splitLine: { show: false } },
    ],
    series: [
      {
        name: '销售额',
        type: 'line',
        smooth: true,
        data: d?.daily.map((x) => x.sales_cny),
        areaStyle: { opacity: 0.1 },
      },
      {
        name: '广告花费',
        type: 'line',
        smooth: true,
        data: d?.daily.map((x) => x.ad_cny),
      },
      {
        name: '销量',
        type: 'bar',
        yAxisIndex: 1,
        data: d?.daily.map((x) => x.units),
        itemStyle: { color: '#cbd5e1' },
        barMaxWidth: 10,
      },
    ],
  };
  const storeChart: EChartsOption = {
    tooltip: { trigger: 'axis' },
    legend: { data: ['销售额', '广告销售额'] },
    grid: { left: 8, right: 12, top: 36, bottom: 8, containLabel: true },
    xAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef1f6' } } },
    yAxis: { type: 'category', data: d?.by_store.map((s) => s.name).reverse() },
    series: [
      {
        name: '销售额',
        type: 'bar',
        data: d?.by_store.map((s) => Math.round(s.sales_cny)).reverse(),
        barMaxWidth: 14,
      },
      {
        name: '广告销售额',
        type: 'bar',
        data: d?.by_store.map((s) => Math.round(s.ad_sales_cny)).reverse(),
        barMaxWidth: 14,
        itemStyle: { color: '#f97316' },
      },
    ],
  };

  return (
    <PageContainer
      title="经营看板"
      desc={`${d?.from ?? ''} ~ ${d?.to ?? ''} · 数据随店铺筛选联动`}
    >
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        <StatCard
          label="销售额（折合人民币）"
          value={<Money value={d?.totals.sales_cny} compact />}
          delta={delta(d?.totals.sales_cny, d?.previous.sales_cny)}
          tip="各店铺原币销售额按当前汇率折算为人民币"
        />
        <StatCard
          label="销量"
          value={<Num value={d?.totals.units} />}
          delta={delta(d?.totals.units, d?.previous.units)}
          accent="#10b981"
        />
        <StatCard
          label="广告花费（折合人民币）"
          value={<Money value={d?.totals.ad_cny} compact />}
          delta={delta(d?.totals.ad_cny, d?.previous.ad_cny)}
          accent="#f97316"
        />
        <StatCard
          label="ACOS"
          value={<Pct value={acos} />}
          delta={delta(acos ?? undefined, prevAcos ?? undefined)}
          accent="#8b5cf6"
          tip="广告花费 / 广告销售额；环比上升为变差"
        />
        <StatCard
          label="转化率"
          value={<Pct value={cvr} />}
          sub={
            <span>
              {' '}
              Sessions <Num value={d?.totals.sessions} />
            </span>
          }
          accent="#06b6d4"
        />
        <StatCard
          label="退款件数"
          value={<Num value={d?.totals.refunds} />}
          sub={
            <span>
              退款率{' '}
              <Pct
                value={
                  d ? d.totals.refunds / Math.max(1, d.totals.units) : null
                }
              />
            </span>
          }
          accent="#ef4444"
        />
      </div>
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        {hasPerm('finance:profit:read') && (
          <StatCard
            label="近30天利润（CNY）"
            value={<Money value={profit.data?.summary.profit} />}
            sub={
              <span>
                利润率 <Pct value={profit.data?.summary.margin} />
              </span>
            }
          />
        )}{' '}
        {hasPerm('system:warning_event:read') && (
          <StatCard
            label="待处理经营预警"
            value={<Num value={warnings.data?.total} />}
            onClick={() => navigate('/warnings/events')}
          />
        )}
      </div>
      <Row gutter={12}>
        <Col xs={24} lg={16}>
          <ChartCard
            title="销售趋势（近 30 天，折合人民币）"
            option={trend}
            height={300}
            loading={ov.isLoading}
          />
        </Col>
        <Col xs={24} lg={8}>
          <ChartCard
            title="店铺销售额 vs 广告销售额（CNY）"
            option={storeChart}
            height={300}
            loading={ov.isLoading}
          />
        </Col>
      </Row>
      <Row gutter={12} style={{ marginTop: 12 }}>
        <Col xs={24} lg={16}>
          <Card
            size="small"
            title="热销 Top 10（按销售额，CNY）"
            styles={{ body: { padding: 0 } }}
            extra={
              <Link to="/sales/listings">
                全部 Listing <ArrowRightOutlined />
              </Link>
            }
          >
            <Table
              rowKey="listing_id"
              size="small"
              dataSource={d?.top_listings ?? []}
              loading={ov.isLoading}
              pagination={false}
              onRow={(r) => ({
                onClick: () =>
                  navigate(
                    `/sales/listings?keyword=${encodeURIComponent(r.msku)}`,
                  ),
                style: { cursor: 'pointer' },
              })}
              columns={[
                {
                  title: '#',
                  key: 'rank',
                  width: 40,
                  render: (_: unknown, __: unknown, i: number) => i + 1,
                },
                {
                  title: 'Listing',
                  dataIndex: 'title',
                  ellipsis: true,
                  render: (v: string, r: Overview['top_listings'][number]) => (
                    <div>
                      <div>{v}</div>
                      <div className="muted mono" style={{ fontSize: 11 }}>
                        {r.msku} · {r.asin}
                      </div>
                    </div>
                  ),
                },
                {
                  title: '销量',
                  dataIndex: 'units',
                  width: 70,
                  align: 'right',
                },
                {
                  title: '销售额（CNY）',
                  dataIndex: 'sales_cny',
                  width: 110,
                  align: 'right',
                  render: (v: number) => <Money value={v} compact />,
                },
                {
                  title: '占比',
                  key: 'share',
                  width: 140,
                  render: (_: unknown, r: Overview['top_listings'][number]) => (
                    <Progress
                      percent={Math.round(
                        (r.sales_cny /
                          Math.max(1, d?.top_listings[0]?.sales_cny ?? 1)) *
                          100,
                      )}
                      size="small"
                      showInfo={false}
                      strokeColor="#2563eb"
                    />
                  ),
                },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card
            size="small"
            title="待办与提醒"
            styles={{ body: { padding: 12 } }}
          >
            <Space direction="vertical" style={{ width: '100%' }} size={10}>
              <Todo
                to="/approvals"
                label="待我审批"
                value={approvals.data?.pendingMine ?? 0}
                extra={`全部 ${approvals.data?.pendingAll ?? 0}`}
                color="#f97316"
              />
              <Todo
                to="/sales/fbm-orders"
                label="待发货 / 待物流下单"
                value={
                  (fbm.data?.awaiting_shipment?.count ?? 0) +
                  (fbm.data?.awaiting_logistics?.count ?? 0)
                }
                extra={`待打单 ${fbm.data?.awaiting_label?.count ?? 0}`}
                color="#2563eb"
              />
              <Todo
                to="/sales/listings?hijacked=1"
                label="被跟卖 Listing"
                value={listings.data?.summary.hijacked ?? 0}
                color="#dc2626"
              />
              <Todo
                to="/sales/listings?status=suppressed"
                label="被抑制 Listing"
                value={listings.data?.summary.suppressed ?? 0}
                color="#ef4444"
              />
              <Todo
                to="/supply/replenishment"
                label="低库存 / 需补货"
                value={listings.data?.summary.low_stock ?? 0}
                color="#f59e0b"
              />
            </Space>
          </Card>
        </Col>
      </Row>
      <Card size="small" title="快捷入口" style={{ marginTop: 12 }}>
        <Row gutter={[12, 12]}>
          {QUICK.filter((q) => hasPerm(q.perm)).map((q) => (
            <Col key={q.to} xs={12} md={8} lg={6}>
              <div
                className="quick-card"
                onClick={() => navigate(q.to)}
                style={{
                  border: '1px solid #eef1f6',
                  borderRadius: 8,
                  padding: '12px 14px',
                  cursor: 'pointer',
                  background: '#fff',
                }}
              >
                <Space>
                  <ShoppingOutlined style={{ color: '#2563eb' }} />
                  <div>
                    <div style={{ fontWeight: 600 }}>{q.label}</div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {q.desc}
                    </div>
                  </div>
                </Space>
              </div>
            </Col>
          ))}
        </Row>
      </Card>
      {(d?.by_store.length ?? 0) === 0 && !ov.isLoading && (
        <Typography.Text type="secondary">
          暂无销售数据，请先在「多平台 → 平台与店铺」授权店铺并同步。
        </Typography.Text>
      )}
    </PageContainer>
  );
}

function Todo({
  to,
  label,
  value,
  extra,
  color,
}: {
  to: string;
  label: string;
  value: number;
  extra?: string;
  color: string;
}) {
  const navigate = useNavigate();
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        cursor: 'pointer',
      }}
      onClick={() => navigate(to)}
    >
      <Space>
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            background: color,
            display: 'inline-block',
          }}
        />
        <span>{label}</span>
      </Space>
      <Space size={6}>
        {extra && <span className="muted">{extra}</span>}
        <b style={{ color: value ? color : '#94a3b8', fontSize: 16 }}>
          {value}
        </b>
      </Space>
    </div>
  );
}
