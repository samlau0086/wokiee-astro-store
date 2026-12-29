import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const base = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
try {
  const context = await browser.newContext();
  await context.route('**/api/cart', (route) => route.fulfill({ json: { cart: { total: '0', subtotal: '0', discountTotal: '0', appliedCoupons: [], contents: { itemCount: 0, nodes: [] } } } }));
  await context.route('**/api/account/session', (route) => route.fulfill({ json: { user: null } }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const width of [1440, 1044, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${base}/payment`);
    await page.locator('main h1').waitFor();
    assert.equal(await page.locator('main h1').textContent(), 'Payment');
    if (width < 1024) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const host = width >= 1024 ? page.locator('header') : page.locator('#mobile-menu');
    const country = host.locator('[data-locale-menu="country"]');
    const language = host.locator('[data-locale-menu="language"]');
    await country.locator('summary').click();
    await country.locator('[data-country="FR"]').click();
    assert.equal(await country.locator('[data-country-label]').textContent(), 'France (EUR €)');
    const flag = country.locator('[data-country-flag]');
    assert.ok(await flag.evaluate((image) => image.complete && image.naturalWidth > 0));
    await language.locator('summary').click();
    await language.locator('[data-language="de"]').click();
    assert.equal(await language.locator('[data-language-label]').textContent(), 'Deutsch');
    await country.locator('summary').click();
    await page.keyboard.press('Escape');
    assert.equal(await country.getAttribute('open'), null);
    await language.locator('summary').click();
    await page.screenshot({ path: `.astro/locale-${width}.png` });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const name of ['TikTok', 'Instagram', 'YouTube']) {
      assert.ok(await host.getByRole('link', { name, exact: true }).count());
    }
    assert.equal(await host.getByRole('link', { name: 'Location', exact: true }).count(), 0);
    await page.goto(`${base}/warranty`);
    assert.equal(await page.locator('main h1').textContent(), 'Warranty');
    assert.equal(await page.locator('header [data-country-label]').textContent(), 'France (EUR €)');
    assert.equal(await page.locator('header [data-language-label]').textContent(), 'Deutsch');
    console.log(`PASS ${width}px 菜单选择、国旗、持久化、Esc、社媒及布局`);
  }
  assert.deepEqual(errors, []);
  await context.close();
} finally {
  await browser.close();
}
