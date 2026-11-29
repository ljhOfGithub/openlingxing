import { useState } from 'react';
import { App, Button, Card, Input, Space, Table, Tag, Timeline } from 'antd';
import { SearchOutlined, SyncOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { PageContainer } from '../../components/PageContainer.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateTime, Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { useListQuery } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { FL_STATUS, TRACK_STATUS } from '@shared/dicts/logistics';

/** 物流轨迹查询：跟踪号 / 头程单号；演示连接器为无轨迹的单号生成时间线 */
export default function TrackingPage() {
  const { message } = App.useApp();
  const [no, setNo] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['tracking', query],
    queryFn: () =>
      api.get<{
        tracking_no: string;
        type: string;
        first_leg: {
          order_no: string;
          status: string;
          carrier_name: string;
          channel_name: string;
          chargeable_weight_kg: number;
          estimated_cost: number;
          actual_cost: number;
        } | null;
        order: {
          id: number;
          order_no: string;
          status: string;
          store_name: string;
        } | null;
        events: Array<{
          id: number;
          occurred_at: string;
          location: string | null;
          status: string;
          description: string | null;
        }>;
        latest: { status: string } | null;
      }>(`/api/logistics/tracking/${encodeURIComponent(query!)}`),
    enabled: !!query,
  });
  const inflight = useListQuery<{
    id: number;
    order_no: string;
    tracking_no: string | null;
    carrier_name: string;
    channel_name: string;
    status: string;
    chargeable_weight_kg: number;
  }>('/api/logistics/first-leg-orders', {
    defaultPageSize: 10,
    extraParams: { status: 'in_transit' },
  });
  const sync = async () => {
    const res = await api.post<{ updated: number; message: string }>(
      '/api/logistics/tracking/sync',
      {},
    );
    message.success(res.message);
    inflight.refetch();
    if (query) q.refetch();
  };
  const d = q.data;
  return (
    <PageContainer
      title="物流轨迹"
      desc="按跟踪号查询头程单 / 订单轨迹；「同步轨迹」为所有运输中的包裹推进最新节点（演示连接器）"
      extra={
        <Button icon={<SyncOutlined />} onClick={() => void sync()}>
          同步轨迹
        </Button>
      }
    >
      <Space.Compact style={{ width: 480, marginBottom: 12 }}>
        <Input
          size="large"
          prefix={<SearchOutlined />}
          placeholder="输入跟踪号，如 SEA12345678 / FBA15000137US"
          value={no}
          onChange={(e) => setNo(e.target.value)}
          onPressEnter={() => setNo(no.trim())}
        />
        <Button size="large" type="primary" onClick={() => setNo(no.trim())}>
          查询
        </Button>
      </Space.Compact>
      {query && (
        <div
          style={{ display: 'grid', gridTemplateColumns: '360px 1fr', gap: 16 }}
        >
          <Card size="small" title={`跟踪号 ${query}`} loading={q.isLoading}>
            {q.isError ? (
              <span className="muted">未找到该跟踪号</span>
            ) : d?.type === 'unknown' ? (
              <span className="muted">系统内没有该单号，以下为演示轨迹</span>
            ) : null}
            {d?.first_leg && (
              <DescriptionList
                column={1}
                items={[
                  { label: '头程单', value: d.first_leg.order_no },
                  {
                    label: '状态',
                    value: (
                      <StatusTag dict={FL_STATUS} value={d.first_leg.status} />
                    ),
                  },
                  {
                    label: '物流商 / 渠道',
                    value: `${d.first_leg.carrier_name} / ${d.first_leg.channel_name}`,
                  },
                  {
                    label: '计费重',
                    value: `${d.first_leg.chargeable_weight_kg} kg`,
                  },
                  {
                    label: '预估 / 实际',
                    value: (
                      <span>
                        <Money value={d.first_leg.estimated_cost} /> /{' '}
                        <Money value={d.first_leg.actual_cost} />
                      </span>
                    ),
                  },
                ]}
              />
            )}
            {d?.order && (
              <DescriptionList
                column={1}
                items={[
                  {
                    label: '订单',
                    value: (
                      <Link to={`/sales/orders?keyword=${d.order.order_no}`}>
                        {d.order.order_no}
                      </Link>
                    ),
                  },
                  { label: '店铺', value: d.order.store_name },
                  { label: '状态', value: d.order.status },
                ]}
              />
            )}
            {d?.latest && (
              <Tag color="blue">
                最新：{TRACK_STATUS[d.latest.status]?.label ?? d.latest.status}
              </Tag>
            )}
          </Card>
          <Card size="small" title="轨迹详情" loading={q.isLoading}>
            <Timeline
              style={{ marginTop: 8 }}
              items={(d?.events ?? []).map((e) => ({
                color:
                  e.status === 'delivered'
                    ? 'green'
                    : e.status === 'in_transit' || e.status === 'customs'
                      ? 'orange'
                      : 'blue',
                children: (
                  <div>
                    <div>
                      <b>{TRACK_STATUS[e.status]?.label ?? e.status}</b>{' '}
                      <span className="muted">{e.description}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {e.location} · <DateTime value={e.occurred_at} />
                    </div>
                  </div>
                ),
              }))}
            />
          </Card>
        </div>
      )}
      <Card
        size="small"
        title="运输中的头程单"
        style={{ marginTop: 16 }}
        styles={{ body: { padding: 0 } }}
      >
        <Table
          size="small"
          rowKey="id"
          dataSource={inflight.items}
          loading={inflight.isLoading}
          pagination={false}
          onRow={(r) => ({
            onClick: () => r.tracking_no && setQuery(r.tracking_no),
            style: { cursor: 'pointer' },
          })}
          columns={[
            {
              title: '头程单',
              dataIndex: 'order_no',
              render: (v: string) => <span className="mono">{v}</span>,
            },
            {
              title: '跟踪号',
              dataIndex: 'tracking_no',
              render: (v: string | null) =>
                v ? <span className="mono">{v}</span> : '-',
            },
            { title: '物流商', dataIndex: 'carrier_name' },
            { title: '渠道', dataIndex: 'channel_name' },
            {
              title: '计费重(kg)',
              dataIndex: 'chargeable_weight_kg',
              width: 100,
              align: 'right',
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
}
