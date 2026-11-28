import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [
  { path: '/sales/listings', name: 'Listing 管理', group: 'ops', order: 1, perm: 'ops:listing:read', component: lazy(() => import('./ListingsPage.tsx')) },
  { path: '/sales/orders', name: '订单管理', group: 'ops', order: 2, perm: 'ops:order:read', component: lazy(() => import('./OrdersPage.tsx')) },
  { path: '/sales/fbm-orders', name: '自发货订单', group: 'ops', order: 3, perm: 'ops:fbm_order:read', component: lazy(() => import('./FbmOrdersPage.tsx')) },
  { path: '/sales/order-rules', name: '自发货订单规则', group: 'ops', order: 4, parent: '/sales/fbm-orders', perm: 'ops:order_rule:read', component: lazy(() => import('./OrderRulesPage.tsx')) },
  { path: '/sales/waves', name: '波次拣货', group: 'ops', order: 5, parent: '/sales/fbm-orders', perm: 'supply:wave:read', component: lazy(() => import('./WavesPage.tsx')) },
  { path: '/sales/promotions', name: '促销活动', group: 'ops', order: 6, perm: 'ops:promotion:read', component: lazy(() => import('./PromotionsPage.tsx')) },
  { path: '/sales/customers', name: '客户列表', group: 'ops', order: 7, perm: 'ops:customer:read', component: lazy(() => import('./CustomersPage.tsx')) },
  { path: '/sales/removal-orders', name: '移除订单', group: 'supply', order: 21, perm: 'supply:shipment:read', component: lazy(() => import('./RemovalOrdersPage.tsx')) },
  { path: '/sales/ops-logs', name: '运营日志', group: 'tools', order: 30, perm: 'tools:ops_log:read', component: lazy(() => import('./OpsLogsPage.tsx')) },
];
