import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  App,
  Button,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Alert,
} from 'antd';
import { PageContainer } from '../../components/PageContainer.tsx';
import { ChartCard } from '../../components/ChartCard.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { api } from '../../api/client.ts';
import { useUiStore } from '../../stores/auth.ts';
import { Money, Num } from '../../components/format.tsx';
import { RISK, REPLENISH_CHANNELS, dictOptions } from '@shared/dicts/logistics';

type Suggestion = {
  sku_id: number;
  sku: string;
  sku_name: string;
  scope: string;
  target_id: number;
  target_name: string;
  available: number;
  inbound: number;
  on_order: number;
  velocity: { weighted: number };
  days_of_cover: number | null;
  stockout_risk: string;
  recommended_channel: string;
  channels: Array<{
    channel: string;
    channel_name: string;
    suggest_qty: number;
    est_freight_cny: number;
    lead_total_days: number;
  }>;
};
type Simulation = {
  series: Array<{ day: string; stock: number }>;
  stockout_days: number;
  suggestion_qty: number;
  plan: { arrive_day: number };
};
export default function ReplenishmentPage() {
  const { message } = App.useApp();
  const storeId = useUiStore((s) => s.storeId);
  const [scope, setScope] = useState('fba');
  const [channel, setChannel] = useState('air');
  const [selected, setSelected] = useState<Suggestion[]>([]);
  const [simulating, setSimulating] = useState<Suggestion | null>(null);
  const [qty, setQty] = useState(0);
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['replenishment', scope, storeId],
    queryFn: () =>
      api.get<{
        items: Suggestion[];
        summary: { high_risk: number; shortage: number };
      }>('/api/replenishment/suggestions', { scope }),
  });
  useEffect(() => {
    setSelected([]);
    setSimulating(null);
    setSimulation(null);
  }, [scope, storeId]);
  const plan = async () => {
    setBusy(true);
    try {
      const items = selected
        .map((r) => ({
          sku_id: r.sku_id,
          target_id: r.target_id,
          qty: r.channels.find((c) => c.channel === channel)!.suggest_qty,
        }))
        .filter((i) => i.qty > 0);
      if (!items.length) {
        message.warning('所选渠道没有需要补货的商品');
        return;
      }
      await api.post('/api/replenishment/plans', {
        name: `${new Date().toISOString().slice(0, 10)} 补货计划`,
        scope,
        channel,
        items,
      });
      message.success('已生成补货计划，可在补货计划页面转换单据');
      setSelected([]);
    } catch (e) {
      message.error(e instanceof Error ? e.message : '创建计划失败');
    } finally {
      setBusy(false);
    }
  };
  const simulate = async () => {
    if (!simulating) return;
    setBusy(true);
    try {
      setSimulation(
        await api.post<Simulation>('/api/replenishment/simulate', {
          sku_id: simulating.sku_id,
          scope,
          target_id: simulating.target_id,
          plan_qty: qty,
          channel,
        }),
      );
    } catch (e) {
      message.error(e instanceof Error ? e.message : '试算失败');
    } finally {
      setBusy(false);
    }
  };
  return (
    <PageContainer
      title="补货建议"
      desc="根据近 7 / 14 / 30 / 90 天销量、库存、采购周期及渠道时效计算建议；预测结果用于计划参考。"
    >
      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          aria-label="补货范围"
          value={scope}
          style={{ width: 180 }}
          options={[
            { value: 'fba', label: 'FBA 店铺' },
            { value: 'local', label: '本地仓' },
            { value: 'overseas', label: '海外仓' },
          ]}
          onChange={(v) => {
            setScope(v);
            setSelected([]);
          }}
        />
        <Select
          aria-label="运输渠道"
          value={channel}
          style={{ width: 140 }}
          options={dictOptions(REPLENISH_CHANNELS)}
          onChange={setChannel}
        />
        <Button loading={query.isFetching} onClick={() => void query.refetch()}>
          刷新建议
        </Button>
        <PermissionGate perm="supply:replenishment:write">
          <Button
            type="primary"
            disabled={!selected.length}
            loading={busy}
            onClick={() => void plan()}
          >
            生成补货计划（{selected.length}）
          </Button>
        </PermissionGate>
        <span>
          缺货商品 {query.data?.summary.shortage ?? 0} · 高风险{' '}
          {query.data?.summary.high_risk ?? 0}
        </span>
      </Space>
      {query.error && (
        <Alert type="error" showIcon message={query.error.message} />
      )}
      <Table<Suggestion>
        rowKey={(r) => `${r.sku_id}-${r.target_id}`}
        size="small"
        loading={query.isLoading}
        dataSource={query.data?.items ?? []}
        scroll={{ x: 1300 }}
        rowSelection={{
          selectedRowKeys: selected.map((r) => `${r.sku_id}-${r.target_id}`),
          onChange: (_, rows) => setSelected(rows),
        }}
        pagination={{ pageSize: 20, showSizeChanger: true }}
        columns={[
          { title: 'SKU', dataIndex: 'sku', width: 140 },
          { title: '品名', dataIndex: 'sku_name', width: 200, ellipsis: true },
          { title: '店铺 / 仓库', dataIndex: 'target_name', width: 180 },
          {
            title: '加权日均销量',
            key: 'velocity',
            width: 120,
            render: (_, r) => <Num value={r.velocity.weighted} digits={2} />,
          },
          {
            title: '可用 / 在途',
            key: 'stock',
            width: 110,
            render: (_, r) => `${r.available} / ${r.inbound}`,
          },
          {
            title: '可售天数',
            dataIndex: 'days_of_cover',
            width: 90,
            render: (v) => v ?? '无销量',
          },
          {
            title: '风险',
            dataIndex: 'stockout_risk',
            width: 100,
            render: (v: string) => (
              <Tag color={RISK[v]?.color}>{RISK[v]?.label}</Tag>
            ),
          },
          {
            title: '建议补货',
            key: 'qty',
            width: 100,
            render: (_, r) => (
              <b>
                {r.channels.find((c) => c.channel === channel)?.suggest_qty}
              </b>
            ),
          },
          {
            title: '预计运费',
            key: 'freight',
            width: 110,
            render: (_, r) => (
              <Money
                value={
                  r.channels.find((c) => c.channel === channel)?.est_freight_cny
                }
              />
            ),
          },
          {
            title: '总时效（天）',
            key: 'lead',
            width: 110,
            render: (_, r) =>
              r.channels.find((c) => c.channel === channel)?.lead_total_days,
          },
          {
            title: '操作',
            key: 'actions',
            width: 100,
            fixed: 'right',
            render: (_, r) => (
              <Button
                type="link"
                onClick={() => {
                  setSimulating(r);
                  setSimulation(null);
                  setQty(
                    r.channels.find((c) => c.channel === channel)!.suggest_qty,
                  );
                }}
              >
                库存试算
              </Button>
            ),
          },
        ]}
      />
      <Modal
        open={!!simulating}
        title={`${simulating?.sku ?? ''} · 未来 90 天库存试算`}
        width={950}
        onCancel={() => setSimulating(null)}
        footer={<Button onClick={() => setSimulating(null)}>关闭</Button>}
      >
        <Space style={{ marginBottom: 16 }}>
          补货数量{' '}
          <InputNumber min={0} value={qty} onChange={(v) => setQty(v ?? 0)} />
          <Button loading={busy} type="primary" onClick={() => void simulate()}>
            开始试算
          </Button>
        </Space>
        {simulation && (
          <>
            <Alert
              type="info"
              message={`预计第 ${simulation.plan.arrive_day} 天到货；预计缺货 ${simulation.stockout_days} 天；本渠道建议补货 ${simulation.suggestion_qty} 件。`}
            />
            <ChartCard
              title="库存变化"
              option={{
                tooltip: { trigger: 'axis' },
                xAxis: {
                  type: 'category',
                  data: simulation.series.map((p) => p.day),
                },
                yAxis: { type: 'value', name: '件' },
                series: [
                  {
                    type: 'line',
                    data: simulation.series.map((p) => p.stock),
                    smooth: false,
                  },
                ],
              }}
            />
          </>
        )}
      </Modal>
    </PageContainer>
  );
}
