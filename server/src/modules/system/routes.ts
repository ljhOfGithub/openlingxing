/**
 * 系统设置：组织架构 / 用户 / 角色 / 店铺 / 标签 / 字典 / 审批工作台 / 开放平台 / 订阅.
 * Mounted at /api/system.
 */
import { Hono } from 'hono';
import type { AppEnv } from '../../lib/http.ts';
import { org } from './routes/org.ts';
import { stores } from './routes/stores.ts';
import { approvals } from './routes/approvals.ts';
import { openapi } from './routes/openapi.ts';

const routes = new Hono<AppEnv>();
routes.route('/', org);
routes.route('/stores', stores);
routes.route('/approvals', approvals);
routes.route('/open', openapi);

export default routes;
export const label = '系统设置';
export const description = '组织、权限、店铺授权、审批流与开放平台';
