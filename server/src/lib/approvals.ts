/**
 * Reusable approval workflow (审批工作台).
 *
 * Any module can require approval for a document:
 *   const instanceId = submitApproval(db, user, { docType: 'purchase_order', docTable: 'purchase_orders', docId, docNo, title });
 *   if (instanceId) { /* mark document pending_approval *\/ }
 * When the final level is approved the document's `status` column is set to
 * `approved` (or `rejected`), and any hook registered with `onApprovalFinal`
 * runs – e.g. to move stock once a transfer order is approved.
 */
import type { Db } from '../db/db.ts';
import type { AuthUser } from './http.ts';
import { badRequest, notFound } from './http.ts';
import { maybeJson } from './json.ts';

export type ApproverType = 'role' | 'user' | 'dept_manager';
export interface Approver {
  type: ApproverType;
  id?: number;
}
export interface ApprovalLevel {
  name?: string;
  approvers: Approver[];
}

export interface ApprovalFlowRow {
  id: number;
  doc_type: string;
  name: string;
  dept_id: number | null;
  levels: ApprovalLevel[];
  enabled: boolean;
}

export interface SubmitApprovalInput {
  docType: string;
  docTable: string;
  docId: number;
  docNo?: string;
  title: string;
  summary?: Record<string, unknown>;
  deptId?: number | null;
}

export type ApprovalHook = (ctx: { db: Db; instance: ApprovalInstanceRow; approved: boolean }) => void;
const hooks = new Map<string, ApprovalHook[]>();

/** Register a callback for when an approval of `docType` reaches a final state. */
export function onApprovalFinal(docType: string, hook: ApprovalHook): void {
  hooks.set(docType, [...(hooks.get(docType) ?? []), hook]);
}

export interface ApprovalInstanceRow {
  id: number;
  flow_id: number | null;
  doc_type: string;
  doc_table: string | null;
  doc_id: number | null;
  doc_no: string | null;
  title: string;
  summary: unknown;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  current_level: number;
  initiator_id: number | null;
  submitted_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface ApprovalTaskRow {
  id: number;
  instance_id: number;
  level: number;
  approver_id: number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  comment: string | null;
  decided_at: string | null;
}

export function listFlows(db: Db): ApprovalFlowRow[] {
  return db.all<ApprovalFlowRow>('SELECT * FROM approval_flows ORDER BY doc_type, id').map((f) => ({ ...f, levels: maybeJson(f.levels, []), enabled: !!f.enabled }));
}

export function findFlow(db: Db, docType: string, deptId?: number | null): ApprovalFlowRow | undefined {
  const rows = listFlows(db).filter((f) => f.doc_type === docType && f.enabled);
  return rows.find((f) => deptId && f.dept_id === deptId) ?? rows.find((f) => f.dept_id === null);
}

function resolveApprovers(db: Db, approvers: Approver[], initiator: AuthUser): number[] {
  const ids = new Set<number>();
  for (const a of approvers) {
    if (a.type === 'user' && a.id) ids.add(a.id);
    else if (a.type === 'role' && a.id) for (const u of db.all<{ id: number }>('SELECT id FROM users WHERE role_id = ? AND status = ?', a.id, 'active')) ids.add(u.id);
    else if (a.type === 'dept_manager') {
      const deptId = a.id ?? initiator.dept_id;
      if (deptId) {
        const dept = db.get<{ manager_id: number | null }>('SELECT manager_id FROM departments WHERE id = ?', deptId);
        if (dept?.manager_id) ids.add(dept.manager_id);
        else ids.add(initiator.id);
      }
    }
  }
  return [...ids];
}

/**
 * Create an approval instance for a document. Returns the instance id, or `null`
 * when no enabled flow exists (the caller may then treat the document as approved).
 */
export function submitApproval(db: Db, user: AuthUser, input: SubmitApprovalInput): number | null {
  const flow = findFlow(db, input.docType, input.deptId ?? user.dept_id);
  if (!flow || !flow.levels.length) return null;
  return db.tx(() => {
    const instance = db.insert<ApprovalInstanceRow>('approval_instances', {
      flow_id: flow.id,
      doc_type: input.docType,
      doc_table: input.docTable,
      doc_id: input.docId,
      doc_no: input.docNo ?? null,
      title: input.title,
      summary: input.summary ?? {},
      status: 'pending',
      current_level: 1,
      initiator_id: user.id,
      submitted_at: new Date().toISOString(),
    });
    openTasks(db, instance, 1);
    return instance.id;
  });
}

function openTasks(db: Db, instance: ApprovalInstanceRow, level: number): number {
  const flow = instance.flow_id ? listFlows(db).find((f) => f.id === instance.flow_id) : undefined;
  const approvers = flow?.levels[level - 1]?.approvers ?? [];
  const initiator = db.get<{ dept_id: number | null }>('SELECT dept_id FROM users WHERE id = ?', instance.initiator_id ?? 0);
  const userIds = resolveApprovers(db, approvers, { dept_id: initiator?.dept_id ?? null } as AuthUser);
  for (const approver_id of userIds) db.insert('approval_tasks', { instance_id: instance.id, level, approver_id, status: 'pending' });
  return userIds.length;
}

export function getInstance(db: Db, id: number): ApprovalInstanceRow {
  const row = db.get<ApprovalInstanceRow>('SELECT * FROM approval_instances WHERE id = ?', id);
  if (!row) throw notFound('审批单不存在');
  return row;
}

export function instanceTasks(db: Db, instanceId: number): ApprovalTaskRow[] {
  return db.all<ApprovalTaskRow>('SELECT t.*, u.name AS approver_name FROM approval_tasks t LEFT JOIN users u ON u.id = t.approver_id WHERE t.instance_id = ? ORDER BY t.level, t.id', instanceId);
}

export function pendingFor(db: Db, userId: number): Array<ApprovalInstanceRow & { task_id: number; level: number }> {
  return db.all(
    `SELECT i.*, t.id AS task_id, t.level AS level FROM approval_tasks t JOIN approval_instances i ON i.id = t.instance_id
     WHERE t.approver_id = ? AND t.status = 'pending' AND i.status = 'pending' ORDER BY i.created_at`,
    userId,
  );
}

function finalize(db: Db, instance: ApprovalInstanceRow, approved: boolean): void {
  const status = approved ? 'approved' : 'rejected';
  db.update('approval_instances', instance.id, { status, finished_at: new Date().toISOString() });
  db.run("UPDATE approval_tasks SET status = 'cancelled' WHERE instance_id = ? AND status = 'pending'", instance.id);
  if (instance.doc_table && instance.doc_id) {
    const table = db.table(instance.doc_table);
    if (Object.keys(table.columns).includes('status')) {
      db.run(`UPDATE "${instance.doc_table}" SET status = ? WHERE id = ?`, status, instance.doc_id);
    }
  }
  const fresh = getInstance(db, instance.id);
  for (const hook of hooks.get(instance.doc_type) ?? []) hook({ db, instance: fresh, approved });
}

/** Approve or reject on behalf of the current user (admins may act on any pending task). */
export function decide(db: Db, user: AuthUser, taskId: number, decision: 'approved' | 'rejected', comment?: string): ApprovalInstanceRow {
  return db.tx(() => {
    const task = db.get<ApprovalTaskRow>('SELECT * FROM approval_tasks WHERE id = ?', taskId);
    if (!task) throw notFound('审批任务不存在');
    if (task.status !== 'pending') throw badRequest('该任务已处理');
    if (task.approver_id !== user.id && !user.is_admin) throw badRequest('您不是该任务的审批人');
    const instance = getInstance(db, task.instance_id);
    if (instance.status !== 'pending') throw badRequest('该审批单已结束');
    const now = new Date().toISOString();
    db.update('approval_tasks', task.id, { status: decision, comment: comment ?? null, decided_at: now });
    if (decision === 'rejected') {
      finalize(db, instance, false);
      return getInstance(db, instance.id);
    }
    const siblingsPending = db.count('approval_tasks', { instance_id: instance.id, level: task.level, status: 'pending' });
    if (siblingsPending > 0) return getInstance(db, instance.id);
    const flow = instance.flow_id ? listFlows(db).find((f) => f.id === instance.flow_id) : undefined;
    const nextLevel = task.level + 1;
    if (flow && nextLevel <= flow.levels.length) {
      db.update('approval_instances', instance.id, { current_level: nextLevel });
      const fresh = getInstance(db, instance.id);
      const opened = openTasks(db, fresh, nextLevel);
      if (opened) return getInstance(db, instance.id);
    }
    finalize(db, instance, true);
    return getInstance(db, instance.id);
  });
}

export function cancelApproval(db: Db, user: AuthUser, instanceId: number): ApprovalInstanceRow {
  const instance = getInstance(db, instanceId);
  if (instance.status !== 'pending') throw badRequest('该审批单已结束');
  if (instance.initiator_id !== user.id && !user.is_admin) throw badRequest('只有发起人可以撤回审批');
  db.update('approval_instances', instance.id, { status: 'cancelled', finished_at: new Date().toISOString() });
  db.run("UPDATE approval_tasks SET status = 'cancelled' WHERE instance_id = ? AND status = 'pending'", instanceId);
  return getInstance(db, instanceId);
}

/** Most recent approval instance for a document (if any). */
export function latestForDoc(db: Db, docTable: string, docId: number): ApprovalInstanceRow | undefined {
  return db.get<ApprovalInstanceRow>('SELECT * FROM approval_instances WHERE doc_table = ? AND doc_id = ? ORDER BY id DESC LIMIT 1', docTable, docId);
}
