import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, createHashRouter, Navigate, Outlet, useRouteError } from 'react-router-dom';
import { isPagesDemo } from '../demo/client.ts';
import { Alert, Button, Result, Spin } from 'antd';
import { GROUP_MAP, type RouteDef } from './menu.ts';
import { useAuthStore } from '../stores/auth.ts';
import { AppShell } from './AppShell.tsx';

/**
 * Route registry. Every page module exports its routes from `pages/<module>/routes.tsx`:
 *   export const routes: RouteDef[] = [{ path: '/purchase/orders', name: '采购单', group: 'supply', perm: 'supply:purchase_order:read', order: 10, component: lazy(() => import('./OrdersPage.tsx')) }];
 */
const modules = import.meta.glob('../pages/*/routes.tsx', { eager: true }) as Record<string, { routes: RouteDef[] }>;

export const allRoutes: RouteDef[] = Object.entries(modules)
  .flatMap(([file, m]) => (m.routes ?? []).map((r) => ({ ...r, file })))
  .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));

const Login = lazy(() => import('../pages/login/LoginPage.tsx'));

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="page-loading"><Spin size="large" /></div>}>{children}</Suspense>;
}

function Guard({ route }: { route: RouteDef }) {
  const user = useAuthStore((s) => s.user);
  const loaded = useAuthStore((s) => s.loaded);
  if (!loaded) return <div className="page-loading"><Spin size="large" /></div>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(route.path)}`} replace />;
  if (route.perm && !useAuthStore.getState().hasPerm(route.perm)) {
    return <Result status="403" title="403" subTitle={`没有访问「${route.name}」的权限`} extra={<Button href="/" type="primary">返回首页</Button>} />;
  }
  const Comp = route.component as ComponentType;
  return (
    <Lazy>
      <Comp />
    </Lazy>
  );
}

function RouteError() {
  const error = useRouteError() as { message?: string; status?: number };
  return (
    <Result
      status="error"
      title="页面加载失败"
      subTitle={error?.message ?? String(error)}
      extra={
        <Button type="primary" onClick={() => window.location.reload()}>
          重新加载
        </Button>
      }
    />
  );
}

export function buildRouter() {
  const createRouter = isPagesDemo ? createHashRouter : createBrowserRouter;
  return createRouter([
    { path: '/login', element: <Lazy><Login /></Lazy>, errorElement: <RouteError /> },
    {
      path: '/',
      element: <AppShell />,
      errorElement: <RouteError />,
      children: [
        ...allRoutes.map((r) => ({ path: r.path.replace(/^\//, ''), element: <Guard route={r} /> })),
        { index: true, element: allRoutes.find((r) => r.path === '/') ? <Guard route={allRoutes.find((r) => r.path === '/')!} /> : <Navigate to="/sales/listings" replace /> },
        { path: '*', element: <Result status="404" title="404" subTitle="页面不存在" extra={<Button href="/" type="primary">返回首页</Button>} /> },
      ],
    },
  ]);
}

export function findRoute(pathname: string): RouteDef | undefined {
  return allRoutes.find((r) => r.path === pathname);
}

export { GROUP_MAP, Alert };
