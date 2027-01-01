import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const cacheDirectory = await mkdtemp(join(tmpdir(), 'wokiee-pagination-cache-'));
const category = {
  databaseId: 1, slug: 'pagination-test', name: 'Pagination test', count: 240,
  categoryFaq: { items: [
    { question: 'How do I choose a size?', answer: 'Check the size guide.\nMeasure before ordering.' },
    { question: 'Can I return an item?', answer: '<script>unsafe</script> Please contact support.' },
    { question: '', answer: 'Incomplete row' },
  ] },
};
const products = Array.from({ length: 240 }, (_, index) => ({
  databaseId: index + 1, slug: `pagination-${index + 1}`, name: `Test product ${String(index + 1).padStart(3, '0')}`,
  __typename: 'SimpleProduct', price: '20', regularPrice: '20', stockStatus: index === 239 ? 'OUT_OF_STOCK' : 'IN_STOCK',
  description: '', galleryImages: { nodes: [] }, attributes: { nodes: [{ name: 'Color', options: ['Black'], variation: false }] },
}));
const backend = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { query, variables = {} } = JSON.parse(body);
  response.setHeader('Content-Type', 'application/json');
  if (query.includes('query ProductStock')) {
    const data = Object.fromEntries(Object.entries(variables).map(([key, value]) => {
      const id = Number(Buffer.from(value, 'base64').toString().split(':')[1]);
      const product = products.find((item) => item.databaseId === id);
      return [`stock${key.slice(2)}`, product && {
        __typename: 'SimpleProduct', databaseId: id, stockStatus: product.stockStatus,
      }];
    }));
    response.end(JSON.stringify({ data }));
    return;
  }
  response.end(JSON.stringify({ data: query.includes('CategoryInfo')
    ? { productCategory: category, productCategories: { nodes: [category] } }
    : { products: { nodes: products.map(({ stockStatus, ...product }) => product), pageInfo: { hasNextPage: false } }, productCategories: { nodes: [category] }, storefrontCurrency: 'USD' } }));
});
backend.listen(0, '127.0.0.1');
await once(backend, 'listening');
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = spawn(process.execPath, ['dist/server/entry.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), CONTENT_CACHE_DIR: cacheDirectory, WORDPRESS_GRAPHQL_URL: `http://127.0.0.1:${backend.address().port}/graphql` },
  stdio: 'ignore',
});
let browser;
try {
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(`${base}/payment`)).ok) break; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  await page.addInitScript(() => localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now())));
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  const path = '/product-category/pagination-test';
  await page.goto(`${base}/shop?attr:color=Black&stock=IN_STOCK`);
  const shopNav = page.getByRole('navigation', { name: 'Product pages' });
  assert.equal(await page.locator('.collection-products article').count(), 24);
  assert.equal(await page.locator('.collection-faq').count(), 0);
  assert.equal(await page.locator('.collection-category-choice[aria-current="page"]').textContent().then((text) => text.trim()), 'All categories');
  await shopNav.getByLabel('Page 2', { exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.get('attr:color'), 'Black');
  assert.equal(new URL(page.url()).searchParams.get('stock'), 'IN_STOCK');
  assert.equal(new URL(page.url()).searchParams.get('page'), '2');
  assert.equal(await page.locator('.collection-products article').count(), 24);
  console.log('PASS Shop 数字分页及筛选保持');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${base}${path}?attr:color=Black&attr:color=White&stock=IN_STOCK&min=10&max=30&sort=name`);
    const faq = page.locator('.collection-faq');
    assert.equal(await faq.locator('details').count(), 2);
    assert.equal(await faq.evaluate((el) => el.previousElementSibling?.getAttribute('aria-label')), 'Product pages');
    let questionPayload;
    let questionFailure = true;
    await page.route('**/api/questions', async (route) => {
      questionPayload = route.request().postDataJSON();
      await new Promise((resolve) => setTimeout(resolve, 250));
      await route.fulfill({
        status: questionFailure ? 502 : 201,
        json: questionFailure ? { error: 'Please try again.' } : { success: true },
      });
    });
    const questionTrigger = faq.locator('[data-question-open]');
    await questionTrigger.click();
    const dialog = page.locator('#product-question');
    assert.equal(await dialog.isVisible(), true);
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Category visitor');
    await dialog.getByRole('textbox', { name: 'Email', exact: true }).fill('visitor@example.com');
    await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Question about this category');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await dialog.locator('.question-submit-skeleton:not([hidden])').waitFor();
    await dialog.getByText('Please try again.', { exact: true }).waitFor();
    assert.equal(await dialog.getByRole('textbox', { name: 'Name', exact: true }).inputValue(), 'Category visitor');
    questionFailure = false;
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await dialog.getByText('Thank you! Your question has been sent.', { exact: true }).waitFor();
    assert.equal(questionPayload.categoryId, category.databaseId);
    assert.equal(questionPayload.productId, undefined);
    await dialog.screenshot({ path: `.astro/category-question-${width}.png` });
    await page.keyboard.press('Escape');
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await questionTrigger.evaluate((el) => document.activeElement === el), true);
    await page.unroute('**/api/questions');
    await faq.locator('summary').first().focus();
    await page.keyboard.press('Enter');
    assert.equal(await faq.locator('details').first().getAttribute('open'), '');
    assert.equal(await faq.locator('details > p').first().innerText(), 'Check the size guide.\nMeasure before ordering.');
    await faq.screenshot({ path: `.astro/category-faq-${width}.png` });
    await faq.locator('summary').first().click();
    assert.equal(await faq.locator('details').first().getAttribute('open'), null);
    assert.equal(await faq.locator('script').count(), 0);
    assert.ok((await faq.locator('details > p').nth(1).textContent()).includes('<script>unsafe</script>'));
    const nav = page.getByRole('navigation', { name: 'Product pages' });
    assert.equal(await nav.locator('[aria-current="page"]').textContent(), '1');
    assert.equal(await nav.getByLabel('Previous page').count(), 0);
    assert.equal(await page.locator('.collection-products article').count(), 24);
    await nav.getByLabel('Page 5', { exact: true }).click();
    await page.waitForURL('**page=5');
    assert.equal(await nav.locator('[aria-current="page"]').textContent(), '5');
    assert.deepEqual(new URL(page.url()).searchParams.getAll('attr:color'), ['Black', 'White']);
    assert.equal(new URL(page.url()).searchParams.get('min'), '10');
    assert.equal(new URL(page.url()).searchParams.get('sort'), 'name');
    await nav.getByLabel('Next page').click();
    await page.waitForURL('**page=6');
    await nav.getByLabel('Previous page').click();
    await page.waitForURL('**page=5');
    await nav.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `.astro/pagination-${width}.png` });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await nav.getByLabel('Page 10', { exact: true }).click();
    await page.waitForURL('**page=10');
    assert.equal(await nav.getByLabel('Next page').count(), 0);
    console.log(`PASS ${width}px 页码、箭头、筛选保持及布局`);
  }
  for (const query of ['?search=Test%20product%20001', '?min=999']) {
    await page.goto(`${base}${path}${query}`);
    assert.equal(await page.locator('.product-pagination').count(), 0);
    assert.equal(await page.locator('.collection-faq details').count(), 2);
  }
  await page.goto(`${base}${path}?page=999`);
  assert.equal(new URL(page.url()).searchParams.get('page'), '10');
  assert.equal(await page.locator('[aria-current="page"].product-pagination-current').textContent(), '10');
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), `${base}${path}?page=10`);
  for (const query of ['?page=1', '?page=-1', '?page=no', '?page=0', '?page=2&page=3']) {
    const response = await fetch(`${base}${path}${query}`, { redirect: 'manual' });
    assert.equal(response.status, 301, query);
    assert.equal(response.headers.get('location'), query.includes('page=2') ? `${path}?page=2` : path);
    await response.text();
  }
  console.log('PASS 单页、空结果隐藏和越界页码处理');
  for (const width of [1440, 1044, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${base}${path}`);
    if (width < 768) await page.locator('[data-open-filters]').click();
    const categories = page.getByRole('navigation', { name: 'Product categories' });
    assert.equal(await categories.locator('[aria-current="page"]').textContent().then((text) => text.replace(/\s+/g, ' ').trim()), 'Pagination test 240');
    assert.equal(await categories.getByRole('link', { name: 'All categories' }).getAttribute('href'), '/shop');
    const availability = page.getByRole('group', { name: 'Availability', exact: true });
    await availability.locator('label').filter({ hasText: 'Out of stock' }).click();
    await page.waitForURL((url) => url.searchParams.get('stock') === 'OUT_OF_STOCK');
    assert.equal(await page.locator('.collection-products article').count(), 1);
    if (width < 768) await page.locator('[data-open-filters]').click();
    assert.equal(await availability.getByRole('checkbox', { name: 'Out of stock' }).isChecked(), true);
    assert.equal(await availability.locator('input:checked + .collection-choice-circle').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(8, 8, 8)');
    await page.locator('.collection-mobile-filters').screenshot({ path: `.astro/category-choices-${width}.png` });
    const section = page.locator('.collection-choice-section').filter({ has: page.locator('nav[aria-label="Product categories"]') });
    await section.locator('summary').click();
    assert.equal(await categories.isVisible(), false);
    await section.locator('summary').click();
    assert.equal(await categories.isVisible(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log(`PASS ${width}px 类目列表、库存圆形选择及折叠`);
  }
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  backend.closeAllConnections();
  await new Promise((resolve) => backend.close(resolve));
  assert.ok(cacheDirectory.startsWith(join(tmpdir(), 'wokiee-pagination-cache-')));
  await rm(cacheDirectory, { recursive: true, force: true });
}
