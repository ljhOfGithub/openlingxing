import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [
  {
    path: '/logistics/carriers',
    name: '物流商',
    group: 'logistics',
    order: 1,
    perm: 'logistics:carrier:read',
    component: lazy(() => import('./CarriersPage.tsx')),
  },
  {
    path: '/logistics/channels',
    name: '物流渠道',
    group: 'logistics',
    order: 2,
    perm: 'logistics:channel:read',
    component: lazy(() => import('./ChannelsPage.tsx')),
  },
  {
    path: '/logistics/freight-templates',
    name: '运费模板',
    group: 'logistics',
    order: 3,
    perm: 'logistics:freight_template:read',
    component: lazy(() => import('./FreightTemplatesPage.tsx')),
  },
  {
    path: '/logistics/trial',
    name: '运费试算 / 比价',
    group: 'logistics',
    order: 4,
    perm: 'logistics:freight_trial:read',
    component: lazy(() => import('./FreightTrialPage.tsx')),
  },
  {
    path: '/logistics/first-leg-orders',
    name: '头程物流单',
    group: 'logistics',
    order: 5,
    perm: 'logistics:first_leg:read',
    component: lazy(() => import('./FirstLegPage.tsx')),
  },
  {
    path: '/logistics/tracking',
    name: '物流轨迹',
    group: 'logistics',
    order: 6,
    perm: 'logistics:tracking:read',
    component: lazy(() => import('./TrackingPage.tsx')),
  },
  {
    path: '/logistics/reconciliations',
    name: '物流对账',
    group: 'logistics',
    order: 7,
    perm: 'logistics:reconciliation:read',
    component: lazy(() => import('./ReconciliationsPage.tsx')),
  },
];
