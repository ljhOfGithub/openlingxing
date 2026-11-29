import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { CHANNEL_KINDS, dictOptions } from '@shared/dicts/logistics';

interface ChannelRow {
  id: number;
  carrier_id: number;
  carrier_name: string;
  name: string;
  code: string | null;
  kind: string;
  mode: string;
  regions: string[];
  transit_min: number;
  transit_max: number;
  first_weight_kg: number;
  first_weight_fee: number;
  continued_weight_fee: number;
  registration_fee: number;
  fuel_surcharge_rate: number;
  volumetric_divisor: number;
  value_rate: number;
  max_weight_kg: number;
  aging_score: number;
  status: string;
}

export default function ChannelsPage() {
  const columns: ColumnType<ChannelRow>[] = [
    {
      title: '渠道',
      dataIndex: 'name',
      width: 220,
      render: (v: string, r: ChannelRow) => (
        <div>
          <div>{v}</div>
          <div className="muted" style={{ fontSize: 11 }}>
            {r.carrier_name} · <span className="mono">{r.code}</span>
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'kind',
      width: 100,
      render: (v: string) => <StatusTag dict={CHANNEL_KINDS} value={v} />,
    },
    {
      title: '用途',
      dataIndex: 'mode',
      width: 100,
      render: (v: string) => (
        <Tag color={v === 'first_leg' ? 'cyan' : 'blue'}>
          {v === 'first_leg' ? '头程' : '自发货'}
        </Tag>
      ),
    },
    {
      title: '时效(天)',
      key: 't',
      width: 100,
      render: (_: unknown, r: ChannelRow) =>
        `${r.transit_min}~${r.transit_max}`,
    },
    {
      title: '首重 / 首费',
      key: 'f',
      width: 130,
      render: (_: unknown, r: ChannelRow) => (
        <span>
          <Num value={r.first_weight_kg} digits={2} />
          kg / <Money value={r.first_weight_fee} />
        </span>
      ),
    },
    {
      title: '续重/kg',
      dataIndex: 'continued_weight_fee',
      width: 100,
      align: 'right',
      render: (v: number) => <Money value={v} />,
    },
    {
      title: '挂号费',
      dataIndex: 'registration_fee',
      width: 80,
      align: 'right',
      render: (v: number) => <Money value={v} />,
    },
    {
      title: '燃油',
      dataIndex: 'fuel_surcharge_rate',
      width: 70,
      align: 'right',
      render: (v: number) => `${(v * 100).toFixed(0)}%`,
    },
    {
      title: '体积除数',
      dataIndex: 'volumetric_divisor',
      width: 80,
      align: 'right',
    },
    {
      title: '限重(kg)',
      dataIndex: 'max_weight_kg',
      width: 80,
      align: 'right',
    },
    {
      title: '可达国家',
      dataIndex: 'regions',
      render: (v: string[]) => (
        <span style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
          {(v ?? []).map((c) => (
            <Tag key={c} className="mono" style={{ fontSize: 11 }}>
              {c}
            </Tag>
          ))}
        </span>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      render: (v: string) =>
        v === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
    },
  ];
  return (
    <ResourcePage<ChannelRow>
      title="物流渠道"
      desc="渠道运价：首重/续重、挂号费、燃油附加、体积重除数与时效；运费试算与物流比价据此计算"
      endpoint="/api/logistics/channels"
      perm="logistics:channel:read"
      writePerm="logistics:channel:write"
      columns={columns}
      defaultSort="carrier_id"
      exportName="shipping-channels"
      searchFields={[
        {
          name: 'keyword',
          label: '关键词',
          type: 'text',
          placeholder: '渠道 / 物流商',
        },
        {
          name: 'carrier_id',
          label: '物流商',
          type: 'remoteSelect',
          remote: { endpoint: '/api/logistics/carriers/options' },
        },
        {
          name: 'kind',
          label: '类型',
          type: 'select',
          options: dictOptions(CHANNEL_KINDS),
        },
        {
          name: 'mode',
          label: '用途',
          type: 'select',
          options: [
            { value: 'parcel', label: '自发货' },
            { value: 'first_leg', label: '头程' },
          ],
        },
      ]}
      formFields={[
        {
          name: 'carrier_id',
          label: '物流商',
          type: 'remoteSelect',
          remote: { endpoint: '/api/logistics/carriers/options' },
          required: true,
        },
        { name: 'name', label: '渠道名称', type: 'text', required: true },
        { name: 'code', label: '渠道编码', type: 'text' },
        {
          name: 'kind',
          label: '类型',
          type: 'select',
          options: dictOptions(CHANNEL_KINDS),
          defaultValue: 'parcel',
        },
        {
          name: 'mode',
          label: '用途',
          type: 'select',
          options: [
            { value: 'parcel', label: '自发货小包' },
            { value: 'first_leg', label: '头程' },
          ],
          defaultValue: 'parcel',
        },
        {
          name: 'regions',
          label: '可达国家代码（逗号分隔）',
          type: 'tags',
          help: '如 US, CA, GB；留空表示全部',
        },
        {
          name: 'transit_min',
          label: '最短时效(天)',
          type: 'number',
          defaultValue: 7,
        },
        {
          name: 'transit_max',
          label: '最长时效(天)',
          type: 'number',
          defaultValue: 14,
        },
        {
          name: 'first_weight_kg',
          label: '首重(kg)',
          type: 'number',
          precision: 2,
          defaultValue: 0.1,
        },
        {
          name: 'first_weight_fee',
          label: '首重费(CNY)',
          type: 'number',
          precision: 2,
        },
        {
          name: 'continued_weight_fee',
          label: '续重费(CNY/kg)',
          type: 'number',
          precision: 2,
        },
        {
          name: 'registration_fee',
          label: '挂号费(CNY)',
          type: 'number',
          precision: 2,
          defaultValue: 0,
        },
        {
          name: 'fuel_surcharge_rate',
          label: '燃油附加率',
          type: 'number',
          precision: 3,
          help: '0.08 = 8%',
          defaultValue: 0,
        },
        {
          name: 'volumetric_divisor',
          label: '体积重除数',
          type: 'number',
          defaultValue: 8000,
        },
        {
          name: 'value_rate',
          label: '保价费率',
          type: 'number',
          precision: 4,
          help: '按申报价值，0.005 = 0.5%',
          defaultValue: 0,
        },
        {
          name: 'max_weight_kg',
          label: '限重(kg)',
          type: 'number',
          defaultValue: 30,
        },
        {
          name: 'aging_score',
          label: '时效评分',
          type: 'number',
          min: 0,
          max: 100,
          defaultValue: 90,
        },
        {
          name: 'status',
          label: '状态',
          type: 'select',
          options: [
            { value: 'active', label: '启用' },
            { value: 'inactive', label: '停用' },
          ],
          defaultValue: 'active',
        },
        { name: 'notes', label: '备注', type: 'textarea', span: 24 },
      ]}
      transformSubmit={(body) => ({ ...body, regions: body.regions ?? [] })}
    />
  );
}
