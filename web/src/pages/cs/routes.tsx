import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
export const routes: RouteDef[] = [
  ['messages', '邮件中心', 'message'],
  ['care-rules', '关怀邮件', 'care_email'],
  ['email-stats', '邮件统计', 'email_stat'],
  ['voice', '买家之声', 'voc'],
  ['reviews', 'Review 管理', 'review'],
  ['rma', 'RMA 退货', 'rma'],
  ['tickets', '售后工单', 'ticket'],
  ['invoices', '买家发票', 'invoice'],
].map(([path, name, perm], order) => ({
  path: `/cs/${path}`,
  name: name!,
  group: 'cs',
  perm: `cs:${perm}:read`,
  order,
  component: lazy(() => import('./Pages.tsx')),
}));
