import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../../lib/http.ts';
import type { AppContext, AppEnv } from '../../../lib/http.ts';
import type { ApprovalLevel } from '../../../lib/approvals.ts';
import { cancelApproval, decide, getInstance, instanceTasks, listFlows, pendingFor } from '../../../lib/approvals.ts';
import { notify } from '../../../core/routes.ts';

export const approvals = new Hono<AppEnv>();

const DEFAULT_DOC_TYPES: Array<{ type: string; label: string; table: string }> = [
  { type: 'purchase_order', label: '采购单', table: 'purchase_orders' },
  { type: 'payment_request', label: '请款单', table: 'payment_requests' },
  { type: 'processing_order', label: '委外加工单', table: 'processing_orders' },
  { type: 'shipment', label: 'FBA 发货单', table: 'fba_shipments' },
  { type: 'overseas_stocking', label: '海外仓备货单', table: 'overseas_stocking_orders' },
  { type: 'transfer_order', label: '调拨单', table: 'transfer_orders' },
  { type: 'stock_in_order', label: '入库单', table: 'stock_in_orders' },
  { type: 'stock_out_order', label: '出库单', table: 'stock_out_orders' },
  { type: 'adjustment_order', label: '库存调整单', table: 'adjustment_orders' },
  { type: 'first_leg_order', label: '头程物流单', table: 'first_leg_orders' },
  { type: 'expense', label: '费用单', table: 'expenses' },
  { type: 'withdrawal', label: '提现', table: 'withdrawals' },
];
const extraDocTypes: typeof DEFAULT_DOC_TYPES = [];

/** Modules may register additional approvable document types. */
export function registerDocType(type: string, label: string, table: string): void {
  if (![...DEFAULT_DOC_TYPES, ...extraDocTypes].some((d) => d.type === type)) extraDocTypes.push({ type, label, table });
}

const docTypes = () => [...DEFAULT_DOC_TYPES, ...extraDocTypes];

approvals.get('/doc-types', (c) => ok(c, docTypes()));

const flowBody = z.object({
  doc_type: z.string().min(1),
  name: z.string().min(1, '请输入流程名称'),
  description: z.string().optional(),
  dept_id: z.number().nullable().optional(),
  levels: z
    .array(z.object({ name: z.string().optional(), approvers: z.array(z.object({ type: z.enum(['role', 'user', 'dept_manager']), id: z.number().optional() })).min(1, '每级至少一个审批人') }))
    .min(1, '至少一个审批层级'),
  enabled: z.boolean().optional(),
});

approvals.get('/flows', requirePerm('system:approval_flow:read'), (c) => {
  const flows = listFlows(c.get('db')).map((f) => ({ ...f, doc_type_label: docTypes().find((d) => d.type === f.doc_type)?.label ?? f.doc_type, dept_name: f.dept_id ? c.get('db').get<{ name: string }>('SELECT name FROM departments WHERE id = ?', f.dept_id)?.name : null }));
  return ok(c, flows);
});

approvals.post('/flows', requirePerm('system:approval_flow:write'), async (c) => {
  const body = await parseBody(c, flowBody);
  const db = c.get('db');
  if (listFlows(db).some((f) => f.doc_type === body.doc_type && f.dept_id === (body.dept_id ?? null))) throw badRequest('该单据类型已有审批流');
  return ok(c, db.insert('approval_flows', { ...body, dept_id: body.dept_id ?? null, enabled: body.enabled ?? true }), 201);
});

approvals.put('/flows/:id', requirePerm('system:approval_flow:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, flowBody.partial());
  return ok(c, db.update('approval_flows', idParam(c), body));
});

approvals.delete('/flows/:id', requirePerm('system:approval_flow:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('approval_flows', id)) throw notFound('审批流不存在');
  if (db.count('approval_instances', { flow_id: id, status: 'pending' })) throw badRequest('仍有进行中的审批单在使用该流程');
  db.delete('approval_flows', id);
  return ok(c, null);
});

const instanceQuery = z.object({ status: z.string().optional(), doc_type: z.string().optional(), keyword: z.string().optional(), from: z.string().optional(), to: z.string().optional(), initiator_id: z.coerce.number().optional() });

const INSTANCE_SELECT = `SELECT i.*, u.name AS initiator_name, d.name AS dept_name,
  (SELECT COUNT(*) FROM approval_tasks t WHERE t.instance_id = i.id AND t.status = 'pending') AS pending_tasks,
  (SELECT COUNT(*) FROM approval_tasks t WHERE t.instance_id = i.id AND t.status = 'approved') AS approved_tasks,
  (SELECT GROUP_CONCAT(u2.name, ',') FROM approval_tasks t2 JOIN users u2 ON u2.id = t2.approver_id WHERE t2.instance_id = i.id AND t2.status = 'pending') AS current_approvers
  FROM approval_instances i LEFT JOIN users u ON u.id = i.initiator_id LEFT JOIN departments d ON d.id = u.dept_id`;

function instanceWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, instanceQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.status) parts.push('i.status = ?'), params.push(q.status);
  if (q.doc_type) parts.push('i.doc_type = ?'), params.push(q.doc_type);
  if (q.initiator_id) parts.push('i.initiator_id = ?'), params.push(q.initiator_id);
  if (q.keyword) parts.push('(i.title LIKE ? OR i.doc_no LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`);
  if (q.from) parts.push('i.created_at >= ?'), params.push(`${q.from}T00:00:00`);
  if (q.to) parts.push('i.created_at <= ?'), params.push(`${q.to}T23:59:59`);
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

approvals.get('/instances', requirePerm('home:approval:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-created_at'] });
  const where = instanceWhere(c);
  const allowed = new Set(['created_at', 'status', 'doc_type', 'current_level', 'submitted_at', 'finished_at']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `i.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM approval_instances i${where.sql}`, ...where.params)!.n;
  const items = db.all(`${INSTANCE_SELECT}${where.sql} ORDER BY ${order.length ? order.join(', ') : 'i.id DESC'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize);
  return paged(c, { items, total, page, pageSize });
});

approvals.get('/my/pending', requirePerm('home:approval:read'), (c) => {
  const db = c.get('db');
  const rows = pendingFor(db, c.get('user').id);
  return ok(c, rows.map((r) => ({ ...r, initiator_name: db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', r.initiator_id)?.name, doc_type_label: docTypes().find((d) => d.type === r.doc_type)?.label ?? r.doc_type })));
});

approvals.get('/my/submitted', requirePerm('home:approval:read'), (c) => {
  const db = c.get('db');
  const rows = db.all(`${INSTANCE_SELECT} WHERE i.initiator_id = ? ORDER BY i.id DESC LIMIT 200`, c.get('user').id);
  return ok(c, rows);
});

approvals.get('/summary', requirePerm('home:approval:read'), (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const pendingMine = pendingFor(db, user.id).length;
  const counts = db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM approval_instances GROUP BY status');
  const avg = db.get<{ h: number }>("SELECT AVG((julianday(finished_at) - julianday(submitted_at)) * 24) AS h FROM approval_instances WHERE status IN ('approved','rejected') AND finished_at IS NOT NULL");
  return ok(c, {
    pendingMine,
    pendingAll: counts.find((x) => x.status === 'pending')?.n ?? 0,
    approved: counts.find((x) => x.status === 'approved')?.n ?? 0,
    rejected: counts.find((x) => x.status === 'rejected')?.n ?? 0,
    avgHours: avg?.h ? Math.round(avg.h * 10) / 10 : 0,
  });
});

approvals.get('/instances/:id', requirePerm('home:approval:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const instance = db.get(`${INSTANCE_SELECT} WHERE i.id = ?`, id);
  if (!instance) throw notFound('审批单不存在');
  const levels = instance.flow_id ? listFlows(db).find((f) => f.id === instance.flow_id)?.levels ?? ([] as ApprovalLevel[]) : [];
  return ok(c, { ...instance, doc_type_label: docTypes().find((d) => d.type === instance.doc_type)?.label ?? instance.doc_type, levels, tasks: instanceTasks(db, id) });
});

approvals.post('/tasks/:id/decide', requirePerm('home:approval:approve'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ decision: z.enum(['approved', 'rejected']), comment: z.string().optional() }));
  const before = db.get<{ instance_id: number; initiator_id: number | null }>('SELECT t.instance_id, i.initiator_id FROM approval_tasks t JOIN approval_instances i ON i.id = t.instance_id WHERE t.id = ?', idParam(c));
  const instance = decide(db, c.get('user'), idParam(c), body.decision, body.comment);
  if (before && before.initiator_id && instance.status !== 'pending') {
    notify(db, [before.initiator_id], { title: `审批${instance.status === 'approved' ? '通过' : '被驳回'}：${instance.title}`, type: 'approval', level: instance.status === 'approved' ? 'info' : 'warn', link: '/approvals' });
  }
  return ok(c, { ...instance, tasks: instanceTasks(db, instance.id) });
});

approvals.post('/instances/:id/cancel', requirePerm('home:approval:read'), (c) => ok(c, cancelApproval(c.get('db'), c.get('user'), idParam(c))));
