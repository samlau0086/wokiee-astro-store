import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const user = { id: 1, email: 'skeleton@example.com', first_name: 'Sample', last_name: 'Customer', display_name: 'Sample Customer' };
const order = { id: 1, number: '1', date: '2026-12-27', status: 'Processing', statusKey: 'processing', total: '99', currency: 'USD', tracking: [], items: [], totals: [] };
const cart = { total: '$0.00', subtotal: '$0.00', discountTotal: '$0.00', appliedCoupons: [], contents: { itemCount: 0, nodes: [] } };
const pages = [
  '/account', '/account/orders', '/account/orders/1', '/account/addresses', '/account/profile',
  '/account/login', '/account/register', '/account/forgot-password', '/account/reset-password', '/order-tracking',
];
const errors = [];

function hold() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}

async function noOverflow(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '页面不能横向溢出');
}

async function checkDrawerSkeleton(page) {
  await page.locator('#mini-cart [data-panel]').evaluate(async (panel) => {
    await Promise.all(panel.getAnimations().map((animation) => animation.finished));
  });
  const drawerLoading = page.locator('#mini-cart [data-cart-loading]');
  const loadingBounds = await drawerLoading.boundingBox();
  const rowBounds = await drawerLoading.locator('.skeleton-cart-row').first().boundingBox();
  assert.equal(rowBounds.x, loadingBounds.x + 20, '骨架屏保留商品列表左侧内边距');
  assert.equal(rowBounds.width, loadingBounds.width - 40, '骨架屏保留商品列表两侧内边距');
  const imageBounds = await drawerLoading.locator('.skeleton-product-image').first().boundingBox();
  assert.ok(Math.abs(imageBounds.width - Math.min(120, rowBounds.width * .34)) < 1, '缩略图列宽与真实商品一致');
  assert.ok(Math.abs(imageBounds.height - imageBounds.width * 154 / 120) < 1, '缩略图比例与真实商品一致');
  assert.equal(await drawerLoading.evaluate((node) => node.scrollWidth <= node.clientWidth), true, '抽屉骨架屏不能横向溢出');
}

try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ baseURL, viewport: { width, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    let accountGate;
    let cartGate;
    let reviewGate;
    let questionGate;
    let guest = false;
    let accountError = false;
    let cartError = false;
    let reviewError = false;
    let questionError = false;
    let reviewTotal = 0;

    await context.route('**/api/account/**', async (route) => {
      await accountGate?.promise;
      const action = new URL(route.request().url()).pathname.split('/').at(-1);
      const data = {
        session: { user: guest ? null : user, registration: true },
        orders: { orders: [order], order, pages: 1, page: 1, total: 1 },
        addresses: { version: 1, addresses: [], billing: '', shipping: '' },
        countries: { countries: { US: 'United States' }, states: {} },
      };
      await route.fulfill({ status: accountError ? 503 : 200, json: accountError ? { message: 'Test service unavailable' } : data[action] });
    });
    await context.route('**/api/cart', async (route) => {
      await cartGate?.promise;
      await route.fulfill({ status: cartError ? 503 : 200, json: cartError ? { error: 'Test cart unavailable' } : { cart } });
    });
    await context.route('**/api/reviews?**', async (route) => {
      await reviewGate?.promise;
      await route.fulfill({
        status: reviewError ? 503 : 200,
        json: {
          total: reviewTotal, average: 5, page: 1, pages: 1, canSubmit: true,
          reviews: reviewTotal ? [{ id: 1, author: 'Sample', date: '2026-12-27', content: 'Sample review', rating: 5, verified: true, images: [], replies: [], votes: { up: 0, down: 0, selected: 0 } }] : [],
        },
      });
    });
    await context.route('**/api/questions', async (route) => {
      await questionGate?.promise;
      await route.fulfill({ status: questionError ? 503 : 200, json: questionError ? { error: 'Test question unavailable' } : { success: true } });
    });

    for (const path of pages) {
      guest = /login|register|forgot-password|reset-password/.test(path);
      accountGate = hold();
      await page.goto(path);
      await page.locator('#account-content .skeleton').first().waitFor();
      assert.equal(await page.locator('#account-content').getAttribute('aria-busy'), 'true');
      assert.equal(await page.locator('#account-content').innerText(), '');
      assert.equal(await page.locator('#account-content [role="status"]').count(), 1);
      await noOverflow(page);
      if (path === '/account/orders') await page.screenshot({ path: `.astro/skeleton-orders-${width}.png`, fullPage: true });
      accountGate.release();
      await page.waitForFunction(() => !document.querySelector('#account-content')?.hasAttribute('aria-busy'));
      assert.equal(await page.locator('#account-content .skeleton').count(), 0);
      assert.equal(await page.locator('#account-retry').count(), 0, `${path} 应成功加载`);
    }
    guest = false;
    accountError = true;
    await page.goto('/account/orders');
    await page.locator('#account-retry').waitFor();
    assert.equal(await page.locator('#account-content .skeleton').count(), 0);
    accountError = false;
    await page.locator('#account-retry').click();
    await page.locator('.account-table').waitFor();

    cartGate = hold();
    await page.goto('/cart');
    await page.locator('main [data-cart-loading] .skeleton').first().waitFor();
    await page.evaluate(() => window.openDrawer('mini-cart'));
    await page.locator('#mini-cart [data-cart-loading] .skeleton').first().waitFor();
    await checkDrawerSkeleton(page);
    await noOverflow(page);
    await page.screenshot({ path: `.astro/skeleton-cart-${width}.png`, fullPage: true });
    cartGate.release();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((node) => node.hidden));
    assert.equal(await page.locator('[data-cart-loading] .skeleton').count(), 0);
    cartError = true;
    await page.goto('/cart');
    await page.locator('main [data-cart-loading]').getByRole('button', { name: 'Try again' }).waitFor();
    assert.equal(await page.locator('[data-cart-loading] .skeleton').count(), 0);
    cartError = false;
    await page.locator('main [data-cart-loading]').getByRole('button', { name: 'Try again' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((node) => node.hidden));

    for (const mode of ['empty', 'populated', 'error']) {
      reviewGate = hold();
      reviewTotal = mode === 'populated' ? 1 : 0;
      reviewError = mode === 'error';
      await page.goto('/product/sample-color-size-sneakers');
      await page.locator('[data-review-summary] .skeleton').waitFor();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await page.locator('[data-review-summary] .skeleton').evaluate((node) => getComputedStyle(node).animationName), 'none');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      reviewGate.release();
      await page.waitForFunction(() => !document.querySelector('[data-review-summary]')?.hasAttribute('aria-busy'));
      assert.equal(await page.locator('[data-review-summary] .skeleton').count(), 0);
      assert.match(await page.locator('[data-review-summary]').innerText(), mode === 'error' ? /temporarily unavailable/ : mode === 'empty' ? /No reviews yet/ : /5.0 out of 5/);
    }

    await page.locator('[data-question-open]').click();
    const form = page.locator('.question-form');
    const submit = form.getByRole('button', { name: 'Send', exact: true });
    for (const fail of [true, false]) {
      questionError = fail;
      questionGate = hold();
      await form.locator('[name="name"]').fill('Sample');
      await form.locator('[name="email"]').fill('skeleton@example.com');
      await form.locator('[name="question"]').fill('Skeleton interface test');
      const before = await submit.boundingBox();
      await submit.click();
      await form.locator('.question-submit-skeleton').waitFor();
      assert.equal(await form.locator('.question-submit').getAttribute('aria-busy'), 'true');
      const during = await form.locator('.question-submit').boundingBox();
      assert.equal(during.width, before.width, '发送期间按钮宽度保持稳定');
      assert.equal(during.height, before.height, '发送期间按钮高度保持稳定');
      await noOverflow(page);
      questionGate.release();
      await page.waitForFunction(() => !document.querySelector('.question-submit')?.disabled);
      assert.equal(await form.locator('.question-submit-skeleton').isVisible(), false);
      assert.equal(await submit.innerText(), 'Send');
      assert.match(await form.locator('.question-message').innerText(), fail ? /unavailable/ : /Thank you/);
    }
    assert.equal(await page.locator('body').innerText().then((text) => /\bLoading(?:…|\.{3})|\bSending\.{3}/.test(text)), false);
    await context.close();
    console.log(`PASS ${width}px 账户各页、购物车与抽屉、评价、提问按钮、成功/空数据/错误/重试、减少动态效果及横向溢出`);
  }
  const narrow = await browser.newContext({ baseURL, viewport: { width: 320, height: 960 }, ignoreHTTPSErrors: true });
  const narrowGate = hold();
  await narrow.route('**/api/cart', async (route) => {
    await narrowGate.promise;
    await route.fulfill({ json: { cart } });
  });
  await narrow.route('**/api/account/session', (route) => route.fulfill({ json: { user: null, registration: true } }));
  const narrowPage = await narrow.newPage();
  narrowPage.on('pageerror', (error) => errors.push(error.message));
  await narrowPage.goto('/shipping-returns');
  await narrowPage.evaluate(() => window.openDrawer('mini-cart'));
  await narrowPage.locator('#mini-cart [data-cart-loading] .skeleton').first().waitFor();
  await checkDrawerSkeleton(narrowPage);
  await narrowPage.screenshot({ path: '.astro/skeleton-cart-320.png', fullPage: true });
  narrowGate.release();
  await narrowPage.locator('#mini-cart [data-cart-loading]').waitFor({ state: 'hidden' });
  await narrow.close();
  console.log('PASS 320px Mini Cart 骨架屏间距、图片比例、抽屉内溢出及加载完成');
  const live = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  const page = await live.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/account/login');
  await page.locator('#account-auth-form').waitFor();
  await page.goto('/cart');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((node) => node.hidden));
  await page.goto('/product/sample-color-size-sneakers');
  await page.waitForFunction(() => !document.querySelector('[data-review-summary]')?.hasAttribute('aria-busy'));
  assert.doesNotMatch(await page.locator('[data-review-summary]').innerText(), /temporarily unavailable/);
  await live.close();
  console.log('PASS 本机真实后端账户、购物车、评价只读冒烟检查');
  assert.deepEqual(errors, [], '浏览器不能出现脚本错误');
} finally {
  await browser.close();
}
