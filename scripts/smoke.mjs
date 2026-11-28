// Browser smoke test: starts nothing itself – point it at a running server.
//   OLX_URL=http://localhost:8799 node scripts/smoke.mjs
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.env.OLX_URL ?? 'http://localhost:8787';
const out = new URL('../screenshots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const pages = (process.env.OLX_PAGES ?? '/,/sales/listings,/sales/orders,/sales/fbm-orders,/catalog/products,/system/users,/system/roles,/platform/stores,/approvals').split(',');

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text().slice(0, 300)}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message.slice(0, 300)}`));
page.on('response', (r) => { if (r.status() >= 500) errors.push(`[http ${r.status()}] ${r.url()}`); });

await page.goto(`${base}/login`);
await page.waitForSelector('input[placeholder="用户名"]');
await page.fill('input[placeholder="用户名"]', 'admin');
await page.fill('input[placeholder="密码"]', 'admin123');
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}login-home.png` });

for (const p of pages) {
  const before = errors.length;
  await page.goto(`${base}${p}`);
  await page.waitForTimeout(1800);
  const name = p === '/' ? 'home' : p.replace(/^\//, '').replace(/\//g, '_');
  await page.screenshot({ path: `${out}${name}.png`, fullPage: false });
  const text = (await page.textContent('body')) ?? '';
  const broken = /页面加载失败|Something went wrong|Cannot read properties|undefined is not/i.test(text);
  const tableRows = await page.locator('.ant-table-row').count();
  console.log(`${p.padEnd(24)} rows=${String(tableRows).padStart(4)} ${broken ? 'BROKEN' : errors.length > before ? 'errors' : 'ok'}`);
}
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${base}/`);
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}mobile-home.png` });

console.log(errors.length ? `\n${errors.length} error(s):\n${[...new Set(errors)].slice(0, 30).join('\n')}` : '\nno console/page errors');
await browser.close();
process.exit(errors.length ? 1 : 0);
