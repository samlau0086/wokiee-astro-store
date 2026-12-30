import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const tag = randomUUID();
function fixture(action) {
  return JSON.parse(execFileSync(process.env.PHP_BINARY, [
    '-c', process.env.PHP_CONFIG, '-d', 'mysqli.default_port=10034', '-d', 'display_errors=stderr',
    'scripts/contact-fixtures.php', action, tag, 'return',
  ], { encoding: 'utf8', env: process.env }).trim());
}
const data = fixture('check');
const fields = { 1: 'Return verification', 2: data.email, 3: 'TEST-RETURN-123',
  4: 'Sample shoes, quantity 1', 5: 'Other Reason', 6: 'Unworn, original packaging.' };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ baseURL });
await context.addInitScript(() => localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now())));
await context.route('**/api/cart', route => route.fulfill({ json: { cart: { total: '$0.00', subtotal: '$0.00', discountTotal: '$0.00', appliedCoupons: [], contents: { itemCount: 0, nodes: [] } } } }));
await context.route('**/api/account/session', route => route.fulfill({ json: { user: null } }));
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto('/shipping-returns');
  await page.locator('.information-service-links a[href="/request-return"]').click();
  await page.waitForURL('**/request-return');
  assert.equal(await page.locator('main h1').innerText(), 'Request a return');
  assert.equal(await page.locator('#contact-form').getAttribute('data-endpoint'), '/api/returns');
  const reason = page.getByRole('combobox', { name: 'Reason for return' });
  const details = page.locator('#contact-6');
  assert.equal(await details.isVisible(), false);
  assert.equal(await details.isDisabled(), true);
  assert.equal(await reason.locator('option').count(), 7);
  for (const width of [1440, 1044, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.addStyleTag({ content: 'astro-dev-toolbar { display: none !important; }' });
    await reason.selectOption('Other Reason');
    assert.equal(await details.isVisible(), true);
    assert.equal(await details.getAttribute('required'), '');
    await page.screenshot({ path: `.astro/returns-${width}.png`, fullPage: true });
    await reason.selectOption('Size does not fit');
    assert.equal(await details.isVisible(), false);
  }
  const post = (payload, origin = baseURL) => context.request.post('/api/returns', { data: payload, headers: { Origin: origin } });
  assert.equal((await post({ fields, website: '' }, 'https://invalid.example')).status(), 403);
  assert.equal((await post({ fields, website: 'spam' })).status(), 400);
  const invalid = await post({ fields: { ...fields, 2: 'bad', 3: '', 5: 'x'.repeat(3001) }, website: '' });
  assert.equal(invalid.status(), 400);
  assert.equal((await invalid.json()).errors.length, 3);
  const missingOther = await post({ fields: { ...fields, 6: '' }, website: '' });
  assert.equal(missingOther.status(), 400);
  assert.ok((await missingOther.json()).errors.some(error => error.id === 6));
  await reason.selectOption(fields[5]);
  for (const [id, value] of Object.entries(fields).filter(([id]) => id !== '5')) await page.locator(`#contact-${id}`).fill(value);
  await page.route('**/api/returns', route => route.fulfill({ status: 502, json: { message: 'Test connection failure.' } }));
  await page.getByRole('button', { name: 'Submit return request', exact: true }).click();
  await page.locator('#contact-status[data-state="error"]').waitFor();
  assert.equal(await page.locator('#contact-5').inputValue(), fields[5]);
  await page.unroute('**/api/returns');
  const response = page.waitForResponse(response => response.url().endsWith('/api/returns'));
  await page.getByRole('button', { name: 'Submit return request', exact: true }).click();
  const submitted = await response;
  assert.equal(submitted.status(), 200, await submitted.text());
  await page.locator('#contact-status[data-state="success"]').waitFor();
  assert.equal(await page.locator('#contact-5').inputValue(), '');
  assert.equal(await details.isVisible(), false);
  assert.equal(await details.isDisabled(), true);
  const entries = fixture('inspect');
  assert.equal(entries.length, 1);
  for (const [id, value] of Object.entries(fields)) assert.equal(entries[0][id], value);
  assert.equal((await post({ fields, website: '' })).status(), 400);
  assert.equal(fixture('inspect').length, 1);
  fixture('cleanup');
  const preset = await post({ fields: { ...fields, 5: 'Size does not fit', 6: 'Hidden stale details' }, website: '' });
  assert.equal(preset.status(), 200, await preset.text());
  const presetEntries = fixture('inspect');
  assert.equal(presetEntries[0]['5'], 'Size does not fit');
  assert.equal(presetEntries[0]['6'] || '', '');
  assert.deepEqual(errors, []);
  console.log('PASS 退货原因下拉、Other Reason 条件显示及必填、五种屏宽、非法选项拒绝、失败重试、两种原因真实入库、隐藏字段清空及提交后重置');
} finally {
  console.log('清理本次退货验收记录', fixture('cleanup'));
  await context.close();
  await browser.close();
}
