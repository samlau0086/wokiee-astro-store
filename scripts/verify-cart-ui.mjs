import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';

try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 960 },
      ignoreHTTPSErrors: true,
    });
    await context.addInitScript(() => {
      localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now()));
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    let quantity = 1;
    let threshold = 100;
    let finishUpdate;
    const item = {
      key: 'cart-ui-test-item',
      quantity,
      total: '$37.00',
      product: {
        node: {
          name: 'Oversized T-Shirt with Short Sleeves',
          slug: 'oversized-t-shirt',
          image: { sourceUrl: 'https://store.local/cart-ui-shirt.svg' },
        },
      },
      variation: { node: { attributes: { nodes: [{ name: 'Color', value: 'Beige' }, { name: 'Size', value: 'S' }] } } },
    };
    const makeCart = () => ({
      total: `$${(37 * quantity).toFixed(2)}`,
      subtotal: `$${(37 * quantity).toFixed(2)}`,
      discountTotal: '$0.00',
      appliedCoupons: [],
      contents: { itemCount: quantity, nodes: quantity ? [{ ...item, quantity, total: `$${(37 * quantity).toFixed(2)}` }] : [] },
    });

    await context.route('**/api/cart', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ json: { cart: makeCart(), storefrontShippingProgress: threshold ? { threshold, amount: 37 * quantity, qualified: 37 * quantity >= threshold } : null } });
        return;
      }
      const body = route.request().postDataJSON();
      if (body.action === 'update') {
        const fail = await new Promise((resolve) => { finishUpdate = resolve; });
        finishUpdate = undefined;
        if (fail) {
          const error = body.quantity === 0 ? 'Could not remove item. Please try again.' : 'Could not update item. Please try again.';
          await route.fulfill({ status: 500, json: { error } });
          return;
        }
        quantity = body.quantity;
        await route.fulfill({ json: { cart: makeCart(), storefrontShippingProgress: threshold ? { threshold, amount: 37 * quantity, qualified: 37 * quantity >= threshold } : null } });
        return;
      }
      if (body.action === 'checkout') {
        await route.fulfill({ json: { checkoutUrl: '/checkout?step=delivery' } });
        return;
      }
      await route.fulfill({ status: 400, json: { error: 'Unexpected cart action.' } });
    });
    await context.route('**/api/account/**', async (route) => {
      const action = new URL(route.request().url()).pathname.split('/').at(-1);
      await route.fulfill({ json: action === 'countries' ? { countries: {}, states: {} } : { user: null } });
    });
    await context.route('**/cart-ui-shirt.svg', async (route) => {
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="200"><rect width="160" height="200" fill="#eee"/><path d="M45 35h70l25 30-18 18-13-12v95H51V71L38 83 20 65z" fill="#d3cbbc"/></svg>',
      });
    });

    await page.goto('/cart');
    const cartPage = page.locator('main');
    await cartPage.locator('[data-cart-loading]').waitFor({ state: 'hidden' });
    const verifyItemLoading = async (view, { quantity: nextQuantity, fail = false, button = 'Increase quantity' }) => {
      const row = view.locator('.cart-item');
      const previousQuantity = await row.locator('.cart-item-quantity span').innerText();
      const before = await row.boundingBox();
      await row.getByRole('button', { name: button, exact: true }).click();
      const loading = row.getByRole('status', { name: nextQuantity === 0 ? 'Removing item' : 'Updating item' });
      await loading.waitFor({ state: 'visible' });
      assert.equal(await row.getAttribute('aria-busy'), 'true');
      assert.equal(await row.getByRole('button', { name: 'Remove', exact: true }).isDisabled(), true);
      assert.equal(await row.getByRole('button', { name: 'Increase quantity' }).isDisabled(), true);
      assert.equal(await row.getByRole('button', { name: 'Decrease quantity' }).isDisabled(), true);
      assert.equal(await row.locator('.cart-item-spinner').evaluate((node) => getComputedStyle(node).animationPlayState), 'running');
      const after = await row.boundingBox();
      const overlay = await loading.boundingBox();
      assert.ok(before && after && overlay);
      assert.deepEqual(after, before);
      assert.ok(Math.abs(overlay.width - after.width) < 1 && Math.abs(overlay.height - after.height) <= 1);
      await mkdir('.astro', { recursive: true });
      assert.equal(await row.locator('.cart-item-quantity span').innerText(), previousQuantity);
      await page.screenshot({ path: `.astro/cart-${nextQuantity === 0 ? 'removing' : 'updating'}-${view === cartPage ? 'page' : 'drawer'}-${width}.png` });
      assert.equal(typeof finishUpdate, 'function');
      finishUpdate(fail);
      await loading.waitFor({ state: 'detached' });
      if (fail) {
        await page.locator('#store-status').filter({ hasText: nextQuantity === 0 ? 'Could not remove item' : 'Could not update item' }).waitFor({ state: 'visible' });
        assert.equal(await row.locator('.cart-item-quantity span').innerText(), previousQuantity);
      } else if (nextQuantity === 0) {
        await row.waitFor({ state: 'detached' });
      } else {
        assert.equal(await row.locator('.cart-item-quantity span').innerText(), String(nextQuantity));
      }
      if (fail || nextQuantity > 0) {
        assert.equal(await row.count(), 1);
        assert.equal(await row.getAttribute('aria-busy'), null);
        assert.equal(await row.getByRole('button', { name: 'Remove', exact: true }).isEnabled(), true);
        assert.equal(await row.getByRole('button', { name: 'Increase quantity' }).isEnabled(), true);
        assert.equal(await row.getByRole('button', { name: 'Decrease quantity' }).isEnabled(), true);
      }
    };
    const assertCartBadges = async (count) => {
      const badges = page.locator('[data-cart-count]');
      assert.equal(await badges.count(), 2);
      for (const badge of await badges.all()) {
        const inHeader = await badge.evaluate((node) => !!node.closest('header'));
        assert.equal(await badge.textContent(), String(count));
        assert.equal(await badge.evaluate((node) => node.hidden), count === 0);
        assert.equal(await badge.isVisible(), count > 0 && (inHeader || width < 768));
      }
    };
    await assertCartBadges(1);
    assert.equal(await cartPage.locator('[data-cart-content]').isVisible(), true);
    assert.equal(await page.locator('[data-newsletter-popup]').isVisible(), false);
    if (await cartPage.locator('.cart-item').count() !== 1) {
      await mkdir('.astro', { recursive: true });
      await page.screenshot({ path: `.astro/cart-${width}-failure.png`, fullPage: true });
      throw new Error(`Cart item did not render at ${width}px. ${pageErrors.join('; ')}`);
    }
    assert.equal(await cartPage.locator('[data-cart-terms]').isChecked(), true);
    assert.equal(await cartPage.locator('[data-checkout]').isDisabled(), false);
    if (width < 768) {
      const checkoutAction = cartPage.locator('.cart-checkout-action');
      const checkPosition = async () => {
        const action = await checkoutAction.boundingBox();
        const nav = await page.locator('.mobile-bottom-nav').boundingBox();
        assert.ok(action && nav && Math.abs(action.y + action.height - nav.y) < 1);
        assert.equal(await checkoutAction.evaluate((node) => getComputedStyle(node).position), 'fixed');
      };
      await checkPosition();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await checkPosition();
    } else {
      assert.equal(await cartPage.locator('.cart-checkout-action').evaluate((node) => getComputedStyle(node).position), 'static');
    }
    assert.match(await cartPage.locator('[data-shipping-label]').innerText(), /63\.00.*free shipping/i);
    assert.equal(await cartPage.locator('.cart-shipping-track').getAttribute('aria-valuenow'), '37');
    await cartPage.locator('[data-cart-terms]').uncheck();
    assert.equal(await cartPage.locator('[data-checkout]').isDisabled(), true);
    await cartPage.locator('[data-cart-terms]').check();
    await cartPage.locator('[data-cart-note]').fill('Please leave the package by the side door.');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('cart-order-note')), 'Please leave the package by the side door.');
    await mkdir('.astro', { recursive: true });
    await page.locator('[data-cart-note]').evaluate((note) => note.blur());
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `.astro/cart-${width}.png`, fullPage: true });
    await verifyItemLoading(cartPage, { quantity: 2, fail: true });
    await verifyItemLoading(cartPage, { quantity: 2 });
    await cartPage.getByText(/26\.00.*free shipping/i).waitFor();
    assert.equal(await cartPage.locator('.cart-shipping-track').getAttribute('aria-valuenow'), '74');
    await assertCartBadges(2);
    await verifyItemLoading(cartPage, { quantity: 1, button: 'Decrease quantity', fail: true });
    await verifyItemLoading(cartPage, { quantity: 1, button: 'Decrease quantity' });
    await assertCartBadges(1);
    await verifyItemLoading(cartPage, { quantity: 2 });
    await verifyItemLoading(cartPage, { quantity: 3 });
    await cartPage.getByText("You've unlocked free shipping").waitFor();
    assert.equal(await cartPage.locator('.cart-shipping-track').getAttribute('aria-valuenow'), '100');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await verifyItemLoading(cartPage, { quantity: 0, button: 'Remove', fail: true });
    await verifyItemLoading(cartPage, { quantity: 0, button: 'Remove' });
    await assertCartBadges(0);
    assert.equal(await cartPage.locator('[data-checkout]').isDisabled(), true);
    assert.equal(await cartPage.locator('.cart-checkout-action').isVisible(), false);
    quantity = 1;
    threshold = 50;
    await page.goto('/payment');
    await page.locator('#mini-cart [data-cart-loading]').waitFor({ state: 'hidden' });
    await page.evaluate(() => window.openDrawer('mini-cart'));
    await page.locator('#mini-cart .cart-item').waitFor({ state: 'visible' });
    await assertCartBadges(1);
    assert.equal(await page.locator('#mini-cart .cart-view-drawer').evaluate((view) => getComputedStyle(view).display), 'flex');
    assert.ok(await page.locator('#mini-cart .cart-item-image').evaluate((image) => {
      const { width, height } = image.getBoundingClientRect();
      return width >= 110 && width <= 120 && Math.abs(height / width - 154 / 120) < 0.01;
    }));
    const miniCart = page.locator('#mini-cart');
    assert.equal(await miniCart.locator('.cart-drawer-actions .cart-drawer-summary').count(), 1);
    assert.equal(await miniCart.locator('.cart-drawer-content .cart-drawer-summary').count(), 0);
    const summaryBox = await miniCart.locator('.cart-drawer-summary').boundingBox();
    const buttonBox = await miniCart.locator('.cart-drawer-view-button').boundingBox();
    assert.ok(summaryBox && buttonBox && summaryBox.y + summaryBox.height <= buttonBox.y);
    await page.setViewportSize({ width, height: 500 });
    assert.equal(await miniCart.locator('.cart-drawer-checkout').isVisible(), true);
    assert.ok(await miniCart.locator('.cart-drawer-checkout').evaluate((button) => button.getBoundingClientRect().bottom <= innerHeight));
    await page.setViewportSize({ width, height: 960 });
    assert.match(await miniCart.locator('[data-shipping-label]').innerText(), /13\.00.*free shipping/i);
    assert.equal(await miniCart.locator('[data-shipping-progress] [role="progressbar"]').getAttribute('aria-valuenow'), '74');
    assert.equal(await miniCart.locator('.cart-drawer-checkout').getAttribute('href'), '/checkout?step=delivery');
    assert.equal(await miniCart.getByRole('button', { name: 'Remove', exact: true }).locator('svg').count(), 1);
    await verifyItemLoading(miniCart, { quantity: 2, fail: true });
    await verifyItemLoading(miniCart, { quantity: 2 });
    await miniCart.locator('.cart-item-quantity span').filter({ hasText: /^2$/ }).waitFor();
    assert.equal(await miniCart.locator('[data-shipping-label]').innerText(), "You've unlocked free shipping");
    assert.equal(await miniCart.locator('[data-shipping-progress] [role="progressbar"]').getAttribute('aria-valuenow'), '100');
    threshold = 0;
    await verifyItemLoading(miniCart, { quantity: 0, button: 'Remove', fail: true });
    await verifyItemLoading(miniCart, { quantity: 1, button: 'Decrease quantity', fail: true });
    await verifyItemLoading(miniCart, { quantity: 1, button: 'Decrease quantity' });
    await miniCart.locator('.cart-item-quantity span').filter({ hasText: /^1$/ }).waitFor();
    await verifyItemLoading(miniCart, { quantity: 0, button: 'Decrease quantity' });
    await miniCart.getByText('Your cart is empty.').waitFor();
    await assertCartBadges(0);
    assert.equal(await miniCart.locator('[data-shipping-progress]').isVisible(), false);
    await page.goto('/cart');
    await cartPage.locator('[data-cart-loading]').waitFor({ state: 'hidden' });
    await assertCartBadges(0);
    assert.equal(await cartPage.locator('[data-shipping-progress]').isVisible(), false);
    assert.deepEqual(pageErrors, []);
    await context.close();
  }
  console.log('购物车 UI 在 1440px 和 390px 下通过，覆盖数量增减及删除 loading、失败恢复、减至零删除、条款、免邮进度、备注和溢出检查。');
} finally {
  await browser.close();
}
