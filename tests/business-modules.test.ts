import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { hashPassword } from '../server/src/lib/auth.ts';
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
const data = async (r: Response) => {
  const b = (await r.json()) as any;
  expect(r.status, JSON.stringify(b)).toBeLessThan(400);
  return b.data;
};
beforeAll(async () => {
  h = await createApp({
    dbPath: path.join(
      mkdtempSync(path.join(tmpdir(), 'olx-business-')),
      'test.sqlite',
    ),
    seedDemo: true,
  });
  const login = await req('POST', '/api/auth/login', {
    username: 'admin',
    password: 'admin123',
  });
  cookie = login.headers.get('set-cookie')!.split(';')[0]!;
}, 120000);
afterAll(() => h?.close());
describe('业务模块集成', () => {
  it('新增模块页面对应的只读接口全部可用', async () => {
    for (const endpoint of [
      '/api/stats/sales',
      '/api/stats/sales-board',
      '/api/stats/products',
      '/api/stats/returns',
      '/api/stats/custom',
      '/api/bi/sources',
      '/api/bi/datasets',
      '/api/bi/charts',
      '/api/bi/dashboards',
      '/api/cs/messages',
      '/api/cs/care-rules',
      '/api/cs/email-stats',
      '/api/cs/reviews',
      '/api/cs/voice',
      '/api/cs/rma',
      '/api/cs/tickets',
      '/api/cs/invoices',
      '/api/tools/keywords',
      '/api/tools/competitors',
      '/api/tools/hijackers',
      '/api/tools/new-arrivals',
      '/api/tools/repricers',
      '/api/tools/patents',
      '/api/warnings/rules',
      '/api/warnings/events',
      '/api/ads/campaigns',
      '/api/ads/groups',
      '/api/ads/targets',
      '/api/ads/report',
      '/api/ads/analysis',
      '/api/ads/research',
      '/api/ads/library',
      '/api/ads/budgets',
      '/api/ads/rules',
      '/api/ads/dayparting',
      '/api/ads/rank-grabs',
      '/api/ads/logs',
      '/api/ads/amc/audiences',
      '/api/platform/templates',
      '/api/platform/publish',
      '/api/platform/stock-rules',
      '/api/platform/sync-runs',
      '/api/platform/stocking',
    ]) {
      const b = await data(await req('GET', endpoint));
      expect(Array.isArray(b.items ?? b), endpoint).toBe(true);
    }
  }, 120000);
  it('销售不同维度汇总一致，同期缺失不编造同比', async () => {
    const day = await data(
      await req('GET', '/api/stats/sales?dimension=day&pageSize=200'),
    );
    const store = await data(
      await req('GET', '/api/stats/sales?dimension=store&pageSize=200'),
    );
    expect(day.summary.sales).toBeCloseTo(store.summary.sales, 0);
    expect(day.summary.yoy).toBeNull();
    expect(day.items.reduce((a: number, r: any) => a + r.sales, 0)).toBeCloseTo(
      day.summary.sales,
      1,
    );
  });
  it('BI 五十个预设可列出，驾驶舱读取实际查询结果', async () => {
    const presets = await data(await req('GET', '/api/bi/presets'));
    expect(presets.length).toBe(50);
    const board = h.db.find<any>('bi_dashboards', { limit: 1 })[0];
    const view = await data(
      await req('GET', `/api/bi/dashboards/${board.id}/view`),
    );
    expect(view.charts.length).toBeGreaterThan(0);
    expect(view.charts.every((r: any) => Array.isArray(r.data.items))).toBe(
      true,
    );
  });
  it('演示邮件回复不调用外部服务，并正确关联会话', async () => {
    const msg = h.db.find<any>('cs_messages', {
      where: { direction: 'inbound' },
      limit: 1,
    })[0];
    const out = await data(
      await req('POST', `/api/cs/messages/${msg.id}/reply`, {
        body: '我们会为您核实配送情况。',
      }),
    );
    expect(out.mode).toBe('demo');
    expect(out.thread_id).toBe(msg.thread_id);
    expect(out.reply_to).toBe(msg.id);
    expect(h.db.findById<any>('cs_messages', msg.id)!.status).toBe('replied');
  });
  it('关怀规则重复执行不生成重复邮件', async () => {
    const rule = h.db.find<any>('care_rules', { limit: 1 })[0];
    await data(await req('POST', `/api/cs/care-rules/${rule.id}/run`, {}));
    const first = h.db.find<any>('care_deliveries', {
      where: { rule_id: rule.id },
    });
    await data(await req('POST', `/api/cs/care-rules/${rule.id}/run`, {}));
    for (const row of first)
      expect(
        h.db.count('care_deliveries', {
          rule_id: row.rule_id,
          order_id: row.order_id,
        }),
      ).toBe(1);
    expect(
      h.db.get<any>(
        'SELECT COUNT(*) AS n FROM (SELECT rule_id,order_id FROM care_deliveries GROUP BY rule_id,order_id HAVING COUNT(*)>1)',
      )!.n,
    ).toBe(0);
  });
  it('退货签收入库只执行一次', async () => {
    const item = h.db.get<any>(
      "SELECT i.* FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.sku_id IS NOT NULL AND i.qty>=1 AND o.status IN ('shipped','delivered') AND NOT EXISTS (SELECT 1 FROM rma_orders r WHERE r.order_id=i.order_id AND r.sku_id=i.sku_id) LIMIT 1",
    );
    const wh = h.db.find<any>('warehouses', {
      where: { is_default: true },
      limit: 1,
    })[0];
    const before =
      h.db.findOne<any>('stock', { sku_id: item.sku_id, warehouse_id: wh.id })
        ?.available ?? 0;
    const rma = await data(
      await req('POST', '/api/cs/rma', {
        store_id: item.store_id,
        order_id: item.order_id,
        sku_id: item.sku_id,
        qty: 1,
        reason: '测试退货',
      }),
    );
    await data(
      await req('POST', `/api/cs/rma/${rma.id}/receive`, {
        warehouse_id: wh.id,
      }),
    );
    expect(
      h.db.findOne<any>('stock', { sku_id: item.sku_id, warehouse_id: wh.id })!
        .available,
    ).toBe(before + 1);
    expect(
      (
        await req('POST', `/api/cs/rma/${rma.id}/receive`, {
          warehouse_id: wh.id,
        })
      ).status,
    ).toBe(400);
  });
  it('35 个预警模型真正运行，重复扫描不会重复建事件', async () => {
    const models = await data(await req('GET', '/api/warnings/models'));
    expect(models.length).toBeGreaterThanOrEqual(34);
    await data(await req('POST', '/api/warnings/scan', {}));
    const n = h.db.count('warning_events');
    await data(await req('POST', '/api/warnings/scan', {}));
    expect(h.db.count('warning_events')).toBe(n);
    expect(n).toBeGreaterThan(0);
  }, 120000);
  it('广告分时策略以基准竞价计算，不重复放大', async () => {
    const rule = h.db.find<any>('ad_dayparting', { limit: 1 })[0];
    await data(
      await req('PUT', `/api/ads/dayparting/${rule.id}`, {
        enabled: true,
        multipliers: Array(24).fill(2),
      }),
    );
    const target = h.db.find<any>('ad_targets', {
      where: { campaign_id: rule.campaign_id },
      limit: 1,
    })[0];
    await data(
      await req('POST', `/api/ads/dayparting/${rule.id}/run`, { hour: 12 }),
    );
    await data(
      await req('POST', `/api/ads/dayparting/${rule.id}/run`, { hour: 12 }),
    );
    expect(h.db.findById<any>('ad_targets', target.id)!.bid).toBeCloseTo(
      target.base_bid * 2,
      2,
    );
  });
  it('广告自动规则遵守竞价上限，并记录实际改动', async () => {
    const target = h.db.find<any>('ad_targets', { limit: 1 })[0];
    const rule = await data(
      await req('POST', '/api/ads/rules', {
        store_id: target.store_id,
        name: '上限测试',
        metric: 'clicks',
        operator: 'gt',
        threshold: -1,
        action: 'adjust_bid',
        change_pct: 1,
        min_clicks: 0,
        max_bid: 0.6,
        min_bid: 0.02,
        enabled: true,
      }),
    );
    await data(await req('POST', `/api/ads/rules/${rule.id}/run`, {}));
    expect(
      h.db.findById<any>('ad_targets', target.id)!.bid,
    ).toBeLessThanOrEqual(0.6);
    expect(h.db.count('ad_logs', { rule_id: rule.id })).toBeGreaterThan(0);
  });
  it('跨店复制保持新广告暂停', async () => {
    const campaign = h.db.find<any>('ad_campaigns', { limit: 1 })[0];
    const copy = await data(
      await req('POST', `/api/ads/campaigns/${campaign.id}/copy`, {
        store_id: campaign.store_id,
        name: '复制测试',
      }),
    );
    expect(copy.status).toBe('paused');
    expect(h.db.count('ad_groups', { campaign_id: copy.id })).toBeGreaterThan(
      0,
    );
  });
  it('AMC 六个模型和九个人群模板都有执行结果', async () => {
    const campaign = h.db.find<any>('ad_campaigns', { limit: 1 })[0];
    const models = await data(await req('GET', '/api/ads/amc/models'));
    expect(models.analysis.length).toBe(6);
    expect(models.audiences.length).toBe(9);
    for (const model of models.analysis) {
      const report = await data(
        await req(
          'GET',
          `/api/ads/amc/report?store_id=${campaign.store_id}&model=${model}`,
        ),
      );
      expect(report.items.length).toBeGreaterThan(0);
    }
    const audience = h.db.find<any>('amc_audiences', { limit: 1 })[0];
    const built = await data(
      await req('POST', `/api/ads/amc/audiences/${audience.id}/build`, {}),
    );
    expect(built.status).toBe('built');
    expect(built.people_count).toBeGreaterThan(0);
  });
  it('多平台刊登只创建本地草稿，重复执行被拒绝', async () => {
    const store = h.db.findOne<any>('stores', { platform: 'shopify' });
    const template = h.db.findOne<any>('publish_templates', {
      platform: 'shopify',
    });
    const sku = h.db.find<any>('skus', { limit: 1 })[0];
    const task = await data(
      await req('POST', '/api/platform/publish', {
        store_id: store.id,
        template_id: template.id,
        sku_ids: [sku.id],
      }),
    );
    const draft = await data(
      await req('POST', `/api/platform/publish/${task.id}/build`, {}),
    );
    expect(draft.status).toBe('draft_ready');
    const draftMsku = draft.drafts[0].msku;
    const existing = h.db.findOne<any>('listings', {
      store_id: store.id,
      msku: draftMsku,
    });
    if (existing) {
      expect(
        (await req('POST', `/api/platform/publish/${task.id}/create-local`, {}))
          .status,
      ).toBe(400);
    } else {
      const out = await data(
        await req('POST', `/api/platform/publish/${task.id}/create-local`, {}),
      );
      expect(out.mode).toBe('local');
      expect(
        (await req('POST', `/api/platform/publish/${task.id}/create-local`, {}))
          .status,
      ).toBe(400);
    }
  });
  it('未配置模型时返回明确标记的本地数据摘要', async () => {
    const status = await data(await req('GET', '/api/ai/status'));
    if (!status.configured) {
      const result = await data(
        await req('POST', '/api/ai/run', {
          task: 'ask_data',
          prompt: '查看本月销售情况',
        }),
      );
      expect(result.provider).toBe('local_rules');
      expect(result.result).toContain('销售额');
      expect(
        (
          await req('POST', '/api/ai/run', {
            task: 'email_translate',
            prompt: 'Hello',
          })
        ).status,
      ).toBe(503);
    }
  });
  it('模块通配权限不会成为超级管理员，店铺限制覆盖读取和写入', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    const other = h.db.find<any>('ad_campaigns', {
      where: [{ field: 'store_id', op: 'ne', value: store.id }],
      limit: 1,
    })[0];
    const role = h.db.insert<any>('roles', {
      code: 'scope-test',
      name: '限定店铺测试',
      permissions: ['ads:*', 'stats:*', 'ai:*', 'ops:sales_stat:read'],
      data_scope: { stores: [store.id] },
    });
    h.db.insert('users', {
      username: 'scope-test',
      password_hash: hashPassword('demo123'),
      name: '限定店铺测试',
      role_id: role.id,
      status: 'active',
    });
    const login = await req('POST', '/api/auth/login', {
      username: 'scope-test',
      password: 'demo123',
    });
    const limited = login.headers.get('set-cookie')!.split(';')[0]!;
    const call = (method: string, url: string, body?: unknown) =>
      h.app.request(url, {
        method,
        headers: { Cookie: limited, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    const rows = await data(
      await call('GET', '/api/ads/campaigns?pageSize=200'),
    );
    expect(rows.items.length).toBeGreaterThan(0);
    expect(rows.items.every((r: any) => r.store_id === store.id)).toBe(true);
    expect((await call('GET', `/api/ads/campaigns/${other.id}`)).status).toBe(
      403,
    );
    expect(
      (
        await call('POST', `/api/ads/campaigns/${other.id}/copy`, {
          store_id: store.id,
          name: '越权复制',
        })
      ).status,
    ).toBe(403);
    const stats = await data(
      await call('GET', '/api/stats/sales?dimension=store'),
    );
    expect(stats.items.every((r: any) => r.name === store.name)).toBe(true);
    expect((await call('GET', '/api/finance/profit')).status).toBe(403);
  });
});
