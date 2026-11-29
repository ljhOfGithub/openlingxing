import { beforeAll, afterAll, it, expect } from 'vitest';
import { createApp, type AppHandle } from '../server/src/app.ts';
let h: AppHandle;
let cookie = '';
let store: any;
const call = (method: string, url: string, body?: unknown) =>
  h.app.request(url, {
    method,
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
beforeAll(async () => {
  h = await createApp({
    dbPath: ':memory:',
    modules: ['system', 'catalog', 'sales', 'inventory', 'ads'],
    seedDemo: true,
  });
  const response = await call('POST', '/api/auth/login', {
    username: 'admin',
    password: 'admin123',
  });
  cookie = response.headers.get('set-cookie')!.split(';')[0]!;
  store = h.db.find<any>('stores', {
    where: { platform: 'temu' },
    limit: 1,
  })[0];
  for (const [person, channel, type, time] of [
    ['loop-buyer', 'SP', 'impression', '00:00'],
    ['loop-buyer', 'SP', 'click', '00:30'],
    ['loop-buyer', 'SP', 'purchase', '01:00'],
    ['loop-buyer', 'SB', 'impression', '02:00'],
    ['loop-once', 'SP', 'impression', '00:00'],
    ['loop-repeat', 'SP', 'impression', '00:00'],
    ['loop-repeat', 'SP', 'impression', '01:00'],
    ['loop-repeat', 'SP', 'impression', '02:00'],
  ])
    h.db.insert('amc_events', {
      store_id: store.id,
      person_key: person,
      ad_type: channel,
      event_type: type,
      occurred_at: `2026-11-01T${time}:00Z`,
      revenue: type === 'purchase' ? 20 : 0,
    });
}, 120000);
afterAll(() => h?.close());
it('AMC末次触点使用购买前触点，不把购买后曝光归为成交来源', async () => {
  const response = await call(
    'GET',
    `/api/ads/amc/report?store_id=${store.id}&model=last_touch`,
  );
  expect(response.status).toBe(200);
  const { data } = (await response.json()) as any;
  const converted = data.items.find((r: any) => r.purchases > 0);
  expect(converted.name).toBe('SP');
  expect(converted.currency).toBe(store.currency);
});
it('人群最低事件次数适用于每种人群模型', async () => {
  const created = await call('POST', '/api/ads/amc/audiences', {
    store_id: store.id,
    name: '至少三次曝光未购买',
    model: 'exposed_no_purchase',
    min_events: 3,
  });
  expect(created.status).toBe(201);
  const { data: audience } = (await created.json()) as any;
  const built = await call(
    'POST',
    `/api/ads/amc/audiences/${audience.id}/build`,
    {},
  );
  expect(built.status).toBe(200);
  const { data } = (await built.json()) as any;
  expect(data.people_count).toBe(1);
});

it('AMC无店铺或未知模型必须返回可理解的参数错误', async () => {
  expect((await call('GET', '/api/ads/amc/report')).status).toBe(400);
  expect(
    (
      await call(
        'GET',
        `/api/ads/amc/report?store_id=${store.id}&model=unknown`,
      )
    ).status,
  ).toBe(400);
});
