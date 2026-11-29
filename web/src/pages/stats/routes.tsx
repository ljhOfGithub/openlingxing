import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
export const routes: RouteDef[] = [
  ['sales', '销量统计', 'ops', 'ops:sales_stat:read'],
  ['sales-board', '销售看板', 'ops', 'ops:sales_board:read'],
  ['products', '产品表现', 'stats', 'stats:product_performance:read'],
  ['returns', '退货分析', 'ops', 'ops:returns:read'],
  ['custom', '自定义报表', 'stats', 'stats:custom_report:read'],
].map(([p, name, group, perm], order) => ({
  path: `/stats/${p}`,
  name: name!,
  group: group as 'ops' | 'stats',
  perm,
  order,
  component: lazy(() => import('./Pages.tsx')),
}));
