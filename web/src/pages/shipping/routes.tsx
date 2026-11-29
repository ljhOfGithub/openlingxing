import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [
  {
    path: '/shipping/fba',
    name: 'FBA 发货',
    group: 'supply',
    order: 20,
    perm: 'supply:shipment:read',
    component: lazy(() => import('./FbaShipmentsPage.tsx')),
  },
  {
    path: '/shipping/overseas',
    name: '海外仓备货单',
    group: 'supply',
    order: 21,
    parent: '/shipping/fba',
    perm: 'supply:overseas_stocking:read',
    component: lazy(() => import('./OverseasStockingPage.tsx')),
  },
];
