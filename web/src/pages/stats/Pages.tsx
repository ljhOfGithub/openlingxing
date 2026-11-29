import { useLocation } from 'react-router-dom';
import {
  BusinessPage,
  type BusinessSpec,
} from '../../components/BusinessPage.tsx';
const names: Record<string, [string, string]> = {
  sales: ['销量统计', 'ops:sales_stat'],
  'sales-board': ['销售看板', 'ops:sales_board'],
  products: ['产品表现', 'stats:product_performance'],
  returns: ['退货分析', 'ops:returns'],
};
export default function StatsPages() {
  const key = useLocation().pathname.split('/').at(-1)!;
  if (key === 'custom')
    return (
      <BusinessPage
        spec={{
          title: '自定义报表',
          desc: '选择统计维度与指标，保存可重复运行的报表。',
          endpoint: '/api/stats/custom',
          perm: 'stats:custom_report',
          columns: [
            { key: 'name', label: '报表名称' },
            { key: 'dimension', label: '统计维度' },
            { key: 'metrics', label: '指标' },
          ],
          fields: [
            { name: 'name', label: '报表名称', type: 'text', required: true },
            {
              name: 'dimension',
              label: '维度',
              type: 'select',
              defaultValue: 'sku',
              options: [
                'day',
                'store',
                'platform',
                'listing',
                'asin',
                'parent_asin',
                'sku',
                'owner',
              ].map((value) => ({ value, label: value })),
            },
            {
              name: 'metrics',
              label: '指标（逗号分隔）',
              type: 'tags',
              defaultValue: ['sales', 'units'],
            },
          ],
          actions: [
            {
              label: '打开分析',
              path: '/api/stats/custom/:id/run',
              download: true,
              perm: 'stats:custom_report:read',
            },
          ],
        }}
      />
    );
  const [title, perm] = names[key]!;
  const spec: BusinessSpec = {
    title,
    perm,
    desc: '基于本地店铺日度数据统计，金额统一折算 CNY；缺少去年同期数据时不显示推测增长率。',
    endpoint: `/api/stats/${key}`,
    readOnly: true,
    exportable: true,
    search: [
      { name: 'from', label: '开始日期', type: 'date' },
      { name: 'to', label: '结束日期', type: 'date' },
      {
        name: 'dimension',
        label: '维度',
        type: 'select',
        options: [
          ['day', '日期'],
          ['store', '店铺'],
          ['platform', '平台'],
          ['listing', 'MSKU'],
          ['asin', 'ASIN'],
          ['parent_asin', '父 ASIN'],
          ['sku', 'SKU'],
          ['owner', '负责人'],
        ].map(([value, label]) => ({ value: value!, label })),
      },
      { name: 'keyword', label: 'ASIN / SKU', type: 'text' },
    ],
    summary: [
      { key: 'sales', label: '销售额(CNY)', kind: 'money' },
      { key: 'units', label: '销量', kind: 'number' },
      { key: 'mom', label: '环比增长', kind: 'percent' },
      { key: 'yoy', label: '同比增长', kind: 'percent' },
    ],
    columns: [
      { key: 'name', label: '统计维度', width: 210 },
      { key: 'units', label: '销量', kind: 'number' },
      { key: 'sales', label: '销售额(CNY)', kind: 'money' },
      { key: 'sessions', label: '访客', kind: 'number' },
      { key: 'conversion', label: '转化率', kind: 'percent' },
      { key: 'refunds', label: '退款件数', kind: 'number' },
      { key: 'refund_amount', label: '退款金额', kind: 'money' },
      { key: 'ad_spend', label: '广告花费', kind: 'money' },
      { key: 'acos', label: 'ACOS', kind: 'percent' },
    ],
  };
  return <BusinessPage key={key} spec={spec} />;
}
