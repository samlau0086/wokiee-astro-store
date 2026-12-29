import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const user = { id: 1, email: 'account@example.test', first_name: 'Sample', display_name: 'Sample' };
const email = 'billing@example.test';
const order = {
  id: 123, number: '123', date: '2026-12-28', statusKey: 'processing', status: 'Processing',
  tracking: [{ carrier: 'Sample carrier', number: 'TRACK-123', url: '' }],
};
const errors = [];

try {
  for (const width of [1440, 390]) {
    for (const mode of ['guest', 'member', 'session-unavailable', 'session-unauthorized', 'session-expired']) {
      const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width, height: 1000 } });
      let expired = mode === 'session-expired';
      const member = ['member', 'session-expired'].includes(mode);
      const submissions = [];
      await context.route('**/api/account/session', (route) => route.fulfill({
        status: mode === 'session-unavailable' ? 503 : mode === 'session-unauthorized' ? 401 : 200,
        json: mode.startsWith('session-') && !expired ? { message: 'Session unavailable' } : { user: member ? user : null },
      }));
      await context.route('**/api/account/tracking', async (route) => {
        const data = route.request().postDataJSON();
        submissions.push(data);
        if (expired) {
          expired = false;
          await route.fulfill({ status: 401, json: { message: 'Your session has expired.' } });
          return;
        }
        const valid = data.order === '123' && (mode === 'member' ? !Object.hasOwn(data, 'email') : data.email === email);
        await route.fulfill({ status: valid ? 200 : 404, json: valid ? { order } : { message: 'We could not find an order matching those details.' } });
      });
      await context.route('**/api/cart', (route) => route.fulfill({ json: { cart: { total: '$0', subtotal: '$0', discountTotal: '$0', appliedCoupons: [], contents: { itemCount: 0, nodes: [] } } } }));
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/order-tracking?order=123');
      const form = page.locator('#account-tracking-form');
      const emailInput = form.getByRole('textbox', { name: 'Billing email', exact: true });
      const submit = form.getByRole('button', { name: 'Track order', exact: true });
      await form.waitFor();
      assert.equal(await form.getByRole('textbox', { name: 'Order number', exact: true }).inputValue(), '123');
      assert.equal(await emailInput.count(), member ? 0 : 1);
      if (!member) {
        await emailInput.fill('wrong@example.test');
        await submit.click();
        await page.locator('#account-status').getByText(/could not find/).waitFor();
        await emailInput.fill(email);
      }
      await submit.click();
      if (mode === 'session-expired') {
        await emailInput.waitFor();
        assert.equal(await form.getByRole('textbox', { name: 'Order number', exact: true }).inputValue(), '123');
        assert.equal(Object.hasOwn(submissions[0], 'email'), false);
        await emailInput.fill(email);
        await submit.click();
      }
      await page.getByText('TRACK-123', { exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, '/order-tracking');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await page.screenshot({ path: `.astro/tracking-${mode}-${width}.png`, fullPage: true });
      await context.close();
    }
    console.log(`PASS ${width}px 游客查询、登录免邮箱、错误输入、会话不可用/401/提交过期、订单号保留及页面布局`);
  }
  assert.deepEqual(errors, [], '浏览器不能出现脚本错误');
} finally {
  await browser.close();
}
