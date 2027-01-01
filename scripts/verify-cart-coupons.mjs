import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

let quantity = 1;
let coupons = ['cart-test', 'second-test'];
let failCleanup = false;
let cleanupCalls = 0;
let graphqlCalls = 0;
const cart = () => ({
  total: `$${(37 * quantity).toFixed(2)}`,
  subtotal: `$${(37 * quantity).toFixed(2)}`,
  discountTotal: '$0.00',
  shippingTotal: '$0.00',
  appliedCoupons: coupons.map((code) => ({ code })),
  contents: {
    itemCount: quantity,
    nodes: quantity ? [{
      key: 'coupon-test-item', quantity, total: `$${(37 * quantity).toFixed(2)}`,
      product: { node: { name: 'Coupon test product', slug: 'coupon-test-product' } },
    }] : [],
  },
});
const backend = createServer(async (request, response) => {
  graphqlCalls++;
  let body = '';
  for await (const chunk of request) body += chunk;
  const { query, variables } = JSON.parse(body);
  response.setHeader('Content-Type', 'application/json');
  let data = {};
  if (query.includes('query Cart ')) {
    data = { cart: cart(), storefrontShippingProgress: null };
  } else if (query.includes('mutation Update')) {
    quantity = variables.input.items[0].quantity;
    data = { updateItemQuantities: { cart: cart() }, storefrontShippingProgress: null };
  } else if (query.includes('mutation RemoveCoupon')) {
    cleanupCalls++;
    assert.deepEqual(variables.input.codes, coupons);
    if (failCleanup) {
      response.end(JSON.stringify({ errors: [{ message: '测试优惠码清理失败' }] }));
      return;
    }
    coupons = [];
    data = { removeCoupons: { cart: { total: cart().total } } };
  } else if (query.includes('mutation Add')) {
    quantity += variables.input.quantity;
    data = { addToCart: { cart: cart() }, storefrontShippingProgress: null };
  } else if (query.includes('query CategoryInfo')) {
    data = { productCategories: { nodes: [] } };
  }
  response.end(JSON.stringify({ data }));
});
backend.listen(0, '127.0.0.1');
await once(backend, 'listening');
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = spawn(process.execPath, ['dist/server/entry.mjs'], {
  env: {
    ...process.env, HOST: '127.0.0.1', PORT: String(port),
    WORDPRESS_GRAPHQL_URL: `http://127.0.0.1:${backend.address().port}/graphql`,
    CONTENT_CACHE_TTL_SECONDS: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
server.stdout.on('data', (chunk) => { output += chunk; });
server.stderr.on('data', (chunk) => { output += chunk; });
let browser;
try {
  const baseURL = `http://127.0.0.1:${port}`;
  const api = async (input, status = 200) => {
    const response = await fetch(`${baseURL}/api/cart`, input ? {
      method: 'POST',
      headers: { Origin: baseURL, 'Content-Type': 'application/json', Cookie: 'wokiee_session=coupon-test' },
      body: JSON.stringify(input),
    } : { headers: { Cookie: 'wokiee_session=coupon-test' } });
    assert.equal(response.status, status);
    return response.json();
  };
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(`${baseURL}/api/cart`)).ok) break; } catch {}
    if (attempt === 100 || server.exitCode !== null) throw new Error(`启动失败\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal((await api()).cart.appliedCoupons.length, 2);
  assert.equal(cleanupCalls, 0);
  let before = graphqlCalls;
  await api({ action: 'update', key: 'coupon-test-item', quantity: 2 });
  assert.equal(graphqlCalls - before, 1);
  assert.equal(coupons.length, 2);
  assert.equal(cleanupCalls, 0);
  const empty = await api({ action: 'update', key: 'coupon-test-item', quantity: 0 });
  assert.equal(empty.cart.contents.itemCount, 0);
  assert.deepEqual(empty.cart.appliedCoupons, []);
  assert.equal(cleanupCalls, 1);
  await api();
  assert.equal(cleanupCalls, 1);
  before = graphqlCalls;
  const added = await api({ action: 'add', productId: 1, quantity: 1 });
  assert.equal(graphqlCalls - before, 1);
  assert.equal(added.cart.contents.itemCount, 1);
  assert.deepEqual(added.cart.appliedCoupons, []);
  quantity = 0;
  coupons = ['legacy-test'];
  assert.deepEqual((await api()).cart.appliedCoupons, []);
  assert.deepEqual(coupons, []);
  quantity = 1;
  coupons = ['retry-test'];
  failCleanup = true;
  await api({ action: 'update', key: 'coupon-test-item', quantity: 0 }, 400);
  assert.equal(quantity, 0);
  assert.deepEqual(coupons, ['retry-test']);
  failCleanup = false;
  assert.deepEqual((await api()).cart.appliedCoupons, []);
  console.log('通过服务端验证，覆盖多优惠码清理、有商品时保留、刷新清理、失败恢复和重新加购。');

  browser = await chromium.launch({ channel: 'msedge', headless: true });
  for (const width of [1440, 390]) {
    for (const drawer of [false, true]) {
      quantity = 1;
      coupons = ['browser-test'];
      const context = await browser.newContext({ baseURL, viewport: { width, height: 960 } });
      await context.addCookies([{ name: 'wokiee_session', value: 'coupon-test', url: baseURL }]);
      await context.addInitScript(() => {
        localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now()));
      });
      await context.route('**/api/account/**', (route) => route.fulfill({ json: { user: null } }));
      const page = await context.newPage();
      await page.goto('/cart');
      await page.locator('main [data-cart-loading]').waitFor({ state: 'hidden' });
      const view = page.locator(drawer ? '#mini-cart' : 'main');
      if (drawer) await page.evaluate(() => window.openDrawer('mini-cart'));
      await view.getByRole('button', { name: 'Remove coupon browser-test', exact: true }).waitFor();
      await view.getByRole('button', {
        name: drawer ? 'Decrease quantity' : 'Remove', exact: true,
      }).click();
      await view.getByText('Your cart is empty.').waitFor();
      assert.deepEqual(coupons, []);
      assert.equal(await page.locator('[data-cart-coupons] button').count(), 0);
      await page.reload();
      await page.locator('main [data-cart-loading]').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('[data-cart-coupons] button').count(), 0);
      await context.close();
    }
  }
  console.log('通过 1440px 和 390px 浏览器验证，覆盖 Cart 删除、Mini Cart 数量减至零、同步清除和刷新保持。');
} finally {
  await browser?.close();
  server.kill();
  if (server.exitCode === null) await once(server, 'exit');
  backend.closeAllConnections();
  await new Promise((resolve) => backend.close(resolve));
}
