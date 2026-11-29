import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../lib/http.ts';
import {
  badRequest,
  idParam,
  ok,
  paged,
  listQuery,
  parseBody,
  parseQuery,
  requirePerm,
} from '../../lib/http.ts';
import {
  resource,
  checkStore,
  requireRow,
  dateField,
  moneyField,
  allowedStores,
} from '../../lib/resource.ts';
import { exportData } from '../../core/transfer.ts';
import { submitApproval, onApprovalFinal } from '../../lib/approvals.ts';
import { nextNo } from '../../db/seed.ts';
import type { Db } from '../../db/db.ts';
import { round2 } from '../../../../shared/fees.ts';
import { profitReport } from './report.ts';

const routes = new Hono<AppEnv>();
const positiveMoney = z.number().finite().min(0.01).multipleOf(0.01);
function assertOpenPeriod(db: Db, storeId: number, date: string) {
  if (
    db.findOne('finance_closes', { store_id: storeId, month: date.slice(0, 7) })
  )
    throw badRequest('该期间已结账，请先反结账');
}

const querySchema = z.object({
  from: dateField.optional(),
  to: dateField.optional(),
  store_id: z.coerce.number().optional(),
  method: z.enum(['fifo', 'moving_avg', 'month_avg']).default('fifo'),
  group: z.enum(['date', 'store', 'order']).default('date'),
});
routes.get('/profit', requirePerm('finance:profit:read'), (c) => {
  const q = parseQuery(c, querySchema);
  const result = profitReport(c.get('db'), {
    ...q,
    storeId: q.store_id,
    user: c.get('user'),
  });
  if (c.req.query('export'))
    return exportData(c, {
      filename: 'profit',
      columns: [
        'key',
        'orders',
        'units',
        'sales',
        'refunds',
        'commission',
        'fulfillment',
        'purchase_cost',
        'first_leg',
        'ad_spend',
        'expenses',
        'profit',
        'margin',
      ],
      labels: [
        '维度',
        '订单数',
        '销量',
        '销售额(CNY)',
        '退款',
        '佣金',
        '配送费',
        '采购成本',
        '头程',
        '广告费',
        '分摊费用',
        '利润',
        '利润率',
      ],
      rows: result.items as any[],
    });
  const { page, pageSize } = listQuery(c);
  return paged(
    c,
    {
      items: result.items.slice((page - 1) * pageSize, page * pageSize),
      total: result.items.length,
      page,
      pageSize,
    },
    { summary: result.summary, basis: result.basis, currency: result.currency },
  );
});
routes.get('/performance', requirePerm('finance:performance:read'), (c) => {
  const q = parseQuery(c, querySchema);
  const report = profitReport(c.get('db'), {
    ...q,
    storeId: q.store_id,
    group: 'order',
    user: c.get('user'),
  });
  const db = c.get('db');
  const groups = new Map<number, any>();
  for (const r of report.items) {
    const owner = db.get<{ owner_id: number; name: string }>(
      'SELECT s.owner_id,u.name FROM orders o JOIN stores s ON s.id=o.store_id LEFT JOIN users u ON u.id=s.owner_id WHERE o.order_no=?',
      r.key,
    );
    const id = owner?.owner_id ?? 0;
    const row = groups.get(id) ?? {
      id,
      name: owner?.name ?? '未分配',
      sales: 0,
      profit: 0,
      orders: 0,
    };
    row.sales += r.sales;
    row.profit += r.profit;
    row.orders++;
    groups.set(id, row);
  }
  const items = [...groups.values()].map((r) => ({
    ...r,
    sales: round2(r.sales),
    profit: round2(r.profit),
    margin: r.sales ? r.profit / r.sales : 0,
  }));
  return ok(c, { items, total: items.length, summary: report.summary });
});

resource(routes, {
  path: '/expenses',
  table: 'expenses',
  perm: 'finance:expense',
  storeScoped: true,
  search: ['name', 'category'],
  body: z.object({
    store_id: z.number().int().positive(),
    name: z.string().min(1),
    category: z.string().default('other'),
    date: dateField,
    amount: moneyField,
    currency: z.string().default('CNY'),
    allocation_basis: z.enum(['sales', 'units']).default('sales'),
    notes: z.string().optional(),
  }),
  beforeSave(c, b, row) {
    const date = b.date ?? row?.date;
    const storeId = b.store_id ?? row?.store_id;
    const db = c.get('db');
    requireRow(db, 'stores', storeId);
    if (row) assertOpenPeriod(db, row.store_id, row.date);
    assertOpenPeriod(db, storeId, date);
    const currency = b.currency ?? row?.currency ?? 'CNY';
    if (!db.findOne('exchange_rates', { currency }))
      throw badRequest('币种未配置汇率');
    if (row && row.status !== 'draft' && row.status !== 'rejected')
      throw badRequest('只有草稿或驳回的费用可以修改');
    return { ...b, status: 'draft', created_by: c.get('user').id };
  },
});
routes.post(
  '/expenses/:id/submit',
  requirePerm('finance:expense:write'),
  (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'expenses', idParam(c));
    checkStore(c, r.store_id);
    assertOpenPeriod(db, r.store_id, r.date);
    if (!['draft', 'rejected'].includes(r.status))
      throw badRequest('费用已提交');
    const approval = submitApproval(db, c.get('user'), {
      docType: 'expense',
      docTable: 'expenses',
      docId: r.id,
      docNo: `EX${r.id}`,
      title: r.name,
      summary: { amount: r.amount },
    });
    return ok(
      c,
      db.update('expenses', r.id, {
        status: approval ? 'pending_approval' : 'approved',
        approval_id: approval,
      }),
    );
  },
);
resource(routes, {
  path: '/accounts',
  table: 'payment_accounts',
  perm: 'finance:payment_account',
  search: ['name', 'provider'],
  body: z.object({
    name: z.string().min(1),
    provider: z.enum(['airwallex', 'payoneer', 'lianlian', 'bank']),
    currency: z.string().default('USD'),
    account_ref: z.string().optional(),
  }),
  beforeSave: (c, b, row) => {
    const db = c.get('db');
    if (
      !db.findOne('exchange_rates', {
        currency: b.currency ?? row?.currency ?? 'USD',
      })
    )
      throw badRequest('币种未配置汇率');
    if (
      row &&
      b.currency &&
      b.currency !== row.currency &&
      (row.balance !== 0 ||
        db.findOne('payouts', { account_id: row.id }) ||
        db.findOne('withdrawals', { account_id: row.id }))
    )
      throw badRequest('已有余额或资金记录的账户不能修改币种');
    return { ...b, mode: 'demo' };
  },
});
resource(routes, {
  path: '/settlements',
  table: 'settlements',
  perm: 'finance:settlement',
  storeScoped: true,
  search: ['settlement_no'],
  readOnly: true,
  body: z.object({
    store_id: z.number(),
    settlement_no: z.string(),
    start_date: dateField,
    end_date: dateField,
    currency: z.string(),
    gross: z.number(),
    fees: z.number(),
    net: z.number(),
    paid: z.number(),
    status: z.string(),
  }),
});
routes.post(
  '/settlements/generate',
  requirePerm('finance:settlement:write'),
  async (c) => {
    const db = c.get('db');
    const b = await parseBody(
      c,
      z.object({ store_id: z.number(), from: dateField, to: dateField }),
    );
    checkStore(c, b.store_id);
    if (b.from > b.to) throw badRequest('日期范围不正确');
    const store = requireRow(db, 'stores', b.store_id);
    const ids = db.all<any>(
      "SELECT o.id,o.total,o.purchase_date FROM orders o WHERE store_id=? AND purchase_date BETWEEN ? AND ? AND status NOT IN ('cancelled','canceled') AND NOT EXISTS(SELECT 1 FROM settlement_lines l WHERE l.order_id=o.id)",
      b.store_id,
      b.from,
      b.to,
    );
    if (!ids.length) throw badRequest('该期间没有尚未结算的订单');
    const result = db.tx(() => {
      const row = db.insert<any>('settlements', {
        store_id: b.store_id,
        settlement_no: nextNo(db, 'settlement', 'ST'),
        start_date: b.from,
        end_date: b.to,
        currency: store.currency,
        expected_date: new Date(
          new Date(`${b.to}T00:00:00Z`).getTime() + 14 * 86400000,
        )
          .toISOString()
          .slice(0, 10),
        mode: 'demo',
      });
      let gross = 0,
        fees = 0;
      for (const o of ids) {
        const cost = db.get<{ v: number }>(
          'SELECT COALESCE(SUM(commission+fba_fee),0) AS v FROM order_items WHERE order_id=?',
          o.id,
        )!.v;
        gross += o.total;
        fees += cost;
        db.insert('settlement_lines', {
          settlement_id: row.id,
          order_id: o.id,
          gross: o.total,
          fees: cost,
          net: round2(o.total - cost),
          expected_date: row.expected_date,
        });
      }
      return db.update('settlements', row.id, {
        gross: round2(gross),
        fees: round2(fees),
        net: round2(gross - fees),
      });
    });
    return ok(c, result, 201);
  },
);
routes.post(
  '/settlements/:id/reconcile',
  requirePerm('finance:settlement:write'),
  async (c) => {
    const db = c.get('db');
    const b = await parseBody(
      c,
      z.object({
        account_id: z.number(),
        amount: positiveMoney,
        reference: z.string().min(1),
      }),
    );
    return ok(
      c,
      db.tx(() => {
        const r = requireRow(db, 'settlements', idParam(c));
        checkStore(c, r.store_id);
        const account = requireRow(db, 'payment_accounts', b.account_id);
        if (account.currency !== r.currency)
          throw badRequest('收款账户币种必须与结算单一致');
        if (db.findOne('payouts', { reference: b.reference }))
          throw badRequest('该回款流水已核销');
        if (b.amount > round2(r.net - r.paid))
          throw badRequest('回款金额超过未回款余额');
        const payout = db.insert('payouts', {
          settlement_id: r.id,
          account_id: b.account_id,
          amount: b.amount,
          currency: r.currency,
          reference: b.reference,
          paid_at: new Date().toISOString(),
          mode: 'demo',
        });
        let remaining = b.amount;
        for (const line of db.find<any>('settlement_lines', {
          where: { settlement_id: r.id },
          orderBy: ['id'],
        })) {
          const paid = Math.min(remaining, line.net - line.paid);
          if (paid > 0) {
            db.update('settlement_lines', line.id, {
              paid: round2(line.paid + paid),
            });
            remaining = round2(remaining - paid);
          }
        }
        db.update('settlements', r.id, {
          paid: round2(r.paid + b.amount),
          status: round2(r.paid + b.amount) >= r.net ? 'paid' : 'partial',
          account_id: b.account_id,
        });
        db.update('payment_accounts', account.id, {
          balance: round2(account.balance + b.amount),
        });
        return payout;
      }),
    );
  },
);
routes.get('/payouts', requirePerm('finance:payout:read'), (c) => {
  const db = c.get('db');
  const selectedStore = Number(c.req.query('store_id')) || undefined;
  if (selectedStore) checkStore(c, selectedStore);
  const allowed = allowedStores(c);
  const stores = selectedStore ? [selectedStore] : allowed;
  const ids = stores
    ? db
        .find<any>('settlements', {
          where: [{ field: 'store_id', op: 'in', value: stores }],
        })
        .map((r) => r.id)
    : null;
  const { page, pageSize } = listQuery(c);
  const result = db.paginate<any>('settlement_lines', page, pageSize, {
    where: ids ? [{ field: 'settlement_id', op: 'in', value: ids }] : [],
    orderBy: ['-id'],
  });
  return paged(c, {
    ...result,
    items: result.items.map((line) => {
      const settlement = requireRow(db, 'settlements', line.settlement_id);
      return {
        ...line,
        currency: settlement.currency,
        store_id: settlement.store_id,
        settlement_no: settlement.settlement_no,
      };
    }),
  });
});
resource(routes, {
  path: '/withdrawals',
  table: 'withdrawals',
  perm: 'finance:withdrawal',
  search: ['destination'],
  immutable: true,
  body: z.object({
    account_id: z.number(),
    amount: positiveMoney,
    destination: z.string().min(1),
  }),
  beforeSave(c, b) {
    const account = requireRow(c.get('db'), 'payment_accounts', b.account_id);
    return {
      ...b,
      currency: account.currency,
      status: 'draft',
      mode: 'demo',
      created_by: c.get('user').id,
    };
  },
});
routes.post(
  '/withdrawals/:id/submit',
  requirePerm('finance:withdrawal:write'),
  (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'withdrawals', idParam(c));
    if (r.status !== 'draft') throw badRequest('该提现已提交');
    const approval = submitApproval(db, c.get('user'), {
      docType: 'withdrawal',
      docTable: 'withdrawals',
      docId: r.id,
      docNo: `WD${r.id}`,
      title: '演示提现',
      summary: { amount: r.amount },
    });
    return ok(
      c,
      db.update('withdrawals', r.id, {
        status: approval ? 'pending_approval' : 'approved',
        approval_id: approval,
      }),
    );
  },
);
routes.post(
  '/withdrawals/:id/execute',
  requirePerm('finance:withdrawal:write'),
  (c) => {
    const db = c.get('db');
    return ok(
      c,
      db.tx(() => {
        const r = requireRow(db, 'withdrawals', idParam(c));
        if (r.status !== 'approved') throw badRequest('只有已审批提现可以执行');
        const account = requireRow(db, 'payment_accounts', r.account_id);
        if (account.balance < r.amount) throw badRequest('账户余额不足');
        db.update('payment_accounts', account.id, {
          balance: round2(account.balance - r.amount),
        });
        return db.update('withdrawals', r.id, { status: 'paid' });
      }),
    );
  },
);
for (const type of ['expense', 'withdrawal'])
  onApprovalFinal(type, ({ db, instance, approved }) => {
    if (instance.doc_id && type === 'expense' && approved) {
      const row = requireRow(db, 'expenses', instance.doc_id);
      assertOpenPeriod(db, row.store_id, row.date);
    }
    if (instance.doc_id)
      db.update(
        type === 'expense' ? 'expenses' : 'withdrawals',
        instance.doc_id,
        { status: approved ? 'approved' : 'rejected' },
      );
  });

resource(routes, {
  path: '/closes',
  table: 'finance_closes',
  perm: 'finance:close',
  storeScoped: true,
  readOnly: true,
  body: z.object({
    store_id: z.number(),
    month: z.string(),
    method: z.string(),
    status: z.string(),
  }),
});
routes.post('/closes', requirePerm('finance:close:write'), async (c) => {
  const db = c.get('db');
  const b = await parseBody(
    c,
    z.object({
      store_id: z.number(),
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      method: z.enum(['fifo', 'moving_avg', 'month_avg']).default('fifo'),
    }),
  );
  checkStore(c, b.store_id);
  requireRow(db, 'stores', b.store_id);
  const from = `${b.month}-01`;
  const end = new Date(`${from}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  const to = end.toISOString().slice(0, 10);
  if (to >= new Date().toISOString().slice(0, 10))
    throw badRequest('仅能结账已结束的月份');
  if (
    db.count('expenses', [
      { field: 'store_id', value: b.store_id },
      { field: 'date', op: 'between', value: [from, to] },
      { field: 'status', value: 'pending_approval' },
    ])
  )
    throw badRequest('该期间仍有待审批费用，请先完成审批');
  const snapshot = profitReport(db, {
    from,
    to,
    storeId: b.store_id,
    method: b.method,
    user: c.get('user'),
  });
  return ok(
    c,
    db.insert('finance_closes', {
      ...b,
      snapshot,
      closed_by: c.get('user').id,
    }),
    201,
  );
});
routes.post('/closes/:id/reopen', requirePerm('finance:close:write'), (c) => {
  const db = c.get('db');
  const r = requireRow(db, 'finance_closes', idParam(c));
  checkStore(c, r.store_id);
  db.delete('finance_closes', r.id);
  return ok(c, null);
});
resource(routes, {
  path: '/ad-invoices',
  table: 'ad_invoices',
  perm: 'finance:ad_invoice',
  storeScoped: true,
  search: ['invoice_no'],
  body: z.object({
    store_id: z.number(),
    invoice_no: z.string().min(1),
    period: z.string(),
    amount: moneyField,
    currency: z.string(),
    status: z.enum(['unpaid', 'paid']).default('unpaid'),
    notes: z.string().optional(),
  }),
});
resource(routes, {
  path: '/integrations',
  table: 'finance_integrations',
  perm: 'finance:finance_integration',
  search: ['name', 'provider'],
  body: z.object({
    name: z.string().min(1),
    provider: z.enum(['kingdee', 'yonyou', 'csv']),
    config: z.record(z.string(), z.unknown()).default({}),
  }),
  beforeSave: (_c, b) => ({ ...b, mode: 'demo' }),
});
routes.get(
  '/integrations/:id/vouchers',
  requirePerm('finance:finance_integration:read'),
  (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'finance_integrations', idParam(c));
    const report = profitReport(db, { user: c.get('user') });
    db.update('finance_integrations', r.id, {
      last_export_at: new Date().toISOString(),
    });
    return exportData(c, {
      filename: 'finance-vouchers',
      columns: [
        'date',
        'sales',
        'purchase_cost',
        'commission',
        'fulfillment',
        'ad_spend',
        'profit',
      ],
      labels: [
        '日期',
        '主营收入',
        '商品成本',
        '平台佣金',
        '配送费',
        '广告费',
        '利润',
      ],
      rows: report.items as any[],
    });
  },
);
export default routes;
export const label = '财务';
export const description =
  '利润核算、结算回款、费用、提现与月结；支付接口为演示连接器';
