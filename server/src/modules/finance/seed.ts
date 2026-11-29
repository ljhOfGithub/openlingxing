import type { SeedDef } from '../../db/seed.ts';
import { nextNo } from '../../db/seed.ts';
const seed: SeedDef = {
  order: 80,
  description: '财务：费用 / 结算 / 收款账户 / 广告发票',
  run({ db, rng, today }) {
    const stores = db.find<any>('stores');
    const account = db.insert<any>('payment_accounts', {
      name: 'Airwallex 演示美元账户',
      provider: 'airwallex',
      currency: 'USD',
      balance: 15000,
      mode: 'demo',
      account_ref: 'DEMO-USD',
    });
    db.insert('payment_accounts', {
      name: '连连演示欧元账户',
      provider: 'lianlian',
      currency: 'EUR',
      balance: 5000,
      mode: 'demo',
      account_ref: 'DEMO-EUR',
    });
    for (const s of stores) {
      for (let i = 1; i <= 6; i++) {
        const date = new Date(
          new Date(`${today}T00:00:00Z`).getTime() - i * 4 * 86400000,
        )
          .toISOString()
          .slice(0, 10);
        db.insert('expenses', {
          store_id: s.id,
          name: rng.pick(['仓储费', '运营服务费', '商品摄影费', '促销费用']),
          category: rng.pick(['storage', 'service', 'marketing']),
          date,
          amount: rng.int(80, 1200),
          currency: 'CNY',
          status: i % 4 === 0 ? 'draft' : 'approved',
          created_by: 1,
        });
      }
      db.insert('ad_invoices', {
        store_id: s.id,
        invoice_no: `AD-${s.code}-${today.slice(0, 7)}`,
        period: today.slice(0, 7),
        amount: rng.int(200, 3000),
        currency: s.currency,
        status: 'unpaid',
      });
      const from = new Date(
        new Date(`${today}T00:00:00Z`).getTime() - 30 * 86400000,
      )
        .toISOString()
        .slice(0, 10);
      const to = new Date(
        new Date(`${today}T00:00:00Z`).getTime() - 17 * 86400000,
      )
        .toISOString()
        .slice(0, 10);
      const orders = db.all<any>(
        "SELECT * FROM orders WHERE store_id=? AND purchase_date BETWEEN ? AND ? AND status<>'cancelled' ORDER BY id LIMIT 200",
        s.id,
        from,
        to,
      );
      if (!orders.length) continue;
      const settlement = db.insert<any>('settlements', {
        store_id: s.id,
        settlement_no: nextNo(db, 'settlement', 'ST'),
        start_date: from,
        end_date: to,
        currency: s.currency,
        expected_date: today,
        mode: 'demo',
      });
      let gross = 0,
        fees = 0;
      for (const o of orders) {
        const fee = db.get<{ v: number }>(
          'SELECT COALESCE(SUM(commission+fba_fee),0) AS v FROM order_items WHERE order_id=?',
          o.id,
        )!.v;
        gross += o.total;
        fees += fee;
        db.insert('settlement_lines', {
          settlement_id: settlement.id,
          order_id: o.id,
          gross: o.total,
          fees: fee,
          net: Math.round((o.total - fee) * 100) / 100,
          expected_date: today,
        });
      }
      db.update('settlements', settlement.id, {
        gross: Math.round(gross * 100) / 100,
        fees: Math.round(fees * 100) / 100,
        net: Math.round((gross - fees) * 100) / 100,
      });
    }
    db.insert('finance_integrations', {
      name: '金蝶凭证导出演示',
      provider: 'kingdee',
      mode: 'demo',
      config: { format: 'csv' },
    });
    db.insert('withdrawals', {
      account_id: account.id,
      amount: 200,
      destination: '演示银行账户',
      currency: 'USD',
      status: 'draft',
      mode: 'demo',
      created_by: 1,
    });
  },
};
export default seed;
