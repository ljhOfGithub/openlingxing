import { Rate, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { CARRIER_TYPES, dictOptions } from '@shared/dicts/logistics';

interface CarrierRow {
  id: number;
  code: string;
  name: string;
  type: string;
  website: string | null;
  contact: string | null;
  phone: string | null;
  api_enabled: boolean;
  on_time_rate: number;
  status: string;
  notes: string | null;
  channel_count: number;
  order_count: number;
  total_cost: number;
}

export default function CarriersPage() {
  return (
    <ResourcePage<CarrierRow>
      title="物流商"
      desc="小包 / 头程 / 海外仓 / 清关服务商档案；时效与费用表现见「头程物流单」与「物流对账」"
      endpoint="/api/logistics/carriers"
      perm="logistics:carrier:read"
      writePerm="logistics:carrier:write"
      columns={[
        {
          title: '编码',
          dataIndex: 'code',
          width: 80,
          render: (v: string) => <span className="mono">{v}</span>,
        },
        {
          title: '物流商',
          dataIndex: 'name',
          width: 220,
          render: (v: string, r: CarrierRow) => (
            <div>
              <div>{v}</div>
              <div className="muted" style={{ fontSize: 11 }}>
                {r.contact} · {r.phone}
              </div>
            </div>
          ),
        },
        {
          title: '类型',
          dataIndex: 'type',
          width: 120,
          render: (v: string) => <StatusTag dict={CARRIER_TYPES} value={v} />,
        },
        {
          title: 'API 对接',
          dataIndex: 'api_enabled',
          width: 90,
          render: (v: boolean) =>
            v ? <Tag color="green">已对接</Tag> : <Tag>手动</Tag>,
        },
        {
          title: '按时率',
          dataIndex: 'on_time_rate',
          width: 140,
          sorter: true,
          render: (v: number) => (
            <Rate disabled allowHalf value={v / 20} style={{ fontSize: 12 }} />
          ),
        },
        {
          title: '渠道',
          dataIndex: 'channel_count',
          width: 70,
          align: 'right',
        },
        {
          title: '头程单',
          dataIndex: 'order_count',
          width: 80,
          align: 'right',
        },
        {
          title: '累计费用 (CNY)',
          dataIndex: 'total_cost',
          width: 140,
          align: 'right',
          sorter: true,
          render: (v: number) => <Money value={v} />,
        },
        {
          title: '状态',
          dataIndex: 'status',
          width: 80,
          render: (v: string) =>
            v === 'active' ? <Tag color="green">合作中</Tag> : <Tag>停用</Tag>,
        },
      ]}
      searchFields={[
        {
          name: 'keyword',
          label: '关键词',
          type: 'text',
          placeholder: '名称 / 编码',
        },
        {
          name: 'type',
          label: '类型',
          type: 'select',
          options: dictOptions(CARRIER_TYPES),
        },
        {
          name: 'status',
          label: '状态',
          type: 'select',
          options: [
            { value: 'active', label: '合作中' },
            { value: 'inactive', label: '停用' },
          ],
        },
      ]}
      formFields={[
        { name: 'code', label: '编码', type: 'text', required: true, span: 8 },
        { name: 'name', label: '名称', type: 'text', required: true, span: 16 },
        {
          name: 'type',
          label: '类型',
          type: 'select',
          options: dictOptions(CARRIER_TYPES),
          required: true,
          span: 8,
        },
        { name: 'contact', label: '联系人', type: 'text', span: 8 },
        { name: 'phone', label: '电话', type: 'text', span: 8 },
        { name: 'website', label: '网站', type: 'text', span: 12 },
        { name: 'api_enabled', label: 'API 对接', type: 'switch', span: 6 },
        {
          name: 'on_time_rate',
          label: '按时率 (%)',
          type: 'number',
          min: 0,
          max: 100,
          defaultValue: 95,
          span: 6,
        },
        { name: 'notes', label: '备注', type: 'textarea', span: 24 },
      ]}
      defaultSort="id"
      exportName="logistics-carriers"
      detail={(row) => <CarrierDetail row={row} />}
      detailTitle={(row) => row.name}
    />
  );
}

import { useQuery } from '@tanstack/react-query';
import { Table } from 'antd';
import { api } from '../../api/client.ts';
function CarrierDetail({ row }: { row: CarrierRow }) {
  const q = useQuery({
    queryKey: ['carrier-perf', row.id],
    queryFn: () =>
      api.get<{
        by_status: Record<string, number>;
        delivered: number;
        on_time_rate: number | null;
        avg_days: number | null;
        estimated_total: number;
        actual_total: number;
        cost_variance: number;
        channels: Array<{
          id: number;
          name: string;
          transit_min: number;
          transit_max: number;
        }>;
      }>(`/api/logistics/carriers/${row.id}/performance`),
  });
  const d = q.data;
  return (
    <div>
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        <div className="stat-card">
          <div className="accent" style={{ background: '#16a34a' }} />
          <div className="label">已签收头程单</div>
          <div className="value">{d?.delivered ?? 0}</div>
        </div>
        <div className="stat-card">
          <div className="accent" style={{ background: '#2563eb' }} />
          <div className="label">按时率</div>
          <div className="value">
            {d?.on_time_rate === null || d?.on_time_rate === undefined
              ? '-'
              : `${d.on_time_rate}%`}
          </div>
        </div>
        <div className="stat-card">
          <div className="accent" style={{ background: '#f97316' }} />
          <div className="label">平均运输天数</div>
          <div className="value">{d?.avg_days ?? '-'} 天</div>
        </div>
        <div className="stat-card">
          <div className="accent" style={{ background: '#8b5cf6' }} />
          <div className="label">预估 / 实际费用</div>
          <div className="value" style={{ fontSize: 16 }}>
            <Money value={d?.estimated_total} /> /{' '}
            <Money value={d?.actual_total} />
          </div>
        </div>
      </div>
      <Table
        size="small"
        rowKey="id"
        dataSource={d?.channels ?? []}
        loading={q.isLoading}
        pagination={false}
        columns={[
          { title: '渠道', dataIndex: 'name' },
          {
            title: '时效(天)',
            key: 't',
            width: 140,
            render: (
              _: unknown,
              c: { transit_min: number; transit_max: number },
            ) => `${c.transit_min} ~ ${c.transit_max}`,
          },
        ]}
      />
    </div>
  );
}
