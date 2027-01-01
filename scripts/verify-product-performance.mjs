import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const directory = await mkdtemp(join(tmpdir(), 'wokiee-product-performance-'));
const calls = [];
const failures = [];
let mode = 'normal';
let recommendationStock = 'IN_STOCK';
let releaseRecommendations;
const recommendationGate = new Promise((resolve) => { releaseRecommendations = resolve; });
const simple = (id) => ({
  __typename: 'SimpleProduct', databaseId: id, slug: `product-${id}`, name: `Product ${id}`,
  description: '<p>Product description</p>', price: '25', regularPrice: '25',
  image: { sourceUrl: 'https://store.local/wp-content/uploads/test.jpg' },
  galleryImages: { nodes: [] }, attributes: { nodes: [] },
});
const variable = {
  ...simple(20), __typename: 'VariableProduct',
  attributes: { nodes: [{ name: 'Size', options: ['S', 'M', 'L'], variation: true }] },
  variations: {
    nodes: ['S', 'M', 'L'].map((value, index) => ({
      databaseId: 21 + index, price: String(25 + index), attributes: { nodes: [{ name: 'Size', value }] },
    })),
    pageInfo: { hasNextPage: false, endCursor: '' },
  },
};
const backend = createServer(async (request, response) => {
  try {
    let body = '';
    for await (const chunk of request) body += chunk;
    const { query, variables = {} } = JSON.parse(body);
    const operation = query.match(/query\s+(\w+)/)?.[1];
    const call = { operation, variables, start: performance.now() };
    calls.push(call);
    assert.equal(request.headers['x-wokiee-public-cache'], '1');
    let data;
    if (operation === 'Product') {
      await new Promise((resolve) => setTimeout(resolve, 200));
      data = { products: { nodes: [simple(10)] }, storefrontCurrency: 'USD' };
    } else if (operation === 'CategoryInfo') {
      await new Promise((resolve) => setTimeout(resolve, 300));
      data = { productCategories: { nodes: [{ slug: 'shoes', name: 'Shoes' }] } };
    } else if (operation === 'Recommendations') {
      assert.match(query, /products\(first: 4,/);
      assert.doesNotMatch(query, /description|productCategories/);
      assert.match(query, /stockStatus/);
      assert.deepEqual(variables.exclude, [10]);
      await recommendationGate;
      if (mode === 'failure') {
        response.end(JSON.stringify({ errors: [{ message: '模拟推荐故障' }] }));
        return;
      }
      const recommendations = structuredClone([variable, simple(30), simple(40), simple(50)]);
      for (const product of recommendations) {
        product.stockStatus = product.databaseId === 50 ? 'OUT_OF_STOCK' : recommendationStock;
        for (const variation of product.variations?.nodes || []) {
          variation.stockStatus = variation.databaseId === 23 ? 'OUT_OF_STOCK' : recommendationStock;
        }
      }
      data = {
        products: { nodes: mode === 'empty' ? [] : recommendations },
        storefrontCurrency: request.headers.cookie?.includes('wcml_client_currency=EUR') ? 'EUR' : 'USD',
      };
    } else if (operation === 'ProductStock') {
      const ids = Object.values(variables).map((id) => Number(Buffer.from(id, 'base64').toString().split(':')[1]));
      assert.deepEqual(ids, [10]);
      data = Object.fromEntries(ids.map((id, index) => [`stock${index}`, {
        __typename: id === 20 ? 'VariableProduct' : id > 20 && id < 24 ? 'ProductVariation' : 'SimpleProduct',
        databaseId: id, stockStatus: [23, 50].includes(id) ? 'OUT_OF_STOCK' : 'IN_STOCK',
        stockQuantity: 10, manageStock: 'TRUE',
      }]));
    } else throw new Error(`出现多余查询 ${operation}`);
    response.setHeader('Content-Type', 'application/json');
    call.end = performance.now();
    response.end(JSON.stringify({ data }));
  } catch (error) {
    failures.push(error.message);
    response.statusCode = 500;
    response.end(JSON.stringify({ errors: [{ message: error.message }] }));
  }
});
let server;
let browser;
let output = '';
async function start() {
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  server = spawn(process.execPath, ['dist/server/entry.mjs'], {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(port),
      WORDPRESS_GRAPHQL_URL: `http://127.0.0.1:${backend.address().port}/graphql`,
      CONTENT_CACHE_DIR: directory, CONTENT_CACHE_TTL_SECONDS: '86400',
      CATEGORY_CACHE_TTL_SECONDS: '86400', CATALOG_CACHE_TTL_SECONDS: '86400',
      PRODUCT_RECOMMENDATIONS_CACHE_TTL_SECONDS: '86400',
      PRODUCT_CACHE_TTL_SECONDS: '86400', PRODUCT_STOCK_CACHE_TTL_SECONDS: '300',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await fetch(`${base}/api/product-recommendations?exclude=0`)).status === 400) return base;
    } catch {}
    if (server.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`服务启动失败 ${output}`);
}

async function expire(kind = 'all') {
  for (const name of await readdir(directory)) {
    if (!name.endsWith('.json')) continue;
    const path = join(directory, name);
    const entry = JSON.parse(await readFile(path, 'utf8'));
    const isStock = Object.hasOwn(entry.data, 'stock0');
    const isRecommendation = entry.data.products?.nodes[0]?.databaseId === 20;
    if (kind === 'all' || (kind === 'stock' && isStock) || (kind === 'recommendations' && isRecommendation)) {
      await writeFile(path, JSON.stringify({ ...entry, expiresAt: 0 }));
    }
  }
}

try {
  const base = await start();
  const htmlResponse = await fetch(`${base}/product/product-10`);
  assert.equal(htmlResponse.status, 200, output);
  const html = await htmlResponse.text();
  assert.match(html, /Product 10/);
  assert.match(html, /application\/ld\+json/);
  assert.doesNotMatch(html, /data-catalog-card=/);
  assert.deepEqual(calls.map((call) => call.operation).sort(), ['CategoryInfo', 'Product', 'ProductStock']);
  assert.ok(calls.find((call) => call.operation === 'CategoryInfo').start < calls.find((call) => call.operation === 'Product').end);
  console.log('PASS 主商品和 JSON-LD 服务端输出，页脚与商品并行，首屏没有目录及推荐回源');

  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  let cartPayload;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/_image?**', (route) => route.fulfill({
    contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZ8AAAAASUVORK5CYII=', 'base64'),
  }));
  await page.route('**/api/account/session', (route) => route.fulfill({ json: { loggedIn: false, customer: null } }));
  await page.route('**/api/reviews?**', (route) => route.fulfill({ json: { reviews: [], total: 0, pages: 0 } }));
  await page.route('**/api/cart', (route) => {
    if (route.request().method() === 'POST') cartPayload = route.request().postDataJSON();
    return route.fulfill({ json: { cart: {
      total: '$0.00', subtotal: '$0.00', discountTotal: '$0.00', shippingTotal: '$0.00', appliedCoupons: [],
      contents: { itemCount: 0, nodes: [] },
    }, shippingProgress: null } });
  });
  await page.goto(`${base}/product/product-10`, { waitUntil: 'domcontentloaded' });
  await page.locator('#product-form button[type="submit"]').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-recommendations-grid]')?.getAttribute('aria-busy') === 'true');
  await page.waitForFunction(() => document.querySelector('#product-form button[type="submit"]')?.getAttribute('aria-busy') === 'false');
  assert.equal(await page.locator('#product-form button[type="submit"]').isEnabled(), true);
  assert.equal(await page.locator('[data-catalog-card]').count(), 0);
  releaseRecommendations();
  await page.locator('[data-catalog-card]').first().waitFor();
  const cards = page.locator('[data-recommendations-grid] [data-catalog-card]');
  assert.equal(await cards.count(), 4);
  const card = cards.first();
  await card.hover();
  await card.getByRole('button', { name: 'M', exact: true }).click();
  assert.equal(await card.locator('[data-card-add]').getAttribute('data-card-variation-id'), '22');
  assert.equal(await card.getByRole('button', { name: 'L', exact: true }).isDisabled(), true);
  assert.equal(await cards.last().locator('[data-card-add]').isDisabled(), true);
  const recommendationEntries = [];
  for (const name of await readdir(directory)) {
    if (!name.endsWith('.json')) continue;
    const entry = JSON.parse(await readFile(join(directory, name), 'utf8'));
    if (entry.data.products?.nodes[0]?.databaseId === 20) recommendationEntries.push(entry);
  }
  assert.equal(recommendationEntries.length, 1);
  assert.equal(recommendationEntries[0].expiresAt - recommendationEntries[0].savedAt, 86400000);
  assert.equal(recommendationEntries[0].data.products.nodes[0].variations.nodes[2].stockStatus, 'OUT_OF_STOCK');
  await card.locator('[data-card-save]').click();
  assert.equal(await card.locator('[data-card-save]').getAttribute('aria-pressed'), 'true');
  await card.locator('[data-card-compare]').click();
  const dialog = page.locator('[data-catalog-dialog]');
  await dialog.waitFor();
  assert.equal(await dialog.locator('.catalog-saved-item').count(), 1);
  await page.keyboard.press('Escape');
  await card.hover();
  await card.locator('[data-card-preview]').click();
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'M', exact: true }).click();
  await dialog.locator('[data-card-add]').click();
  await page.waitForFunction(() => !document.querySelector('[data-catalog-dialog]')?.open);
  assert.equal(cartPayload.variationId, 22);
  assert.deepEqual(cartPayload.variation, [{ attributeName: 'size', attributeValue: 'M' }]);
  await page.evaluate(() => window.closeDrawer('mini-cart'));
  console.log('PASS 推荐等待期间主商品可购买，四件动态卡片的规格、缺货、收藏、对比、快速查看及加购');

  await context.addCookies([{ name: 'wcml_client_currency', value: 'EUR', url: base }]);
  await page.goto(`${base}/fr/product/product-10`, { waitUntil: 'domcontentloaded' });
  await cards.first().waitFor();
  assert.equal(await cards.first().locator('.catalog-card-name').getAttribute('href'), '/fr/product/product-20');
  assert.match(await cards.first().locator('[data-card-price]').innerText(), /€/);
  await cards.first().hover();
  await cards.first().locator('[data-card-preview]').click();
  assert.equal(await dialog.locator('.catalog-preview-link').getAttribute('href'), '/fr/product/product-20');
  await page.keyboard.press('Escape');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  console.log('PASS 法语推荐与快速查看链接、EUR、桌面和手机无横向溢出');

  await expire();
  mode = 'failure';
  await page.goto(`${base}/product/product-10`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-recommendations-retry]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#product-form button[type="submit"]').isEnabled(), true);
  mode = 'normal';
  await page.locator('[data-recommendations-retry]').click();
  await cards.first().waitFor();
  assert.equal(await cards.count(), 4);
  await expire();
  mode = 'empty';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-product-recommendations]').waitFor({ state: 'hidden' });
  console.log('PASS 推荐失败保留主商品购买、点击重试恢复、空结果隐藏');

  mode = 'normal';
  await expire();
  const warmer = spawn(process.execPath, ['scripts/warm-product-cache.mjs', '--url', base, '--slug', 'product-10'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let warmOutput = '';
  warmer.stdout.on('data', (chunk) => { warmOutput += chunk; });
  warmer.stderr.on('data', (chunk) => { warmOutput += chunk; });
  assert.equal((await once(warmer, 'exit'))[0], 0, warmOutput);
  const before = calls.length;
  await fetch(`${base}/product/product-10`);
  await fetch(`${base}/api/product-recommendations?exclude=10&lang=en`);
  assert.equal(calls.length, before);
  const cachedRecommendations = await (await fetch(`${base}/api/product-recommendations?exclude=10&lang=en`)).text();
  recommendationStock = 'OUT_OF_STOCK';
  await expire('stock');
  await fetch(`${base}/product/product-10`);
  const stockExpiredRecommendations = await (await fetch(`${base}/api/product-recommendations?exclude=10&lang=en`)).text();
  assert.equal(stockExpiredRecommendations, cachedRecommendations);
  assert.deepEqual(calls.slice(before).map((call) => call.operation), ['ProductStock']);
  await expire('recommendations');
  const refreshedRecommendations = await (await fetch(`${base}/api/product-recommendations?exclude=10&lang=en`)).text();
  assert.match(cachedRecommendations, /data-card-variation-id="21"/);
  assert.doesNotMatch(refreshedRecommendations, /data-card-variation-id="21"/);
  assert.deepEqual(calls.slice(before).map((call) => call.operation), ['ProductStock', 'Recommendations']);
  recommendationStock = 'IN_STOCK';
  console.log('PASS 推荐商品及变体库存整份缓存 86400 秒、库存短缓存过期仍命中、推荐到期整份刷新');
  await expire();
  mode = 'failure';
  const watcher = spawn(process.execPath, [
    'scripts/warm-product-cache.mjs', '--url', base, '--slug', 'product-10', '--watch', '--interval', '1',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let watchOutput = '';
  watcher.stdout.on('data', (chunk) => { watchOutput += chunk; });
  watcher.stderr.on('data', (chunk) => { watchOutput += chunk; });
  async function waitForWarmOutput(message) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (watchOutput.includes(message)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`等待预热结果超时 ${watchOutput}`);
  }
  try {
    await waitForWarmOutput('预热失败');
    mode = 'normal';
    await waitForWarmOutput('预热成功');
  } finally {
    if (watcher.exitCode === null) {
      const stopped = once(watcher, 'exit');
      watcher.kill();
      await stopped;
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  const noJs = await browser.newContext({ javaScriptEnabled: false });
  const noJsPage = await noJs.newPage();
  await noJsPage.goto(`${base}/product/product-10`, { waitUntil: 'domcontentloaded' });
  assert.equal(await noJsPage.locator('[data-recommendations-grid]').isVisible(), false);
  assert.equal(await noJsPage.locator('noscript a[href="/shop"]').isVisible(), true);
  console.log('PASS 预热命中、库存独立刷新、常驻预热故障恢复、无 JavaScript 目录入口、无客户端错误');
} finally {
  releaseRecommendations();
  await browser?.close();
  if (server && server.exitCode === null) {
    const stopped = once(server, 'exit');
    server.kill();
    await stopped;
  }
  backend.closeAllConnections();
  await new Promise((resolve) => backend.close(resolve));
  assert.ok(directory.startsWith(join(tmpdir(), 'wokiee-product-performance-')));
  await rm(directory, { recursive: true, force: true });
}
