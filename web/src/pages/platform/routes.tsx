import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
export const routes: RouteDef[] = [
  ['templates', '刊登模板', 'publish_template'],
  ['publish', '本地刊登草稿', 'publish_task'],
  ['stock-rules', '库存同步规则', 'stock_sync'],
  ['stocking', '平台仓备货', 'platform_warehouse'],
  ['sync-runs', '数据同步', 'sync'],
].map(([path, name, perm], order) => ({
  path: `/platform/${path}`,
  name: name!,
  group: 'platform',
  perm: `platform:${perm}:read`,
  order,
  component: lazy(() => import('./Pages.tsx')),
}));
