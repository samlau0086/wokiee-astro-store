import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
try {
  await page.goto('/shop');
  await page.getByRole('link', { name: 'Wokiee integration simple', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('[data-cart-loading]')?.hidden === true);
  await page.getByRole('link', { name: 'Wokiee integration simple', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-cart-loading]')?.hidden === true);
  await page.locator('#product-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '1');
  await page.goto('/cart');
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '1');
  await page.locator('main').getByRole('button', { name: 'Increase quantity' }).click();
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '2');
  await page.goto('/product/wokiee-integration-variable');
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '2');
  await page.locator('.variation-option').filter({ hasText: /^\s*M\s*$/ }).click();
  await page.locator('#product-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '3');
  await page.goto('/cart');
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '3');
  const coupon = process.env.TEST_COUPON;
  assert.ok(coupon, '请通过 TEST_COUPON 提供临时优惠码');
  await page.locator('main input[name="code"]').fill(coupon);
  await page.locator('main [data-coupon-form] button').click();
  await page.locator('main [data-cart-coupons]').getByRole('button').waitFor();
  assert.match(await page.locator('main [data-cart-total]').innerText(), /315/);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '3');
  const checkoutResult = await page.evaluate(async () => {
    const response = await fetch('/api/cart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'checkout' }),
    });
    return { status: response.status, data: await response.json() };
  });
  assert.equal(checkoutResult.status, 200);
  assert.equal(checkoutResult.data.checkoutUrl, '/checkout?step=delivery');
  await page.goto(checkoutResult.data.checkoutUrl);
  await page.locator('[data-checkout-app]').waitFor();
  await page.locator('[data-checkout-panel="1"]').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Back to cart' }).click();
  assert.equal(new URL(page.url()).searchParams.get('step'), 'cart');
  await page.getByText('Wokiee integration simple', { exact: true }).first().waitFor();
  await page.getByText('Wokiee integration variable', { exact: false }).first().waitFor();
  console.log('PASS 商品、规格、加购、数量、优惠码、刷新持久化、WooCommerce 结账会话');
  await page.goto('/shop?search=does-not-exist');
  await page.getByText('No products found.', { exact: true }).waitFor();
  const missing = await page.goto('/product/does-not-exist');
  assert.equal(missing.status(), 404);
  await page.getByRole('heading', { name: 'Page not found or no longer available' }).waitFor();
  await page.goto('/cart');
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '3');
  await page.locator('main').getByRole('button', { name: 'Remove', exact: true }).first().click();
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '1');
  await page.locator('main').getByRole('button', { name: 'Remove', exact: true }).first().click();
  await page.waitForFunction(() => document.querySelector('[data-cart-count]')?.textContent === '0');
  assert.equal(await page.locator('main [data-checkout]').isDisabled(), true);
  const second = await browser.newContext({ baseURL });
  const clean = await second.request.get('/api/cart');
  assert.equal((await clean.json()).cart.contents.itemCount, 0);
  await second.close();
  const denied = await context.request.post('/api/cart', {
    headers: { Origin: 'https://unrelated.example' },
    data: { action: 'add', productId: 13, quantity: 1 },
  });
  assert.equal(denied.status(), 403);
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/shop');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await page.screenshot({ path: `.astro/storefront-${viewport.width}.png`, fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log('PASS 空结果、404、移除商品、会话隔离、来源校验、桌面及移动端布局');
} catch (error) {
  console.error('测试停留地址', page.url());
  await page.screenshot({ path: '.astro/storefront-test-failure.png', fullPage: true });
  throw error;
} finally {
  await browser.close();
}
