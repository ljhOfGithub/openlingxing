import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [
  { path: '/catalog/products', name: '产品管理', group: 'supply', order: 1, perm: 'supply:product:read', component: lazy(() => import('./ProductsPage.tsx')) },
  { path: '/catalog/skus', name: 'SKU 列表', group: 'supply', order: 1, parent: '/catalog/products', perm: 'supply:product:read', component: lazy(() => import('./SkusPage.tsx')) },
  { path: '/catalog/developments', name: '新品开发', group: 'supply', order: 2, parent: '/catalog/products', perm: 'supply:product_dev:read', component: lazy(() => import('./DevelopmentsPage.tsx')) },
  { path: '/catalog/supplier-links', name: '1688 商品配对', group: 'supply', order: 3, parent: '/catalog/products', perm: 'supply:alibaba_match:read', component: lazy(() => import('./SupplierLinksPage.tsx')) },
  { path: '/catalog/categories', name: '分类与品牌', group: 'supply', order: 4, parent: '/catalog/products', perm: 'supply:category:read', component: lazy(() => import('./CategoriesPage.tsx')) },
];
