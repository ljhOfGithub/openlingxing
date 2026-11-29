import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, type AppHandle } from '../server/src/app.ts';
let h: AppHandle;
let cookie = '';
const req = (method: string, url: string, body?: unknown) =>
  h.app.request(url, {
    method,
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const json = async (r: Response) => {
  const b = (await r.json()) as any;
  expect(r.status, JSON.stringify(b)).toBeLessThan(400);
  return b.data;
};
beforeAll(async () => {
  h = await createApp({
    dbPath: path.join(
      mkdtempSync(path.join(tmpdir(), 'olx-finance-')),
      'test.sqlite',
    ),
    modules: ['system', 'catalog', 'sales', 'inventory', 'purchase', 'finance'],
    seedDemo: true,
  });
  const login = await req('POST', '/api/auth/login', {
    username: 'admin',
    password: 'admin123',
  });
  cookie = login.headers.get('set-cookie')!.split(';')[0]!;
}, 120000);
afterAll(() => h?.close());
describe('财务核算与资金闭环', () => {
  it('利润报表三种计价均可计算，汇总和行利润一致', async () => {
    for (const method of ['fifo', 'moving_avg', 'month_avg']) {
      const report = await json(
        await req('GET', `/api/finance/profit?method=${method}&pageSize=200`),
      );
      expect(report.items.length).toBeGreaterThan(0);
      expect(
        report.items.reduce((a: number, r: any) => a + r.profit, 0),
      ).toBeCloseTo(report.summary.profit, 1);
      const r = report.items[0];
      expect(
        r.sales -
          r.refunds -
          r.commission -
          r.fulfillment -
          r.purchase_cost -
          r.first_leg -
          r.ad_spend -
          r.expenses,
      ).toBeCloseTo(r.profit, 1);
    }
  });
  it('回款核销原子地更新余额，拒绝重复流水和超额回款', async () => {
    const settlement = h.db.find<any>('settlements', {
      where: { currency: 'USD' },
      limit: 1,
    })[0];
    const account = h.db.find<any>('payment_accounts', {
      where: { currency: 'USD' },
      limit: 1,
    })[0];
    const amount = Math.min(5, settlement.net);
    const body = { account_id: account.id, amount, reference: 'FIN-TEST-001' };
    await json(
      await req(
        'POST',
        `/api/finance/settlements/${settlement.id}/reconcile`,
        body,
      ),
    );
    expect(
      h.db.findById<any>('payment_accounts', account.id)!.balance,
    ).toBeCloseTo(account.balance + amount, 2);
    expect(
      (
        await req(
          'POST',
          `/api/finance/settlements/${settlement.id}/reconcile`,
          body,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await req(
          'POST',
          `/api/finance/settlements/${settlement.id}/reconcile`,
          { ...body, reference: 'OVER', amount: settlement.net + 1 },
        )
      ).status,
    ).toBe(400);
    expect(
      h.db.findById<any>('payment_accounts', account.id)!.balance,
    ).toBeCloseTo(account.balance + amount, 2);
  });
  it('月结保存快照并阻止修改该月费用', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    const now = new Date();
    now.setUTCDate(1);
    now.setUTCMonth(now.getUTCMonth() - 1);
    const month = now.toISOString().slice(0, 7);
    const expense = await json(
      await req('POST', '/api/finance/expenses', {
        store_id: store.id,
        name: '月结测试费用',
        date: `${month}-15`,
        amount: 10,
      }),
    );
    const close = await json(
      await req('POST', '/api/finance/closes', { store_id: store.id, month }),
    );
    expect(
      h.db.findById<any>('finance_closes', close.id)!.snapshot.items,
    ).toBeDefined();
    expect(
      (await req('PUT', `/api/finance/expenses/${expense.id}`, { amount: 20 }))
        .status,
    ).toBe(400);
    await json(await req('POST', `/api/finance/closes/${close.id}/reopen`, {}));
    await json(
      await req('PUT', `/api/finance/expenses/${expense.id}`, { amount: 20 }),
    );
  });
  it('同一订单不会被重复纳入结算', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    const period = h.db.get<any>(
      'SELECT MIN(purchase_date) AS first,MAX(purchase_date) AS last FROM orders WHERE store_id=?',
      store.id,
    );
    const b = { store_id: store.id, from: period.first, to: period.last };
    await json(await req('POST', '/api/finance/settlements/generate', b));
    expect(
      (await req('POST', '/api/finance/settlements/generate', b)).status,
    ).toBe(400);
    expect(
      h.db.get<any>(
        'SELECT COUNT(*) AS n FROM (SELECT order_id FROM settlement_lines GROUP BY order_id HAVING COUNT(*)>1)',
      )!.n,
    ).toBe(0);
  });
  it('只读账号不能新增费用', async () => {
    const login = await req('POST', '/api/auth/login', {
      username: 'wuqiang',
      password: 'demo123',
    });
    const viewer = login.headers.get('set-cookie')?.split(';')[0];
    if (viewer) {
      const response = await h.app.request('/api/finance/expenses', {
        method: 'POST',
        headers: { Cookie: viewer, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          store_id: 1,
          name: '拒绝写入',
          date: '2026-11-01',
          amount: 1,
        }),
      });
      expect(response.status).toBe(403);
    } else {
      throw new Error('只读演示账号登录失败');
    }
  });
});
