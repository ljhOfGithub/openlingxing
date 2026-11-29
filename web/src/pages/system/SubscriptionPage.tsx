import { App, Button, Card, Tag } from 'antd';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { Money } from '../../components/format.tsx';

interface Plan {
  code: string;
  name: string;
  price_monthly: number;
  seats_included: number;
  order_limit: number | null;
  features: string[];
  is_current: boolean;
}

export default function SubscriptionPage() {
  const q = useGet<{ plans: Plan[]; current: { plan_code: string; seats: number; status: string; renews_at: string } | null; usage: { seats_used: number; seats_limit: number; orders_month: number } }>('/api/system/subscription');
  const { message, modal } = App.useApp();
  const switchPlan = (plan: Plan) =>
    modal.confirm({
      title: `模拟切换到「${plan.name}」？`,
      content: `示例月费 ¥${plan.price_monthly.toLocaleString()}，含 ${plan.seats_included} 个账号。仅更新本地配置，不会实际扣费。`,
      onOk: async () => {
        await api.put('/api/system/subscription', { plan_code: plan.code, seats: plan.seats_included });
        message.success('模拟套餐已切换');
        q.refetch();
      },
    });
  const usage = q.data?.usage;
  return (
    <PageContainer title="订阅套餐" desc="本地套餐演示：切换仅更新账号与订单额度配置，不会实际扣费。">
      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <div className="stat-card"><div className="accent" style={{ background: '#2563eb' }} /><div className="label">当前套餐</div><div className="value">{q.data?.plans.find((p) => p.code === q.data?.current?.plan_code)?.name ?? '-'}<span style={{ fontSize: 12, fontWeight: 400, marginLeft: 8 }}>{q.data?.current?.status === 'active' ? <Tag color="green">生效中</Tag> : null}</span></div><div className="sub"><span className="muted">下次续费 {q.data?.current?.renews_at ?? '-'}</span></div></div>
        <div className="stat-card"><div className="accent" style={{ background: '#8b5cf6' }} /><div className="label">已用账号</div><div className="value">{usage?.seats_used ?? 0} <span style={{ fontSize: 13, fontWeight: 400 }}>/ {usage?.seats_limit ?? 0}</span></div></div>
        <div className="stat-card"><div className="accent" style={{ background: '#f97316' }} /><div className="label">本月订单</div><div className="value">{usage?.orders_month?.toLocaleString() ?? 0}</div></div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
        {(q.data?.plans ?? []).map((plan) => (
          <Card key={plan.code} size="small" title={plan.name} extra={plan.is_current ? <Tag color="green">当前</Tag> : null}>
            <div style={{ fontSize: 28, fontWeight: 700 }}><Money value={plan.price_monthly} compact={false} /><span style={{ fontSize: 12, fontWeight: 400 }}> / 月</span></div>
            <ul style={{ paddingLeft: 18, color: '#475569', fontSize: 13, lineHeight: 1.9, marginTop: 8 }}>
              <li>含 {plan.seats_included} 个账号</li>
              <li>{plan.order_limit ? `每月 ${plan.order_limit.toLocaleString()} 单以内` : '订单量不限'}</li>
              {plan.features.map((f) => (<li key={f}>{f}</li>))}
            </ul>
            <PermissionGate perm="system:subscription:write">
              <Button type={plan.is_current ? 'default' : 'primary'} block disabled={plan.is_current} onClick={() => switchPlan(plan)}>
                {plan.is_current ? '使用中' : '模拟切换套餐'}
              </Button>
            </PermissionGate>
          </Card>
        ))}
      </div>
    </PageContainer>
  );
}
