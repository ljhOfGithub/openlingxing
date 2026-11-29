import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
export const routes: RouteDef[] = [
  ['keywords', '关键词排名', 'keyword_monitor'],
  ['competitors', '竞品监控', 'competitor'],
  ['hijackers', '跟卖提醒', 'hijacker'],
  ['new-arrivals', '竞品上新', 'new_arrival'],
  ['repricers', '自动调价', 'repricer'],
  ['pricing', '定价利润试算', 'pricing_calc'],
  ['patents', '外观专利记录', 'patent'],
].map(([path, name, perm], order) => ({
  path: `/tools/${path}`,
  name: name!,
  group: 'tools',
  perm: `tools:${perm}:read`,
  order,
  component: lazy(() => import('./Pages.tsx')),
}));
