import { useState } from 'react';
import {
  App,
  Button,
  Card,
  Col,
  Form,
  InputNumber,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import { CalculatorOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { useListQuery } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { COUNTRIES } from '@shared/marketplaces';
import { CHANNEL_KINDS } from '@shared/dicts/logistics';

interface Quote {
  channel: {
    id: number;
    name: string;
    carrier_name: string;
    kind: string;
    mode: string;
  };
  chargeable_kg: number;
  volumetric_kg: number;
  base_fee: number;
  continued_fee: number;
  registration_fee: number;
  fuel_fee: number;
  insurance_fee: number;
  total: number;
  transit_days: number;
  available: boolean;
  reason?: string;
}

/** 运费试算 / 物流比价：输入重量、尺寸、国家、货值 → 对所有可用渠道报价 */
export default function FreightTrialPage() {
  const { message } = App.useApp();
  const [form] = Form.useForm<{
    weight_g: number;
    length_cm?: number;
    width_cm?: number;
    height_cm?: number;
    declared_value?: number;
    country?: string;
    mode: 'parcel' | 'first_leg';
    by: 'price' | 'days' | 'score';
    template_id?: number;
  }>();
  const [result, setResult] = useState<{
    results: Quote[];
    input: Record<string, unknown>;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const templates = useListQuery<{
    id: number;
    name: string;
    enabled: boolean;
  }>('/api/logistics/freight-templates');
  const history = useListQuery<{
    id: number;
    country: string | null;
    weight_g: number;
    declared_value: number;
    best_channel: string | null;
    best_price: number | null;
    created_at: string;
  }>('/api/logistics/trials', { defaultPageSize: 10 });

  const run = async () => {
    const values = await form.validateFields();
    setLoading(true);
    try {
      const res = await api.post<{
        results: Quote[];
        input: Record<string, unknown>;
      }>('/api/logistics/trial', values);
      setResult(res);
      history.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '试算失败');
    } finally {
      setLoading(false);
    }
  };

  const by = Form.useWatch('by', form) ?? 'price';
  const results = result?.results ?? [];

  return (
    <PageContainer
      title="运费试算 / 物流比价"
      desc="计费重 = max(实重, 体积重=长×宽×高÷除数)；费用 = 首重费 + 续重费 + 挂号费 + 燃油附加 + 保价"
    >
      <Row gutter={16}>
        <Col xs={24} lg={7}>
          <Card
            size="small"
            title={
              <span>
                <CalculatorOutlined /> 试算参数
              </span>
            }
            extra={
              <Segmented
                size="small"
                value={by}
                options={[
                  { value: 'price', label: '最低价' },
                  { value: 'days', label: '最快' },
                  { value: 'score', label: '综合' },
                ]}
                onChange={(v) => form.setFieldValue('by', v)}
              />
            }
          >
            <Form
              form={form}
              layout="vertical"
              initialValues={{
                weight_g: 500,
                length_cm: 20,
                width_cm: 15,
                height_cm: 10,
                declared_value: 30,
                country: 'US',
                mode: 'parcel',
                by: 'price',
              }}
            >
              <Form.Item name="mode" label="用途">
                <Segmented
                  options={[
                    { value: 'parcel', label: '自发货小包' },
                    { value: 'first_leg', label: '头程' },
                  ]}
                />
              </Form.Item>
              <Form.Item
                name="template_id"
                label="运费模板"
                help="按顺序应用首条匹配规则：原报价 ×（1 − 折扣）＋ 附加费"
              >
                <Select
                  allowClear
                  placeholder="不使用模板"
                  options={templates.items
                    .filter((t) => t.enabled)
                    .map((t) => ({ value: t.id, label: t.name }))}
                />
              </Form.Item>
              <Form.Item
                name="weight_g"
                label="实重 (g)"
                rules={[{ required: true, message: '请输入重量' }]}
              >
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
              <Space style={{ display: 'flex' }} align="start">
                <Form.Item
                  name="length_cm"
                  label="长 (cm)"
                  style={{ width: 110 }}
                >
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
                <Form.Item
                  name="width_cm"
                  label="宽 (cm)"
                  style={{ width: 110 }}
                >
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
                <Form.Item
                  name="height_cm"
                  label="高 (cm)"
                  style={{ width: 110 }}
                >
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
              </Space>
              <Form.Item name="country" label="目的国家">
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={Object.entries(COUNTRIES).map(([code, c]) => ({
                    value: code,
                    label: c.name,
                  }))}
                />
              </Form.Item>
              <Form.Item name="declared_value" label="申报价值 (CNY)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
              <Button
                type="primary"
                block
                loading={loading}
                onClick={() => void run()}
              >
                立即试算
              </Button>
            </Form>
          </Card>
          <Card
            size="small"
            title="最近试算"
            style={{ marginTop: 12 }}
            styles={{ body: { padding: 0 } }}
          >
            <Table
              size="small"
              rowKey="id"
              dataSource={history.items}
              loading={history.isLoading}
              pagination={false}
              columns={[
                { title: '国家', dataIndex: 'country', width: 60 },
                {
                  title: '重量(g)',
                  dataIndex: 'weight_g',
                  width: 70,
                  align: 'right',
                },
                {
                  title: '推荐渠道',
                  dataIndex: 'best_channel',
                  ellipsis: true,
                  render: (v: string | null) => v ?? '-',
                },
                {
                  title: '价格',
                  dataIndex: 'best_price',
                  width: 90,
                  align: 'right',
                  render: (v: number | null) => <Money value={v} />,
                },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} lg={17}>
          <Card
            size="small"
            title={
              result
                ? `报价结果：${result.input.country ?? ''} · ${result.input.weight_g}g · 按${{ price: '价格', days: '时效', score: '综合评分' }[by] ?? '价格'}排序`
                : '报价结果'
            }
            styles={{ body: { padding: 0 } }}
          >
            <Table<Quote>
              rowKey={(r) => r.channel.id}
              size="small"
              dataSource={results}
              loading={loading}
              pagination={false}
              locale={{ emptyText: '输入参数后点击「立即试算」' }}
              rowClassName={(r) =>
                r === results.find((x) => x.available)
                  ? 'ant-table-row-selected'
                  : ''
              }
              columns={[
                {
                  title: '#',
                  key: 'rank',
                  width: 44,
                  render: (_: unknown, __: unknown, i: number) =>
                    results[i]?.available ? i + 1 : '-',
                },
                {
                  title: '渠道',
                  key: 'ch',
                  width: 260,
                  render: (_: unknown, r: Quote) => (
                    <div>
                      <div>{r.channel.name}</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {r.channel.carrier_name} ·{' '}
                        {CHANNEL_KINDS[r.channel.kind]?.label ?? r.channel.kind}
                      </div>
                    </div>
                  ),
                },
                {
                  title: '计费重',
                  dataIndex: 'chargeable_kg',
                  width: 90,
                  align: 'right',
                  render: (v: number, r: Quote) => (
                    <span>
                      {v.toFixed(2)}kg
                      {r.volumetric_kg > 0 &&
                      r.volumetric_kg >=
                        Number(result?.input.weight_g ?? 0) / 1000 ? (
                        <div className="muted" style={{ fontSize: 11 }}>
                          体积重 {r.volumetric_kg.toFixed(2)}
                        </div>
                      ) : null}
                    </span>
                  ),
                },
                {
                  title: '首重费',
                  dataIndex: 'base_fee',
                  width: 80,
                  align: 'right',
                  render: (v: number) => <Money value={v} />,
                },
                {
                  title: '续重费',
                  dataIndex: 'continued_fee',
                  width: 80,
                  align: 'right',
                  render: (v: number) => <Money value={v} />,
                },
                {
                  title: '挂号+燃油',
                  key: 'fees',
                  width: 100,
                  align: 'right',
                  render: (_: unknown, r: Quote) => (
                    <Money value={r.registration_fee + r.fuel_fee} />
                  ),
                },
                {
                  title: '保价',
                  dataIndex: 'insurance_fee',
                  width: 70,
                  align: 'right',
                  render: (v: number) => (v ? <Money value={v} /> : '-'),
                },
                {
                  title: '时效',
                  dataIndex: 'transit_days',
                  width: 80,
                  align: 'right',
                  render: (v: number) => `${v} 天`,
                },
                {
                  title: '总价 (CNY)',
                  dataIndex: 'total',
                  width: 110,
                  align: 'right',
                  render: (v: number, r: Quote) =>
                    r.available ? (
                      <b style={{ fontSize: 14 }}>
                        <Money value={v} />
                      </b>
                    ) : (
                      <StatusTag
                        dict={{
                          unavailable: { label: '不可用', color: 'default' },
                        }}
                        value="unavailable"
                      />
                    ),
                },
                {
                  title: '说明',
                  dataIndex: 'reason',
                  render: (v: string | undefined, r: Quote) =>
                    v ??
                    (r === results.find((x) => x.available) ? (
                      <Tag color="green">推荐</Tag>
                    ) : (
                      ''
                    )),
                },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </PageContainer>
  );
}
