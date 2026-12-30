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
    await cartPage.locator('.cart-item-quantity button[aria-label="Increase quantity"]').click();
    await cartPage.getByText(/26\.00.*free shipping/i).waitFor();
    assert.equal(await cartPage.locator('.cart-shipping-track').getAttribute('aria-valuenow'), '74');
    await cartPage.locator('.cart-item-quantity button[aria-label="Increase quantity"]').click();
    await cartPage.getByText("You've unlocked free shipping").waitFor();
    assert.equal(await cartPage.locator('.cart-shipping-track').getAttribute('aria-valuenow'), '100');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await cartPage.getByRole('button', { name: 'Remove', exact: true }).click();
    await cartPage.locator('.cart-item').waitFor({ state: 'detached' });
    assert.equal(await cartPage.locator('[data-checkout]').isDisabled(), true);
    assert.equal(await cartPage.locator('.cart-checkout-action').isVisible(), false);
    quantity = 1;
    threshold = 50;
    await page.goto('/payment');
    await page.locator('#mini-cart [data-cart-loading]').waitFor({ state: 'hidden' });
    await page.evaluate(() => window.openDrawer('mini-cart'));
    await page.locator('#mini-cart .cart-item').waitFor({ state: 'visible' });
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
    await miniCart.getByRole('button', { name: 'Increase quantity' }).click();
    await miniCart.locator('.cart-item-quantity span').filter({ hasText: /^2$/ }).waitFor();
    assert.equal(await miniCart.locator('[data-shipping-label]').innerText(), "You've unlocked free shipping");
    assert.equal(await miniCart.locator('[data-shipping-progress] [role="progressbar"]').getAttribute('aria-valuenow'), '100');
    threshold = 0;
    await miniCart.getByRole('button', { name: 'Remove', exact: true }).click();
    await miniCart.getByText('Your cart is empty.').waitFor();
    assert.equal(await miniCart.locator('[data-shipping-progress]').isVisible(), false);
    await page.goto('/cart');
    await cartPage.locator('[data-cart-loading]').waitFor({ state: 'hidden' });
    assert.equal(await cartPage.locator('[data-shipping-progress]').isVisible(), false);
    assert.deepEqual(pageErrors, []);
    await context.close();
  }
  console.log('Cart UI passed at 1440px and 390px. Terms consent, shipping progress, notes, quantity updates, and overflow checks passed.');
} finally {
  await browser.close();
}
