import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [
  {
    path: '/supply/replenishment',
    name: '补货建议',
    group: 'supply',
    order: 2,
    perm: 'supply:replenishment:read',
    component: lazy(() => import('./ReplenishmentPage.tsx')),
  },
  {
    path: '/supply/replenishment-plans',
    name: '补货计划',
    group: 'supply',
    order: 3,
    parent: '/supply/replenishment',
    perm: 'supply:replenishment:read',
    component: lazy(() => import('./ReplenishmentPlansPage.tsx')),
  },
];
