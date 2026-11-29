import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [
  { path: '/purchase/orders', name: '采购单', group: 'supply', order: 10, perm: 'supply:purchase_order:read', component: lazy(() => import('./PurchaseOrdersPage.tsx')) },
  { path: '/purchase/plans', name: '采购计划', group: 'supply', order: 11, parent: '/purchase/orders', perm: 'supply:purchase_order:read', component: lazy(() => import('./PurchasePlansPage.tsx')) },
  { path: '/purchase/suppliers', name: '供应商', group: 'supply', order: 12, parent: '/purchase/orders', perm: 'supply:supplier:read', component: lazy(() => import('./SuppliersPage.tsx')) },
  { path: '/purchase/contracts', name: '合同模板', group: 'supply', order: 13, parent: '/purchase/orders', perm: 'supply:contract:read', component: lazy(() => import('./ContractsPage.tsx')) },
  { path: '/purchase/payment-requests', name: '请款付款', group: 'supply', order: 14, parent: '/purchase/orders', perm: 'supply:payment_request:read', component: lazy(() => import('./PaymentRequestsPage.tsx')) },
  { path: '/purchase/returns', name: '采购退换货', group: 'supply', order: 15, parent: '/purchase/orders', perm: 'supply:purchase_return:read', component: lazy(() => import('./PurchaseReturnsPage.tsx')) },
  { path: '/purchase/processing', name: '委外加工', group: 'supply', order: 16, parent: '/purchase/orders', perm: 'supply:processing:read', component: lazy(() => import('./ProcessingPage.tsx')) },
  { path: '/stats/purchase-report', name: '采购报表', group: 'stats', order: 3, perm: 'stats:purchase_report:read', component: lazy(() => import('./PurchaseReportPage.tsx')) },
];
