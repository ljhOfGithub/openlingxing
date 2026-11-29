import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Select, Space, Table, Upload, Alert } from 'antd';
import type { EChartsOption } from 'echarts';
import { PageContainer } from '../../components/PageContainer.tsx';
import {
  BusinessPage,
  type BusinessSpec,
} from '../../components/BusinessPage.tsx';
import { ChartCard } from '../../components/ChartCard.tsx';
import { useAuthStore,useUiStore } from '../../stores/auth.ts';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PermissionGate } from '../../components/PermissionGate.tsx';
const dimensions = [
  ['day', '日期'],
  ['store', '店铺'],
  ['platform', '平台'],
  ['listing', 'MSKU'],
  ['asin', 'ASIN'],
  ['parent_asin', '父 ASIN'],
  ['sku', 'SKU'],
  ['owner', '负责人'],
  ['order', '订单'],
  ['warehouse', '仓库'],
  ['supplier', '供应商'],
].map(([value, label]) => ({ value: value!, label }));
const metrics = [
  ['sales', '销售额'],
  ['units', '销量'],
  ['orders', '订单数'],
  ['sessions', '访客'],
  ['views', '浏览量'],
  ['ad_spend', '广告花费'],
  ['ad_sales', '广告销售额'],
  ['refunds', '退款件数'],
  ['conversion', '转化率'],
  ['acos', 'ACOS'],
  ['profit', '利润'],
  ['commission', '佣金'],
  ['fulfillment', '配送费'],
  ['purchase_cost', '采购成本'],
  ['first_leg', '头程费用'],
  ['expenses', '经营费用'],
  ['margin', '利润率'],
  ['inbound', '在途数量'],
  ['reserved', '占用数量'],
  ['locked', '锁定数量'],
  ['damaged', '破损数量'],
  ['paid', '已付金额'],
].map(([value, label]) => ({ value: value!, label }));
const chartTypes = [
  ['bar', '柱形图'],
  ['line', '折线图'],
  ['area', '面积图'],
  ['pie', '饼图'],
  ['funnel', '漏斗图'],
].map(([value, label]) => ({ value: value!, label }));
function option(items: any[], metric: string, type: string): EChartsOption {
  const values = items.slice(0, 60).map((r) => ({
    name: String(r.name ?? r.key ?? r.date ?? ''),
    value: Number(r[metric] ?? 0),
  }));
  return type === 'pie' || type === 'funnel'
    ? ({
        tooltip: { trigger: 'item' },
        series: [{ type, data: values }],
      } as EChartsOption)
    : {
        tooltip: { trigger: 'axis' },
        xAxis: { type: 'category', data: values.map((r) => r.name) },
        yAxis: { type: 'value' },
        series: [
          {
            type: type === 'bar' ? 'bar' : 'line',
            data: values.map((r) => r.value),
            ...(type === 'area' ? { areaStyle: {} } : {}),
          },
        ],
      };
}
export default function BiPages() {
  const key = useLocation().pathname.split('/').at(-1)!;
  const canFinance=useAuthStore(s=>s.hasPerm('finance:profit:read'));
  if (key === 'analysis') return <Analysis />;
  if (key === 'dashboards') return <Dashboards />;
  if (key === 'sources') return <Sources />;
  const spec: BusinessSpec = {
    title: '数据集',
    desc: '选择销售、利润、库存、采购或已导入的数据源，用于可视化分析。',
    endpoint: '/api/bi/datasets',
    perm: 'bi:dataset',
    columns: [
      { key: 'name', label: '名称' },
      { key: 'kind', label: '数据类型' },
      { key: 'dimension', label: '默认维度' },
    ],
    fields: [
      { name: 'name', label: '数据集名称', type: 'text', required: true },
      {
        name: 'kind',
        label: '数据类型',
        type: 'select',
        required: true,
        options: [
          ['sales', '销售'],
          ['profit', '利润'],
          ['inventory', '库存'],
          ['purchase', '采购'],
          ['upload', '导入数据'],
        ].filter(([value])=>value!=='profit' || canFinance).map(([value, label]) => ({ value: value!, label })),
      },
      {
        name: 'dimension',
        label: '默认维度',
        type: 'text',
        placeholder: '留空使用该类型默认维度；导入数据填写实际列名',
        help: '销售可用day/store/sku等；利润day/store/order；库存sku/warehouse；采购supplier/warehouse/day；导入数据使用CSV/XLSX列名。',
      },
      {
        name: 'source_id',
        label: '导入数据源（仅导入类型需要）',
        type: 'remoteSelect',
        remote: { endpoint: '/api/bi/sources' },
      },
    ],
  };
  return <BusinessPage spec={spec} />;
}
function Analysis() {
  const { message } = App.useApp();
  const datasets = useOptions('/api/bi/datasets');
  const [id, setId] = useState<number>();
  const storeId = useUiStore((s) => s.storeId);
  const available = useQuery<{ dimensions: string[]; metrics: string[] }>({
    queryKey: ['bi-dataset-options', id],
    queryFn: () => api.get(`/api/bi/datasets/${id}/options`),
    enabled: !!id,
  });
  const dimensionOptions = (available.data?.dimensions ?? []).map((value) => ({
    value,
    label: dimensions.find((d) => d.value === value)?.label ?? value,
  }));
  const metricOptions = (available.data?.metrics ?? []).map((value) => ({
    value,
    label: metrics.find((m) => m.value === value)?.label ?? value,
  }));
  const [dimension, setDimension] = useState('day');
  const [metric, setMetric] = useState('sales');
  const [type, setType] = useState('bar');
  const [name, setName] = useState('');
  const [data, setData] = useState<any>();
  const [busy, setBusy] = useState(false);
  const selection = useRef('');
  selection.current = `${id}:${dimension}:${metric}:${storeId}`;
  useEffect(() => {
    if (!available.data) return;
    if (!available.data.dimensions.includes(dimension))
      setDimension(available.data.dimensions[0] ?? '');
    if (!available.data.metrics.includes(metric))
      setMetric(available.data.metrics[0] ?? '');
  }, [available.data, dimension, metric]);
  useEffect(() => setData(undefined), [id, dimension, metric, storeId]);
  const run = async () => {
    if (!id) return;
    setBusy(true);
    try {
      const requested = selection.current;
      const result = await api.post('/api/bi/query', {
        dataset_id: id,
        dimension,
        metric,
        store_id: storeId ?? undefined,
      });
      if (selection.current === requested) setData(result);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PageContainer
      title="自助分析"
      desc="选择数据集、维度和指标，预览图表后保存；50 种类型与指标组合可直接使用。"
    >
      {available.error && <Alert type="warning" showIcon message={(available.error as Error).message} style={{marginBottom:12}}/>}
      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          placeholder="选择数据集"
          style={{ width: 220 }}
          options={datasets.options.filter(option=>option.raw.can_query!==false)}
          onChange={setId}
        />
        <Select
          value={dimension}
          style={{ width: 140 }}
          options={dimensionOptions}
          onChange={setDimension}
        />
        <Select
          value={metric}
          style={{ width: 150 }}
          options={metricOptions}
          onChange={setMetric}
        />
        <Select
          value={type}
          style={{ width: 140 }}
          options={chartTypes}
          onChange={setType}
        />
        <Button
          type="primary"
          loading={busy}
          disabled={!id || available.isPending || available.isError || !dimension || !metric}
          onClick={() => void run()}
        >
          运行分析
        </Button>
        <Input
          placeholder="图表名称"
          value={name}
          onChange={(e) => setName(e.target.value)}
          style={{ width: 180 }}
        />
        <PermissionGate perm="bi:analysis:write">
          <Button
            disabled={!data || !name || !id}
            onClick={async () => {
              await api.post('/api/bi/charts', {
                name,
                dataset_id: id,
                dimension,
                metric,
                chart_type: type,
              });
              message.success('图表已保存，可加入驾驶舱');
            }}
          >
            保存图表
          </Button>
        </PermissionGate>
      </Space>
      {data && (
        <>
          <ChartCard
            title={name || '分析结果'}
            option={option(data.items, metric, type)}
            height={360}
          />
          <Table
            size="small"
            rowKey={(_, i) => String(i)}
            dataSource={data.items}
            scroll={{ x: 1200 }}
            columns={Object.keys(data.items[0] ?? {})
              .filter((k) => k !== 'id')
              .map((k) => ({
                title:
                  metrics.find((m) => m.value === k)?.label ??
                  (k === 'name' ? '维度' : k),
                dataIndex: k,
                width: 140,
                render: (v) =>
                  typeof v === 'number'
                    ? v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
                    : String(v ?? ''),
              }))}
          />
        </>
      )}
    </PageContainer>
  );
}
function Dashboards() {
  const dashboards = useOptions('/api/bi/dashboards');
  const [id, setId] = useState<number>();
  const storeId = useUiStore((s) => s.storeId);
  const q = useQuery({
    queryKey: ['bi-dashboard', id, storeId],
    queryFn: () => api.get<any>(`/api/bi/dashboards/${id}/view`),
    enabled: !!id,
  });
  return (
    <>
      <BusinessPage
        spec={{
          title: '驾驶舱',
          desc: '从已保存图表组合经营驾驶舱，选择驾驶舱即可查看实时数据。',
          endpoint: '/api/bi/dashboards',
          perm: 'bi:dashboard',
          columns: [
            { key: 'name', label: '名称' },
            { key: 'chart_ids', label: '图表编号' },
          ],
          fields: [
            { name: 'name', label: '驾驶舱名称', type: 'text', required: true },
            {
              name: 'chart_ids',
              label: '加入图表',
              type: 'remoteMultiSelect',
              required: true,
              remote: { endpoint: '/api/bi/charts' },
            },
          ],
        }}
      />
      <Space style={{ margin: '16px 0' }}>
        <Select
          placeholder="选择驾驶舱"
          style={{ width: 260 }}
          options={dashboards.options}
          onDropdownVisibleChange={() => void dashboards.refetch?.()}
          onChange={setId}
        />
        <Button onClick={() => void q.refetch()} disabled={!id}>
          刷新
        </Button>
      </Space>
      {q.error && <Alert type="error" message={q.error.message} />}
      {q.data?.hidden_charts > 0 && (
        <Alert
          type="info"
          showIcon
          message={`已隐藏 ${q.data.hidden_charts} 张无查看权限的利润图表`}
          style={{ marginBottom: 16 }}
        />
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(360px,1fr))',
          gap: 16,
        }}
      >
        {q.data?.charts.map((c: any) => (
          <ChartCard
            key={c.id}
            title={c.name}
            option={option(c.data.items, c.metric, c.chart_type)}
          />
        ))}
      </div>
    </>
  );
}
function Sources() {
  const { message } = App.useApp();
  const [revision, setRevision] = useState(0);
  return (
    <>
      <PermissionGate perm="bi:datasource:write">
        <Upload
          accept=".csv,.xlsx"
          showUploadList={false}
          beforeUpload={async (file) => {
            try {
              await api.upload('/api/bi/sources/import', file);
              setRevision((v) => v + 1);
              message.success('数据源已导入');
            } catch (e) {
              message.error((e as Error).message);
            }
            return false;
          }}
        >
          <Button type="primary" style={{ marginBottom: 16 }}>
            导入 CSV / XLSX 数据源
          </Button>
        </Upload>
      </PermissionGate>
      <BusinessPage
        key={revision}
        spec={{
          title: '数据源',
          desc: '导入第三方系统导出的 CSV / XLSX 数据，供自助分析使用；不会连接未经配置的外部数据库。',
          endpoint: '/api/bi/sources',
          perm: 'bi:datasource',
          readOnly: true,
          columns: [
            { key: 'name', label: '数据源名称' },
            { key: 'kind', label: '类型' },
            { key: 'columns', label: '字段' },
            { key: 'created_at', label: '导入时间', kind: 'date' },
          ],
        }}
      />
    </>
  );
}
