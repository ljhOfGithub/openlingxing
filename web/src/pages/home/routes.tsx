import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [{ path: '/', name: '经营看板', group: 'home', order: 1, perm: 'home:dashboard:read', component: lazy(() => import('./DashboardPage.tsx')) }];
