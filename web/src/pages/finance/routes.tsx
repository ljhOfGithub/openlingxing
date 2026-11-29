import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
const entries = [
  ['profit', '利润报表', 'profit'],
  ['settlements', '结算中心', 'settlement'],
  ['payouts', '订单回款', 'payout'],
  ['accounts', '收款账户', 'payment_account'],
  ['withdrawals', '演示提现', 'withdrawal'],
  ['performance', '业绩报表', 'performance'],
  ['expenses', '费用管理', 'expense'],
  ['closes', '结账封存', 'close'],
  ['ad-invoices', '广告发票', 'ad_invoice'],
  ['integrations', '财务集成', 'finance_integration'],
];
export const routes: RouteDef[] = entries.map(([path, name, perm], order) => ({
  path: `/finance/${path}`,
  name: name!,
  group: 'finance',
  perm: `finance:${perm}:read`,
  order,
  component: lazy(() => import('./Pages.tsx')),
}));
