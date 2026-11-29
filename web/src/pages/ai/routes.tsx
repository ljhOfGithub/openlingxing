import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
export const routes: RouteDef[] = [
  ['content', 'AI 内容创作', 'content'],
  ['review-analysis', '评论分析', 'review_analysis'],
  ['email', '邮件助手', 'email'],
  ['chat', 'AI 助手', 'chat'],
  ['ask-data', 'AI 问数', 'ask_data'],
  ['ads', '广告建议', 'ads'],
].map(([path, name, perm], order) => ({
  path: `/ai/${path}`,
  name: name!,
  group: 'ai',
  perm: `ai:${perm}:read`,
  order,
  component: lazy(() => import('./Pages.tsx')),
}));
