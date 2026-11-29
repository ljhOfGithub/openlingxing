/** 库存模块页面路由：仓库（父级）→ 库存查询 / 流水 / 出入库 / 调拨 / 盘点 / 调整 / 质检 / 扫码收货 / AWD；统计组 → 库存报表 */
import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [
  { path: '/inventory/warehouses', name: '仓库列表', group: 'supply', order: 15, perm: 'supply:warehouse:read', component: lazy(() => import('./WarehousesPage.tsx')) },
  { path: '/inventory/stock', name: '库存查询', group: 'supply', order: 1, parent: '/inventory/warehouses', perm: 'supply:stock:read', component: lazy(() => import('./StockPage.tsx')) },
  { path: '/inventory/movements', name: '库存流水', group: 'supply', order: 2, parent: '/inventory/warehouses', perm: 'supply:stock:read', component: lazy(() => import('./MovementsPage.tsx')) },
  { path: '/inventory/stock-in-orders', name: '其他入库单', group: 'supply', order: 3, parent: '/inventory/warehouses', perm: 'supply:stock_doc:read', component: lazy(() => import('./StockDocPage.tsx')) },
  { path: '/inventory/stock-out-orders', name: '其他出库单', group: 'supply', order: 4, parent: '/inventory/warehouses', perm: 'supply:stock_doc:read', component: lazy(() => import('./StockOutPage.tsx')) },
  { path: '/inventory/transfer-orders', name: '调拨单', group: 'supply', order: 5, parent: '/inventory/warehouses', perm: 'supply:stock_doc:read', component: lazy(() => import('./TransferPage.tsx')) },
  { path: '/inventory/stocktaking-orders', name: '盘点单', group: 'supply', order: 6, parent: '/inventory/warehouses', perm: 'supply:stock_doc:read', component: lazy(() => import('./StocktakingPage.tsx')) },
  { path: '/inventory/adjustment-orders', name: '库存调整', group: 'supply', order: 7, parent: '/inventory/warehouses', perm: 'supply:stock_doc:read', component: lazy(() => import('./AdjustmentPage.tsx')) },
  { path: '/inventory/quality-checks', name: '质检管理', group: 'supply', order: 8, parent: '/inventory/warehouses', perm: 'supply:stock_doc:read', component: lazy(() => import('./QualityPage.tsx')) },
  { path: '/inventory/receive', name: '扫码收货', group: 'supply', order: 9, parent: '/inventory/warehouses', perm: 'supply:stock_doc:write', component: lazy(() => import('./ReceivePage.tsx')) },
  { path: '/inventory/awd-tasks', name: 'AWD 库存', group: 'supply', order: 10, parent: '/inventory/warehouses', perm: 'supply:awd:read', component: lazy(() => import('./AwdPage.tsx')) },
  { path: '/stats/inventory-report', name: '库存报表', group: 'stats', order: 2, perm: 'stats:inventory_report:read', component: lazy(() => import('./InventoryReportPage.tsx')) },
];
