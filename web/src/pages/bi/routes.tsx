import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
export const routes: RouteDef[] = [
  ['analysis', '自助分析', 'analysis'],
  ['dashboards', '经营驾驶舱', 'dashboard'],
  ['datasets', '数据集', 'dataset'],
  ['sources', '数据源', 'datasource'],
].map(([path, name, perm], order) => ({
  path: `/bi/${path}`,
  name: name!,
  group: 'bi',
  perm: `bi:${perm}:read`,
  order,
  component: lazy(() => import('./Pages.tsx')),
}));
