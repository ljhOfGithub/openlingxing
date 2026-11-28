import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';

export const routes: RouteDef[] = [
  { path: '/approvals', name: '审批工作台', group: 'home', order: 20, perm: 'home:approval:read', component: lazy(() => import('./ApprovalsPage.tsx')) },
  { path: '/system/notifications', name: '消息中心', group: 'system', order: 1, perm: 'home:notification:read', component: lazy(() => import('./NotificationsPage.tsx')) },
  { path: '/system/profile', name: '个人中心', group: 'system', order: 2, hideInMenu: true, component: lazy(() => import('./ProfilePage.tsx')) },
  { path: '/system/departments', name: '组织架构', group: 'system', order: 10, perm: 'system:department:read', component: lazy(() => import('./DepartmentsPage.tsx')) },
  { path: '/system/users', name: '用户管理', group: 'system', order: 11, perm: 'system:user:read', component: lazy(() => import('./UsersPage.tsx')) },
  { path: '/system/roles', name: '角色权限', group: 'system', order: 12, perm: 'system:role:read', component: lazy(() => import('./RolesPage.tsx')) },
  { path: '/system/approval-flows', name: '审批流设置', group: 'system', order: 13, perm: 'system:approval_flow:read', component: lazy(() => import('./ApprovalFlowsPage.tsx')) },
  { path: '/platform/stores', name: '平台与店铺', group: 'platform', order: 1, perm: 'platform:store:read', component: lazy(() => import('./StoresPage.tsx')) },
  { path: '/system/tags', name: '标签管理', group: 'system', order: 20, perm: 'system:tag:read', component: lazy(() => import('./TagsPage.tsx')) },
  { path: '/system/dictionaries', name: '数据字典', group: 'system', order: 21, perm: 'system:dict:read', component: lazy(() => import('./DictionariesPage.tsx')) },
  { path: '/system/exchange-rates', name: '币种汇率', group: 'system', order: 22, perm: 'system:currency:read', component: lazy(() => import('./ExchangeRatesPage.tsx')) },
  { path: '/system/settings', name: '系统设置', group: 'system', order: 23, perm: 'system:setting:read', component: lazy(() => import('./SettingsPage.tsx')) },
  { path: '/system/notification-settings', name: '通知设置', group: 'system', order: 24, perm: 'system:notification_setting:read', component: lazy(() => import('./NotificationSettingsPage.tsx')) },
  { path: '/system/open-api', name: '开放平台', group: 'system', order: 30, perm: 'system:openapi:read', component: lazy(() => import('./OpenApiPage.tsx')) },
  { path: '/system/subscription', name: '订阅套餐', group: 'system', order: 31, perm: 'system:subscription:read', component: lazy(() => import('./SubscriptionPage.tsx')) },
  { path: '/system/import-exports', name: '导入导出中心', group: 'system', order: 32, perm: 'system:import_export:read', component: lazy(() => import('./ImportExportsPage.tsx')) },
  { path: '/system/audit-logs', name: '操作日志', group: 'system', order: 40, perm: 'system:audit_log:read', component: lazy(() => import('./AuditLogsPage.tsx')) },
  { path: '/system/jobs', name: '任务调度', group: 'system', order: 41, perm: 'system:job:read', component: lazy(() => import('./JobsPage.tsx')) },
];
