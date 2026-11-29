import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  App,
  Button,
  Form,
  InputNumber,
  Select,
  Space,
  Descriptions,
} from 'antd';
import {
  BusinessPage,
  storeField,
  type BusinessSpec,
} from '../../components/BusinessPage.tsx';
import { PageContainer } from '../../components/PageContainer.tsx';
import { api } from '../../api/client.ts';
const base = '/api/tools';
const specs: Record<string, BusinessSpec> = {
  keywords: {
    title: '关键词排名监控',
    desc: '保存关键词监控项并录入排名观察值；演示数据会明确标记，不冒称实时抓取。',
    endpoint: `${base}/keywords`,
    perm: 'tools:keyword_monitor',
    columns: [
      { key: 'asin', label: 'ASIN' },
      { key: 'keyword', label: '关键词' },
      { key: 'marketplace', label: '站点' },
      { key: 'enabled', label: '启用' },
      { key: 'mode', label: '数据模式' },
    ],
    fields: [
      storeField,
      { name: 'asin', label: 'ASIN', type: 'text', required: true },
      { name: 'keyword', label: '关键词', type: 'text', required: true },
      { name: 'marketplace', label: '站点', type: 'text', defaultValue: 'US' },
      { name: 'enabled', label: '启用', type: 'switch', defaultValue: true },
    ],
    actions: [
      {
        label: '录入观察',
        path: `${base}/keywords/:id/observe`,
        fields: [
          { name: 'date', label: '日期', type: 'date', required: true },
          {
            name: 'organic_rank',
            label: '自然排名',
            type: 'number',
            required: true,
            min: 1,
          },
          { name: 'sponsored_rank', label: '广告排名', type: 'number', min: 1 },
        ],
      },
      {
        label: '导出排名历史',
        path: `${base}/keywords/:id/history`,
        perm: 'tools:keyword_monitor:read',
        download: true,
      },
    ],
  },
  competitors: {
    title: '竞品监控',
    desc: '管理竞品及人工录入的价格、评分和排名观察记录。',
    endpoint: `${base}/competitors`,
    perm: 'tools:competitor',
    columns: [
      { key: 'asin', label: 'ASIN' },
      { key: 'title', label: '商品标题', width: 260 },
      { key: 'price', label: '价格', kind: 'money' },
      { key: 'rating', label: '评分' },
      { key: 'reviews_count', label: '评论数' },
      { key: 'bsr', label: 'BSR' },
      { key: 'mode', label: '数据模式' },
    ],
    fields: [
      storeField,
      { name: 'asin', label: 'ASIN', type: 'text', required: true },
      { name: 'title', label: '商品标题', type: 'text', required: true },
      { name: 'price', label: '价格', type: 'number', required: true, min: 0 },
      {
        name: 'rating',
        label: '评分',
        type: 'number',
        min: 0,
        max: 5,
        precision: 1,
      },
      { name: 'launch_date', label: '上新日期', type: 'date' },
    ],
    actions: [
      {
        label: '更新观察',
        path: `${base}/competitors/:id/observe`,
        fields: [
          { name: 'date', label: '观察日期', type: 'date', required: true },
          {
            name: 'price',
            label: '价格',
            type: 'number',
            required: true,
            min: 0,
          },
          {
            name: 'rating',
            label: '评分',
            type: 'number',
            min: 0,
            max: 5,
            precision: 1,
          },
        ],
      },
    ],
  },
  hijackers: {
    title: '跟卖提醒',
    desc: '根据本地已同步的卖家数和 Buy Box 占比识别跟卖，不宣称已实时抓取外部页面。',
    endpoint: `${base}/hijackers`,
    perm: 'tools:hijacker',
    readOnly: true,
    columns: [
      { key: 'asin', label: 'ASIN' },
      { key: 'title', label: '商品标题', width: 260 },
      { key: 'seller_count', label: '卖家数量' },
      { key: 'buybox_pct', label: 'Buy Box 占比（%）' },
    ],
  },
  'new-arrivals': {
    title: '竞品上新',
    desc: '查看监控库中近 30 天上新的竞品。',
    endpoint: `${base}/new-arrivals`,
    perm: 'tools:new_arrival',
    readOnly: true,
    columns: [
      { key: 'asin', label: 'ASIN' },
      { key: 'title', label: '标题', width: 260 },
      { key: 'launch_date', label: '上新日期' },
      { key: 'price', label: '价格', kind: 'money' },
      { key: 'mode', label: '数据模式' },
    ],
  },
  repricers: {
    title: '自动调价',
    desc: '按已录入竞品价、步长和上下限调整本地 Listing；不会向真实平台提交价格。',
    endpoint: `${base}/repricers`,
    perm: 'tools:repricer',
    columns: [
      { key: 'name', label: '规则名称', width: 240 },
      { key: 'listing_id', label: 'Listing ID' },
      { key: 'min_price', label: '最低价', kind: 'money' },
      { key: 'max_price', label: '最高价', kind: 'money' },
      { key: 'enabled', label: '启用' },
      { key: 'last_run_at', label: '最近执行', kind: 'date' },
    ],
    fields: [
      storeField,
      { name: 'name', label: '规则名称', type: 'text', required: true },
      {
        name: 'listing_id',
        label: 'Listing ID',
        type: 'number',
        required: true,
        min: 1,
      },
      {
        name: 'min_price',
        label: '最低价',
        type: 'number',
        required: true,
        min: 0.01,
      },
      {
        name: 'max_price',
        label: '最高价',
        type: 'number',
        required: true,
        min: 0.01,
      },
      {
        name: 'step',
        label: '调价步长',
        type: 'number',
        defaultValue: 0.01,
        min: 0.01,
        precision: 2,
      },
      {
        name: 'competitor_id',
        label: '关联竞品',
        type: 'remoteSelect',
        remote: {
          endpoint: '/api/tools/competitors',
          labelKey: ['asin', 'title'],
        },
      },
      { name: 'enabled', label: '启用', type: 'switch', defaultValue: false },
    ],
    actions: [{ label: '运行本地调价', path: `${base}/repricers/:id/run` }],
  },
  patents: {
    title: '外观专利记录检索',
    desc: '检索本地记录。DEMO 开头的记录为虚构模拟数据，不是真实专利检索结果；当前没有接入专利服务。',
    endpoint: `${base}/patents`,
    perm: 'tools:patent',
    readOnly: true,
    columns: [
      { key: 'number', label: '专利号' },
      { key: 'title', label: '名称', width: 260 },
      { key: 'country', label: '国家' },
      { key: 'applicant', label: '申请人' },
      { key: 'url', label: '来源链接', width: 260 },
      { key: 'source', label: '来源' },
    ],
  },
};
export default function ToolsPages() {
  const key = useLocation().pathname.split('/').at(-1)!;
  return key === 'pricing' ? (
    <Pricing />
  ) : (
    <BusinessPage key={key} spec={specs[key]!} />
  );
}
function Pricing() {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [result, setResult] = useState<any>();
  const [busy, setBusy] = useState(false);
  return (
    <PageContainer
      title="定价利润试算"
      desc="输入价格、包裹尺寸及成本，查看透明估算模型的成本拆分；结果不等于平台实际账单。"
    >
      <Form
        form={form}
        initialValues={{
          price: 29.99,
          marketplace: 'US',
          landedCostCny: 40,
          weight: 400,
          length: 20,
          width: 15,
          height: 8,
          adRate: 0.1,
        }}
        layout="vertical"
      >
        <Space wrap align="start">
          {[
            ['price', '售价'],
            ['landedCostCny', '落地成本(CNY)'],
            ['weight', '重量(g)'],
            ['length', '长(cm)'],
            ['width', '宽(cm)'],
            ['height', '高(cm)'],
            ['adRate', '广告占比(0—1)'],
          ].map(([name, label]) => (
            <Form.Item
              key={name}
              name={name!}
              label={label}
              rules={[{ required: true }]}
            >
              <InputNumber min={0.001} style={{ width: 150 }} />
            </Form.Item>
          ))}
          <Form.Item name="marketplace" label="站点">
            <Select
              style={{ width: 120 }}
              options={['US', 'CA', 'UK', 'DE', 'JP', 'AU'].map((value) => ({
                value,
                label: value,
              }))}
            />
          </Form.Item>
          <Button
            type="primary"
            loading={busy}
            onClick={async () => {
              const b = await form.validateFields();
              setBusy(true);
              try {
                setResult(
                  await api.post('/api/tools/pricing', {
                    ...b,
                    dims: {
                      weightGrams: b.weight,
                      lengthCm: b.length,
                      widthCm: b.width,
                      heightCm: b.height,
                    },
                  }),
                );
              } catch (e) {
                message.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            开始试算
          </Button>
        </Space>
      </Form>
      {result && (
        <Descriptions
          bordered
          column={3}
          items={Object.entries({
            price: '售价',
            netSales: '税后销售额',
            referralFee: '平台佣金',
            fbaFee: '配送费',
            storageFee: '仓储费',
            adFee: '广告费',
            refundLoss: '退款损失',
            landedCost: '落地成本',
            profit: '利润',
            margin: '利润率',
            roi: '成本回报率',
            breakEvenPrice: '盈亏平衡售价',
          }).map(([key, label]) => ({
            key,
            label,
            children: ['margin', 'roi'].includes(key)
              ? `${(result[key] * 100).toFixed(2)}%`
              : `${result.currency} ${Number(result[key]).toFixed(2)}`,
          }))}
        />
      )}
    </PageContainer>
  );
}
