import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
export const routes: RouteDef[] = [
  {
    path: '/warnings/events',
    name: '预警中心',
    group: 'system',
    perm: 'system:warning_event:read',
    order: 50,
    component: lazy(() => import('./Pages.tsx')),
  },
  {
    path: '/warnings/rules',
    name: '预警规则',
    group: 'system',
    perm: 'system:warning_rule:read',
    order: 51,
    component: lazy(() => import('./Pages.tsx')),
  },
];
