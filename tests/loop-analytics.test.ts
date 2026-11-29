import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { jobs as adJobs } from '../server/src/modules/ads/jobs.ts';
import { loadDashboardReport } from '../web/src/pages/ads/dashboard.ts';
import { createApp, type AppHandle } from '../server/src/app.ts';
let h: AppHandle;
let cookie = '';
const call = (method: string, url: string, body?: unknown) =>
  h.app.request(url, {
    method,
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
async function data(method: string, url: string, body?: unknown) {
  const response = await call(method, url, body);
  const json = (await response.json()) as any;
  expect(response.status, JSON.stringify(json)).toBeLessThan(400);
  return json.data;
}
beforeAll(async () => {
  h = await createApp({
    dbPath: ':memory:',
    modules: [
      'system',
      'catalog',
      'sales',
      'inventory',
      'purchase',
      'ads',
      'finance',
      'stats',
      'bi',
    ],
    seedDemo: true,
  });
  const response = await call('POST', '/api/auth/login', {
    username: 'admin',
    password: 'admin123',
  });
  cookie = response.headers.get('set-cookie')!.split(';')[0]!;
}, 120000);
afterAll(() => h?.close());
describe('loop: 财务业务口径与封存边界', () => {
  it('没有订单的日期仍计入当日已审批费用', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    h.db.insert('expenses', {
      store_id: store.id,
      name: '零销售日费用',
      date: '2025-01-15',
      amount: 37,
      currency: 'CNY',
      status: 'approved',
    });
    const report = await data(
      'GET',
      `/api/finance/profit?store_id=${store.id}&from=2025-01-15&to=2025-01-15`,
    );
    expect(report.summary.orders).toBe(0);
    expect(report.summary.profit).toBe(-37);
    expect(report.items[0].expenses).toBe(37);
  });
  it('按销量分摊的费用使用数量权重，不能继续按销售额分摊', async () => {
    const orders = h.db.all<any>(
      "SELECT * FROM orders WHERE status<>'cancelled' ORDER BY id",
    );
    const first = orders.find((a: any) =>
      orders.some(
        (b: any) =>
          a.id !== b.id &&
          a.store_id === b.store_id &&
          a.purchase_date === b.purchase_date &&
          Math.abs(a.total / a.qty - b.total / b.qty) > 1,
      ),
    );
    expect(first).toBeDefined();
    const peers = orders.filter(
      (o: any) =>
        o.store_id === first.store_id &&
        o.purchase_date === first.purchase_date,
    );
    const qty = peers.reduce((sum: number, o: any) => sum + o.qty, 0);
    const before = await data(
      'GET',
      `/api/finance/profit?group=order&store_id=${first.store_id}&from=${first.purchase_date}&to=${first.purchase_date}&pageSize=200`,
    );
    h.db.insert('expenses', {
      store_id: first.store_id,
      name: '销量分摊测试',
      date: first.purchase_date,
      amount: 1000,
      currency: 'CNY',
      status: 'approved',
      allocation_basis: 'units',
    });
    const after = await data(
      'GET',
      `/api/finance/profit?group=order&store_id=${first.store_id}&from=${first.purchase_date}&to=${first.purchase_date}&pageSize=200`,
    );
    const prior = before.items.find((r: any) => r.key === first.order_no);
    const current = after.items.find((r: any) => r.key === first.order_no);
    expect(current.expenses - prior.expenses).toBeCloseTo(
      (1000 * first.qty) / qty,
      1,
    );
  });
  it('月结后不能再提交该期间的草稿费用', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    const expense = await data('POST', '/api/finance/expenses', {
      store_id: store.id,
      name: '结账前草稿',
      date: '2025-02-15',
      amount: 20,
    });
    await data('POST', '/api/finance/closes', {
      store_id: store.id,
      month: '2025-02',
    });
    expect(
      (await call('POST', `/api/finance/expenses/${expense.id}/submit`, {}))
        .status,
    ).toBe(400);
  });
  it('月结后的草稿不能靠改到未结账月份绕过封存', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    const expense = await data('POST', '/api/finance/expenses', {
      store_id: store.id,
      name: '封存草稿',
      date: '2025-03-15',
      amount: 20,
    });
    await data('POST', '/api/finance/closes', {
      store_id: store.id,
      month: '2025-03',
    });
    expect(
      (
        await call('PUT', `/api/finance/expenses/${expense.id}`, {
          date: '2025-04-15',
        })
      ).status,
    ).toBe(400);
  });
  it('不足一分的回款不能产生金额记录但不改变核销余额', async () => {
    const row = h.db.find<any>('settlements', {
      where: { currency: 'USD' },
      limit: 1,
    })[0];
    const account = h.db.find<any>('payment_accounts', {
      where: { currency: 'USD' },
      limit: 1,
    })[0];
    expect(
      (
        await call('POST', `/api/finance/settlements/${row.id}/reconcile`, {
          account_id: account.id,
          amount: 0.001,
          reference: 'LOOP-SUBCENT',
        })
      ).status,
    ).toBe(400);
  });
  it('不存在的店铺不能创建空白月结记录', async () => {
    expect([400, 404]).toContain(
      (
        await call('POST', '/api/finance/closes', {
          store_id: 999999,
          month: '2025-01',
        })
      ).status,
    );
  });
  it('回款跟踪按店铺筛选并保留原币种', async () => {
    const row = h.db.find<any>('settlements', {
      where: { currency: 'GBP' },
      limit: 1,
    })[0];
    const report = await data(
      'GET',
      `/api/finance/payouts?store_id=${row.store_id}&pageSize=200`,
    );
    expect(report.items.length).toBeGreaterThan(0);
    expect(
      report.items.every(
        (r: any) => r.store_id === row.store_id && r.currency === 'GBP',
      ),
    ).toBe(true);
  });
  it('已有余额的收款账户不能直接更改币种', async () => {
    const row = h.db.find<any>('payment_accounts', {
      where: { currency: 'USD' },
      limit: 1,
    })[0];
    expect(
      (
        await call('PUT', `/api/finance/accounts/${row.id}`, {
          currency: 'EUR',
        })
      ).status,
    ).toBe(400);
  });
});
describe('loop: 广告活动与投放的关联完整性', () => {
  it('跨币种复制使用目标店铺币种，并按汇率换算预算和出价', async () => {
    const source = h.db.find<any>('ad_campaigns', {
      where: { currency: 'USD' },
      limit: 1,
    })[0];
    const destination = h.db.find<any>('stores', {
      where: { currency: 'GBP' },
      limit: 1,
    })[0];
    const rates = Object.fromEntries(
      h.db.find<any>('exchange_rates').map((r: any) => [r.currency, r.rate]),
    );
    const copied = await data('POST', `/api/ads/campaigns/${source.id}/copy`, {
      store_id: destination.id,
      name: 'LOOP GBP复制',
    });
    expect(copied.currency).toBe('GBP');
    expect(copied.daily_budget).toBeCloseTo(
      (source.daily_budget * rates.USD) / rates.GBP,
      1,
    );
    expect(copied.status).toBe('paused');
    const originalGroup = h.db.find<any>('ad_groups', {
      where: { campaign_id: source.id },
      limit: 1,
    })[0];
    const group = h.db.find<any>('ad_groups', {
      where: { campaign_id: copied.id },
      limit: 1,
    })[0];
    expect(group.default_bid).toBeCloseTo(
      (originalGroup.default_bid * rates.USD) / rates.GBP,
      1,
    );
  });
  it('已经存在广告组的活动不能直接换店铺破坏关联', async () => {
    const source = h.db.find<any>('ad_campaigns', { limit: 1 })[0];
    const destination = h.db.find<any>('stores', {
      where: [{ field: 'id', op: 'ne', value: source.store_id }],
      limit: 1,
    })[0];
    expect(
      (
        await call('PUT', `/api/ads/campaigns/${source.id}`, {
          store_id: destination.id,
        })
      ).status,
    ).toBe(400);
  });
  it('新建活动的币种必须与店铺一致', async () => {
    const store = h.db.find<any>('stores', {
      where: { currency: 'EUR' },
      limit: 1,
    })[0];
    expect(
      (
        await call('POST', '/api/ads/campaigns', {
          store_id: store.id,
          name: '错误币种活动',
          currency: 'USD',
        })
      ).status,
    ).toBe(400);
  });
  it('广告投放不能绑定另一个店铺的 Listing', async () => {
    const group = h.db.find<any>('ad_groups', { limit: 1 })[0];
    const listing = h.db.find<any>('listings', {
      where: [{ field: 'store_id', op: 'ne', value: group.store_id }],
      limit: 1,
    })[0];
    expect(
      (
        await call('POST', '/api/ads/targets', {
          store_id: group.store_id,
          campaign_id: group.campaign_id,
          ad_group_id: group.id,
          target: 'cross-store',
          listing_id: listing.id,
        })
      ).status,
    ).toBe(400);
  });
  it('日期倒置必须给出校验错误而不是空白成功报表', async () => {
    expect(
      (await call('GET', '/api/ads/report?from=2026-11-29&to=2026-11-01'))
        .status,
    ).toBe(400);
  });
});
describe('loop: BI 数据集与驾驶舱实际查询', () => {
  it('利润数据集的店铺维度返回店铺分组结果', async () => {
    const dataset = h.db.find<any>('bi_datasets', {
      where: { kind: 'profit' },
      limit: 1,
    })[0];
    const report = await data('POST', '/api/bi/query', {
      dataset_id: dataset.id,
      dimension: 'store',
      metric: 'sales',
    });
    expect(report.group).toBe('store');
    expect(report.items.length).toBe(h.db.count('stores'));
  });
  it('不支持的指标必须明确拒绝，不能默认为零图表', async () => {
    const dataset = h.db.find<any>('bi_datasets', {
      where: { kind: 'profit' },
      limit: 1,
    })[0];
    expect(
      (
        await call('POST', '/api/bi/query', {
          dataset_id: dataset.id,
          dimension: 'day',
          metric: 'sessions',
        })
      ).status,
    ).toBe(400);
  });
  it('CSV导入、数据集、查询、图表和驾驶舱构成可执行闭环', async () => {
    const form = new FormData();
    form.append(
      'file',
      new File(
        ['region,sales,units\n东区,120,2\n西区,90,3\n东区,30,1\n'],
        'loop.csv',
        { type: 'text/csv' },
      ),
    );
    const response = await h.app.request(
      '/api/bi/sources/import?name=循环测试数据源',
      { method: 'POST', headers: { Cookie: cookie }, body: form },
    );
    expect(response.status).toBe(201);
    const source = ((await response.json()) as any).data;
    const dataset = await data('POST', '/api/bi/datasets', {
      name: '循环测试数据集',
      kind: 'upload',
      dimension: 'region',
      source_id: source.id,
    });
    const report = await data('POST', '/api/bi/query', {
      dataset_id: dataset.id,
      dimension: 'region',
      metric: 'sales',
    });
    expect(report.items.find((r: any) => r.name === '东区').sales).toBe(150);
    const chart = await data('POST', '/api/bi/charts', {
      name: '销售地区',
      dataset_id: dataset.id,
      dimension: 'region',
      metric: 'sales',
      chart_type: 'bar',
    });
    const dashboard = await data('POST', '/api/bi/dashboards', {
      name: '循环测试驾驶舱',
      chart_ids: [chart.id],
    });
    const view = await data('GET', `/api/bi/dashboards/${dashboard.id}/view`);
    expect(
      view.charts[0].data.items.find((r: any) => r.name === '东区').sales,
    ).toBe(150);
  });
});

describe('loop: 已补正常业务与异常回滚', () => {
  it('广告报表每一行具有稳定唯一的表格ID', async () => {
    const report = await data('GET', '/api/ads/report?group=day&pageSize=200');
    expect(new Set(report.items.map((r: any) => r.id)).size).toBe(
      report.items.length,
    );
  });
  it('利润报表每一行具有稳定唯一的表格ID', async () => {
    const report = await data('GET', '/api/finance/profit?pageSize=200');
    expect(report.items.every((r: any) => r.id !== undefined)).toBe(true);
    expect(new Set(report.items.map((r: any) => r.id)).size).toBe(
      report.items.length,
    );
  });
  it('分时任务真实登记到调度器而非只提供手动按钮', () => {
    expect(
      adJobs.some((j) => j.key === 'ads.dayparting' && j.intervalSeconds <= 60),
    ).toBe(true);
  });
  it('分时暂停/恢复仅作用于正常投放，重复执行不产生重复日志', async () => {
    const campaign = h.db.find<any>('ad_campaigns', {
      where: { currency: 'GBP' },
      limit: 1,
    })[0];
    const group = h.db.find<any>('ad_groups', {
      where: { campaign_id: campaign.id },
      limit: 1,
    })[0];
    const base = {
      store_id: campaign.store_id,
      campaign_id: campaign.id,
      ad_group_id: group.id,
      bid: 0.5,
      base_bid: 0.5,
    };
    const paused = h.db.insert<any>('ad_targets', {
      ...base,
      target: '手动暂停',
      status: 'paused',
    });
    const negative = h.db.insert<any>('ad_targets', {
      ...base,
      target: '否定词',
      target_type: 'negative',
      status: 'enabled',
    });
    const archived = h.db.insert<any>('ad_targets', {
      ...base,
      target: '归档',
      status: 'archived',
    });
    const factors = Array(24).fill(2);
    factors[0] = 0;
    const strategy = await data('POST', '/api/ads/dayparting', {
      store_id: campaign.store_id,
      campaign_id: campaign.id,
      name: 'loop自动分时',
      multipliers: factors,
      enabled: true,
    });
    const initial = await data(
      'POST',
      `/api/ads/dayparting/${strategy.id}/run`,
      { hour: 0 },
    );
    expect(initial.changed).toBeGreaterThan(0);
    const logs = h.db.count('ad_logs');
    expect(
      (
        await data('POST', `/api/ads/dayparting/${strategy.id}/run`, {
          hour: 0,
        })
      ).changed,
    ).toBe(0);
    expect(h.db.count('ad_logs')).toBe(logs);
    await data('POST', `/api/ads/dayparting/${strategy.id}/run`, { hour: 1 });
    expect(h.db.findById<any>('ad_targets', paused.id)!.status).toBe('paused');
    expect(h.db.findById<any>('ad_targets', negative.id)!.status).toBe(
      'enabled',
    );
    expect(h.db.findById<any>('ad_targets', negative.id)!.bid).toBe(0.5);
    expect(h.db.findById<any>('ad_targets', archived.id)!.status).toBe(
      'archived',
    );
    expect(
      (
        await call('POST', '/api/ads/dayparting', {
          store_id: campaign.store_id,
          campaign_id: campaign.id,
          name: '重复启用',
          multipliers: factors,
          enabled: true,
        })
      ).status,
    ).toBe(400);
  });
  it('分时暂停后用户手动保持暂停，不会被下一小时擅自恢复', async () => {
    const strategy = h.db.find<any>('ad_dayparting', {
      where: { enabled: true },
      limit: 1,
    })[0];
    await data('POST', `/api/ads/dayparting/${strategy.id}/run`, { hour: 0 });
    const changed = h.db.findById<any>('ad_dayparting', strategy.id)!;
    const target = changed.paused_targets[0];
    expect(target).toBeDefined();
    await data('PUT', `/api/ads/targets/${target}`, { status: 'paused' });
    await data('POST', `/api/ads/dayparting/${strategy.id}/run`, { hour: 1 });
    expect(h.db.findById<any>('ad_targets', target)!.status).toBe('paused');
  });
  it('批量投放遇到无效对象时全部回滚', async () => {
    const target = h.db.find<any>('ad_targets', {
      where: { status: 'enabled' },
      limit: 1,
    })[0];
    expect(
      (
        await call('POST', '/api/ads/targets/batch', {
          ids: [target.id, 999999],
          status: 'paused',
        })
      ).status,
    ).toBe(404);
    expect(h.db.findById<any>('ad_targets', target.id)!.status).toBe('enabled');
  });
  it('新建活动未手填币种时使用所选店铺的实际币种', async () => {
    const store = h.db.find<any>('stores', {
      where: { currency: 'EUR' },
      limit: 1,
    })[0];
    const row = await data('POST', '/api/ads/campaigns', {
      store_id: store.id,
      name: '自动欧元币种',
    });
    expect(row.currency).toBe('EUR');
  });
  it('全部九类广告维度保持同一金额和订单口径', async () => {
    let expected: any;
    for (const group of [
      'campaign',
      'target',
      'search_term',
      'day',
      'hour',
      'placement',
      'device',
      'ad_type',
      'ad_group',
    ]) {
      const result = await data('GET', `/api/ads/report?group=${group}`);
      if (!expected) expected = result.summary;
      expect(result.summary.spend).toBeCloseTo(expected.spend, 0);
      expect(result.summary.sales).toBeCloseTo(expected.sales, 0);
      expect(result.summary.orders).toBe(expected.orders);
    }
  });
  it('八类销售统计维度保持同一金额和数量', async () => {
    let expected: any;
    for (const dimension of [
      'day',
      'store',
      'platform',
      'listing',
      'asin',
      'parent_asin',
      'sku',
      'owner',
    ]) {
      const result = await data(
        'GET',
        `/api/stats/sales?dimension=${dimension}`,
      );
      if (!expected) expected = result.summary;
      expect(result.summary.sales).toBeCloseTo(expected.sales, 0);
      expect(result.summary.units).toBe(expected.units);
    }
  });
  it('库存按仓库维度真实汇总，而不是继续按SKU出图', async () => {
    const dataset = h.db.find<any>('bi_datasets', {
      where: { kind: 'inventory' },
      limit: 1,
    })[0];
    const result = await data('POST', '/api/bi/query', {
      dataset_id: dataset.id,
      dimension: 'warehouse',
      metric: 'units',
    });
    const warehouses = h.db.find<any>('warehouses').map((r: any) => r.name);
    expect(result.items.every((r: any) => warehouses.includes(r.name))).toBe(
      true,
    );
    expect(
      result.items.reduce((a: number, r: any) => a + r.units, 0),
    ).toBeCloseTo(h.db.scalar<number>('stock', 'SUM(available)')!, 2);
  });
  it('采购报表按历史汇率折算CNY', async () => {
    const dataset = h.db.find<any>('bi_datasets', {
      where: { kind: 'purchase' },
      limit: 1,
    })[0];
    const result = await data('POST', '/api/bi/query', {
      dataset_id: dataset.id,
      dimension: 'supplier',
      metric: 'sales',
    });
    const expected = h.db.get<any>(
      "SELECT SUM(total_amount*exchange_rate) AS total FROM purchase_orders WHERE status<>'cancelled'",
    )!.total;
    expect(
      result.items.reduce((a: number, r: any) => a + r.sales, 0),
    ).toBeCloseTo(expected, 2);
  });
  it('导入数据集的可选维度和指标来自真实列名', async () => {
    const dataset = h.db.find<any>('bi_datasets', {
      where: { kind: 'upload' },
      limit: 1,
    })[0];
    const options = await data('GET', `/api/bi/datasets/${dataset.id}/options`);
    expect(options.dimensions).toContain('区域');
    expect(options.metrics).toContain('销售额');
    expect(options.metrics).not.toContain('区域');
  });
  it('演示数据覆盖BI所有数据类型，并有可查看的真实驾驶舱结果', async () => {
    const board = h.db.find<any>('bi_dashboards', { limit: 1 })[0];
    const view = await data('GET', `/api/bi/dashboards/${board.id}/view`);
    expect(view.charts.length).toBeGreaterThanOrEqual(6);
    expect(view.charts.every((r: any) => r.data.items.length > 0)).toBe(true);
  });
  it('无效图表指标不能被保存后生成空白驾驶舱', async () => {
    const dataset = h.db.find<any>('bi_datasets', {
      where: { kind: 'inventory' },
      limit: 1,
    })[0];
    expect(
      (
        await call('POST', '/api/bi/charts', {
          name: '无效图表',
          dataset_id: dataset.id,
          dimension: 'warehouse',
          metric: 'sessions',
        })
      ).status,
    ).toBe(400);
  });
});

describe('loop: 财务正向操作与自定义报表', () => {
  it('费用从草稿提交、审批到利润分摊可完整走通', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    const date = new Date().toISOString().slice(0, 10);
    const expense = await data('POST', '/api/finance/expenses', {
      store_id: store.id,
      name: 'loop费用全流程',
      date,
      amount: 55,
      currency: 'CNY',
      allocation_basis: 'units',
    });
    let row = await data(
      'POST',
      `/api/finance/expenses/${expense.id}/submit`,
      {},
    );
    for (let i = 0; row.status === 'pending_approval' && i < 5; i++) {
      const tasks = h.db.find<any>('approval_tasks', {
        where: { instance_id: row.approval_id, status: 'pending' },
        orderBy: ['id'],
      });
      expect(tasks.length).toBeGreaterThan(0);
      await data('POST', `/api/system/approvals/tasks/${tasks[0].id}/decide`, {
        decision: 'approved',
      });
      row = h.db.findById<any>('expenses', expense.id)!;
    }
    expect(row.status).toBe('approved');
    expect(
      (await call('POST', `/api/finance/expenses/${expense.id}/submit`, {}))
        .status,
    ).toBe(400);
  });
  it('演示提现从草稿、审批到执行只扣减一次账户余额', async () => {
    const account = h.db.find<any>('payment_accounts', {
      where: { currency: 'USD' },
      limit: 1,
    })[0];
    const withdrawal = await data('POST', '/api/finance/withdrawals', {
      account_id: account.id,
      amount: 12.34,
      destination: '本地模拟收款账户',
    });
    let row = await data(
      'POST',
      `/api/finance/withdrawals/${withdrawal.id}/submit`,
      {},
    );
    for (let i = 0; row.status === 'pending_approval' && i < 5; i++) {
      const tasks = h.db.find<any>('approval_tasks', {
        where: { instance_id: row.approval_id, status: 'pending' },
        orderBy: ['id'],
      });
      expect(tasks.length).toBeGreaterThan(0);
      await data('POST', `/api/system/approvals/tasks/${tasks[0].id}/decide`, {
        decision: 'approved',
      });
      row = h.db.findById<any>('withdrawals', withdrawal.id)!;
    }
    expect(row.status).toBe('approved');
    await data('POST', `/api/finance/withdrawals/${row.id}/execute`, {});
    expect(
      h.db.findById<any>('payment_accounts', account.id)!.balance,
    ).toBeCloseTo(account.balance - 12.34, 2);
    expect(
      (await call('POST', `/api/finance/withdrawals/${row.id}/execute`, {}))
        .status,
    ).toBe(400);
    expect(
      h.db.findById<any>('payment_accounts', account.id)!.balance,
    ).toBeCloseTo(account.balance - 12.34, 2);
  });
  it('财务CSV和XLSX导出返回实际文件内容', async () => {
    const csv = await call('GET', '/api/finance/profit?export=1&format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers.get('Content-Type')).toContain('text/csv');
    expect(await csv.text()).toContain('采购成本');
    const xlsx = await call('GET', '/api/finance/profit?export=1&format=xlsx');
    expect(xlsx.status).toBe(200);
    const bytes = new Uint8Array(await xlsx.arrayBuffer());
    expect([...bytes.slice(0, 2)]).toEqual([80, 75]);
    expect(bytes.length).toBeGreaterThan(1000);
  });
  it('自定义报表输出尊重用户保存的指标选择', async () => {
    const report = await data('POST', '/api/stats/custom', {
      name: 'loop选择指标',
      dimension: 'sku',
      metrics: ['units', 'sales'],
    });
    const run = await data('GET', `/api/stats/custom/${report.id}/run`);
    expect(run.items.length).toBeGreaterThan(0);
    expect(run.items[0].sales).toBeDefined();
    expect(run.items[0].units).toBeDefined();
    expect(run.items[0].ad_spend).toBeUndefined();
  });
  it('统计报表拒绝不可能的日历日期', async () => {
    expect(
      (await call('GET', '/api/stats/sales?from=2026-13-01&to=2026-13-31'))
        .status,
    ).toBe(400);
  });
});

it('广告组、投放与抢位金额保留店铺原币种', async () => {
  for (const endpoint of ['groups', 'targets', 'rank-grabs']) {
    const result = await data('GET', `/api/ads/${endpoint}?pageSize=200`);
    for (const row of result.items)
      expect(row.currency).toBe(
        h.db.findById<any>('stores', row.store_id)!.currency,
      );
  }
});

it('多商品订单创建和取消后统计立即变化，订单汇总独立去重', async () => {
  const store = h.db.find<any>('stores', { limit: 1 })[0];
  const sku = h.db.find<any>('skus', { limit: 2 });
  const date = new Date().toISOString().slice(0, 10);
  const url = `/api/stats/sales?store_id=${store.id}&from=${date}&to=${date}`;
  const before = await data('GET', url);
  const rate = h.db.findOne<any>('exchange_rates', {
    currency: store.currency,
  })!.rate;
  const order = await data('POST', '/api/sales/orders', {
    store_id: store.id,
    customer: { name: '多商品统计模拟买家' },
    shipping: 5,
    items: [
      { sku_id: sku[0].id, qty: 2, price: 10 },
      { sku_id: sku[1].id, qty: 1, price: 30 },
    ],
  });
  const after = await data('GET', url);
  expect(after.summary.orders).toBe(before.summary.orders + 1);
  expect(after.summary.units).toBe(before.summary.units + 3);
  expect(after.summary.sales - before.summary.sales).toBeCloseTo(55 * rate, 1);
  const grouped = await data('GET', url + '&dimension=sku');
  expect(grouped.summary.orders).toBe(after.summary.orders);
  expect(grouped.summary.sales).toBeCloseTo(after.summary.sales, 1);
  await data('POST', `/api/sales/orders/${order.id}/cancel`, {});
  const cancelled = await data('GET', url);
  expect(cancelled.summary.orders).toBe(before.summary.orders);
  expect(cancelled.summary.units).toBe(before.summary.units);
  expect(cancelled.summary.sales).toBeCloseTo(before.summary.sales, 1);
});
it('各维度订单汇总采用实际订单去重，不把多SKU明细计成多单', async () => {
  const dates = h.db.get<any>(
    'SELECT MIN(purchase_date) AS first,MAX(purchase_date) AS last FROM orders',
  );
  const expected = h.db.get<any>(
    "SELECT COUNT(DISTINCT o.id) AS n FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.status NOT IN ('cancelled','canceled') AND o.purchase_date BETWEEN ? AND ?",
    dates.first,
    dates.last,
  )!.n;
  for (const dimension of [
    'day',
    'store',
    'platform',
    'listing',
    'asin',
    'parent_asin',
    'sku',
    'owner',
  ]) {
    const result = await data(
      'GET',
      `/api/stats/sales?dimension=${dimension}&from=${dates.first}&to=${dates.last}`,
    );
    expect(result.summary.orders).toBe(expected);
  }
});

it('广告仪表盘取齐超过200条的跨店日期分页', async () => {
  const calls: number[] = [];
  const rows = Array.from({ length: 210 }, (_, id) => ({ id }));
  const result = await loadDashboardReport(async (page) => {
    calls.push(page);
    return {
      items: rows.slice((page - 1) * 200, page * 200),
      total: 210,
      summary: { spend: 0, sales: 0, impressions: 0, clicks: 0, acos: 0 },
    };
  });
  expect(result.items.length).toBe(210);
  expect(calls).toEqual([1, 2]);
});
it('广告仪表盘不把缺失的后续分页冒充完整结果', async () => {
  await expect(
    loadDashboardReport(async (page) => ({
      items: page === 1 ? [{ id: 1 }] : [],
      total: 2,
      summary: { spend: 0, sales: 0, impressions: 0, clicks: 0, acos: 0 },
    })),
  ).rejects.toThrow('分页数据不完整');
});
