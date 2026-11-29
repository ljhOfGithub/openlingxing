import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
const entries = [
  ['dashboard', '广告仪表盘', 'dashboard'],
  ['campaigns', '广告活动', 'campaign'],
  ['groups', '广告组', 'campaign'],
  ['targets', '关键词与投放', 'keyword'],
  ['report', '广告报告', 'report'],
  ['analysis', '四象限分析', 'report'],
  ['research', '搜索词与词根', 'research'],
  ['library', '关键词词库', 'library'],
  ['budgets', '预算管理', 'budget'],
  ['rules', '自动规则', 'rule'],
  ['dayparting', '分时策略', 'dayparting'],
  ['rank-grabs', '关键词抢位', 'rank_grab'],
  ['logs', '操作日志', 'ad_log'],
  ['amc', 'AMC 事件分析', 'amc'],
  ['audiences', 'AMC 本地人群', 'ai_manage'],
  ['ai-manage', '智能广告托管', 'rule'],
];
export const routes: RouteDef[] = entries.map(([path, name, perm], order) => ({
  path: `/ads/${path}`,
  name: name!,
  group: 'ads',
  perm: `ads:${perm}:read`,
  order,
  component: lazy(() => import('./Pages.tsx')),
}));
