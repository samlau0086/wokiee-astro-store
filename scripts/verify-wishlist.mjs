import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const errors = [];
try {
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/shop');
  await page.waitForFunction(() => document.querySelector('[data-cart-loading]')?.hidden === true);
  const products = await page.locator('main [data-catalog-card]').evaluateAll((cards) => cards.map((card) => JSON.parse(card.dataset.catalogCard)));
  const simple = products.find((product) => product.slug === 'sample-red-sneakers');
  const variable = products.find((product) => product.slug === 'sample-cotton-tee');
  assert.ok(simple && variable);
  // 使用旧收藏结构，验证升级前记录可在没有商品卡片的页面继续加购。
  const legacy = [simple, variable].map(({ groups, variations, canAdd, ...product }) => product);
  await page.evaluate((data) => localStorage.setItem('wokiee-wishlist', JSON.stringify(data)), legacy);
  await page.goto('/order-tracking');
  await page.waitForFunction(() => document.querySelector('[data-cart-loading]')?.hidden === true);
  const drawer = page.locator('[data-catalog-dialog]');
  const open = async () => {
    await page.getByRole('button', { name: 'Wishlist', exact: true }).click();
    await drawer.waitFor();
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'));
  };
  const row = (name) => drawer.locator('.wishlist-item').filter({ has: page.locator('[data-saved-name]').filter({ hasText: name }) });
  await open();
  await row(simple.name).locator('[data-add-product]:enabled').waitFor();
  const tee = row(variable.name);
  await tee.locator('[data-add-product]:enabled').waitFor();
  assert.equal(await tee.locator('[data-card-choice][aria-pressed="true"]').innerText(), 'S');
  for (const width of [1440, 1044, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await drawer.boundingBox();
    assert.equal(Math.round(bounds.width), Math.min(448, width));
    assert.equal(Math.round(bounds.x + bounds.width), width);
    assert.equal(Math.round(bounds.y), 0);
    assert.equal(Math.round(bounds.height), 900);
    assert.equal(await drawer.evaluate((node) => node.scrollWidth > node.clientWidth), false);
    await page.screenshot({ path: `.astro/wishlist-${width}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  const close = drawer.locator('[data-catalog-close]');
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await drawer.locator('[data-saved-remove]').last().evaluate((node) => node === document.activeElement), true);
  await page.keyboard.press('Tab');
  assert.equal(await close.evaluate((node) => node === document.activeElement), true);
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: 'Wishlist', exact: true }).evaluate((node) => node === document.activeElement), true);
  console.log('PASS 旧收藏兼容、非列表页打开、五种屏宽抽屉、键盘焦点和 Esc');

  await open();
  await tee.getByRole('button', { name: 'M', exact: true }).click();
  const expected = variable.variations.find((variation) => variation.attributes.size === 'M');
  await page.route('**/api/cart', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Test purchase failed' }) })
    : route.continue());
  await tee.locator('[data-add-product]:enabled').click();
  await drawer.getByRole('status').filter({ hasText: 'Test purchase failed' }).waitFor();
  assert.equal(await drawer.isVisible(), true);
  await tee.locator('[data-add-product]:enabled').waitFor();
  await page.unroute('**/api/cart');
  const added = page.waitForResponse((response) => response.url().endsWith('/api/cart') && response.request().method() === 'POST');
  await tee.locator('[data-add-product]').click();
  const response = await added;
  assert.equal(response.ok(), true, await response.text());
  assert.equal(response.request().postDataJSON().variationId, expected.id);
  assert.deepEqual(response.request().postDataJSON().variation, [{ attributeName: 'size', attributeValue: 'M' }]);
  await drawer.waitFor({ state: 'hidden' });
  await page.locator('#mini-cart').waitFor();
  assert.equal(await page.evaluate(() => document.body.classList.contains('overflow-hidden')), true);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('wokiee-wishlist')).length), 2);
  await page.evaluate(() => window.closeDrawer('mini-cart'));
  await page.locator('#mini-cart').waitFor({ state: 'hidden' });
  await open();
  await row(simple.name).locator('[data-add-product]:enabled').waitFor();
  const simpleAdded = page.waitForResponse((result) => result.url().endsWith('/api/cart') && result.request().method() === 'POST');
  await row(simple.name).locator('[data-add-product]').click();
  const simpleResponse = await simpleAdded;
  assert.equal(simpleResponse.ok(), true, await simpleResponse.text());
  assert.equal(simpleResponse.request().postDataJSON().productId, simple.id);
  assert.equal(simpleResponse.request().postDataJSON().variationId, undefined);
  await drawer.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.closeDrawer('mini-cart'));
  await page.locator('#mini-cart').waitFor({ state: 'hidden' });
  console.log('PASS 真实简单商品与指定变体加购、失败恢复、成功切换购物车、收藏保持');

  let failed = false;
  await page.route('**/api/wishlist?*', (route) => {
    const slug = new URL(route.request().url()).searchParams.get('slug');
    if (slug === simple.slug && !failed) {
      failed = true;
      return route.fulfill({ status: 502, contentType: 'application/json', body: '{}' });
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
      ...(slug === simple.slug ? simple : variable), stock: 'Sold out', variations: [],
    }) });
  });
  await open();
  await row(simple.name).locator('[data-wishlist-retry]:visible').waitFor();
  assert.equal(await row(simple.name).locator('[data-card-add]').isDisabled(), true);
  await row(simple.name).locator('[data-wishlist-retry]').click();
  await row(simple.name).getByRole('status').filter({ hasText: 'Sold out' }).waitFor();
  assert.equal(await row(simple.name).locator('[data-card-add]').isDisabled(), true);
  await drawer.locator('[data-saved-remove]').first().click();
  assert.equal(await drawer.locator('.wishlist-item').count(), 1);
  await drawer.locator('[data-saved-remove]').click();
  await drawer.getByText('Your wishlist is empty.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('wokiee-wishlist')).length), 0);
  await page.mouse.click(20, 200);
  await drawer.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.body.style.overflow), '');
  await page.unroute('**/api/wishlist?*');
  await page.evaluate((data) => localStorage.setItem('wokiee-wishlist', JSON.stringify(data)), legacy);
  await page.reload();
  await open();
  const other = await context.newPage();
  await other.goto('/order-tracking');
  await other.evaluate(() => localStorage.removeItem('wokiee-wishlist'));
  await drawer.getByText('Your wishlist is empty.', { exact: true }).waitFor();
  await other.close();
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  console.log('PASS 商品刷新重试、售罄禁用、移除及空状态、多标签同步、遮罩关闭、无客户端错误');
} finally {
  await browser.close();
}
