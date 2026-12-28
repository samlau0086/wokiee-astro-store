import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
let checks = 0;

async function checkCollection(slug, query, count) {
  const response = await page.goto(`/product-category/${slug}${query}`);
  assert.equal(response.status(), 200, `${slug}${query} 状态码`);
  assert.equal(await page.locator('.collection-products article').count(), count, `${slug}${query} 商品数量`);
  checks++;
  console.log(`通过 ${slug}${query}，${count} 件商品`);
}

try {
  await page.goto('/shop');
  await Promise.all([
    page.waitForURL('**/product-category/sample-tops'),
    page.getByRole('combobox', { name: 'Product category' }).selectOption('/product-category/sample-tops'),
  ]);
  assert.equal(await page.locator('.collection-products article').count(), 2);
  assert.deepEqual(await page.locator('.collection-attribute input[name="attr:size"]').evaluateAll((inputs) => inputs.map((input) => input.value)), ['S', 'M', 'L']);
  checks++;

  await Promise.all([
    page.waitForURL((url) => url.searchParams.get('attr:size') === 'L'),
    page.locator('.collection-attribute').filter({ hasText: 'L (1)' }).click(),
  ]);
  assert.equal(await page.locator('.collection-products article').count(), 1);
  await page.reload();
  assert.equal(await page.locator('input[name="attr:size"][value="L"]').isChecked(), true);
  await page.getByRole('link', { name: 'Clear all', exact: true }).click();
  assert.equal(await page.locator('.collection-products article').count(), 2);
  checks++;

  await checkCollection('sample-tops', '?min=200', 1);
  await checkCollection('sample-tops', '?min=130&max=138', 0);
  await checkCollection('sample-tops', '?attr:size=S&attr:size=L', 1);
  await checkCollection('sample-tops', '?search=jacket', 1);
  await checkCollection('sample-bottoms', '', 1);
  await checkCollection('sample-bottoms', '?attr:size=32&stock=IN_STOCK', 0);
  await checkCollection('sample-bottoms', '?attr:size=32&stock=OUT_OF_STOCK', 1);
  await checkCollection('sample-bottoms', '?attr:size=30&min=280', 0);
  await checkCollection('sample-shoes', '', 3);
  await checkCollection('sample-accessories', '', 3);
  await checkCollection('sample-accessories', '?stock=IN_STOCK', 2);
  await checkCollection('sample-accessories', '?stock=OUT_OF_STOCK', 1);
  await checkCollection('sample-accessories', '?stock=IN_STOCK&max=500', 1);
  await checkCollection('sample-tops', '?attr:color=White&attr:material=Cotton&attr:size=L', 1);
  await checkCollection('sample-tops', '?attr:color=Black&attr:size=L', 0);
  await checkCollection('sample-tops', '?attr:style=Casual', 2);
  await checkCollection('sample-bottoms', '?attr:material=Cotton&attr:size=32&stock=IN_STOCK', 0);
  await checkCollection('sample-shoes', '?attr:material=Rubber', 3);
  await checkCollection('sample-shoes', '?attr:color=Red', 2);
  await checkCollection('sample-accessories', '?attr:color=Black', 2);
  await checkCollection('sample-accessories', '?attr:color=Black&stock=IN_STOCK', 1);
  await checkCollection('sample-accessories', '?attr:style=Minimal', 2);
  await checkCollection('sample-accessories', '?attr:movement=Quartz', 1);
  await checkCollection('sample-accessories', '?attr:product-type=Watch', 1);
  await checkCollection('sample-accessories', '?attr:color=Black&attr:color=Silver', 3);

  await checkCollection('sample-tops', '?sort=price-desc', 2);
  assert.match(await page.locator('.collection-products article').first().innerText(), /Jacket/);
  await Promise.all([
    page.waitForURL((url) => url.searchParams.get('sort') === 'price-asc'),
    page.getByRole('combobox', { name: 'Sort products' }).selectOption('price-asc'),
  ]);
  assert.match(await page.locator('.collection-products article').first().innerText(), /T-Shirt/);
  checks++;

  const categoryResponse = await context.request.post('https://store.local/graphql', {
    data: { query: '{ productCategory(id: "sample-tops", idType: SLUG) { databaseId } }' },
  });
  const category = (await categoryResponse.json()).data.productCategory;
  await page.goto(`/shop?category=${category.databaseId}&search=shirt`);
  assert.equal(new URL(page.url()).pathname, '/product-category/sample-tops');
  assert.equal(new URL(page.url()).searchParams.get('search'), 'shirt');
  checks++;

  const missing = await page.goto('/product-category/collection-does-not-exist');
  assert.equal(missing.status(), 404);
  assert.match(await page.locator('main').innerText(), /Page not found|Collection not found/);
  checks++;

  await page.goto('/');
  assert.ok(await page.locator('a[href="/product-category/sample-tops"]').count());
  checks++;

  for (const width of [1440, 1044, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await checkCollection('sample-tops', '', 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px 横向溢出`);
    assert.equal(await page.locator('.collection-mobile-filters').getAttribute('open') !== null, width >= 768);
    if (width < 768) {
      await page.locator('.collection-mobile-filters > summary').click();
      assert.equal(await page.getByRole('combobox', { name: 'Product category' }).isVisible(), true);
      await page.locator('.collection-mobile-filters > summary').click();
    }
    await page.locator('.collection-products img').evaluateAll((images) => Promise.all(images.map((image) => image.decode())));
    assert.equal(await page.locator('.collection-products img').evaluateAll((images) => images.every((image) => image.naturalWidth > 0)), true);
    await page.screenshot({ path: `.astro/category-${width}.png`, fullPage: true });
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/product-category/sample-tops');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((element) => !element.textContent.trim()));
  const addButton = page.getByRole('button', { name: 'Add to cart', exact: true });
  await addButton.waitFor({ state: 'visible' });
  await addButton.click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-count]')].some((element) => element.textContent === '1'));
  checks++;
  assert.deepEqual(errors, [], '浏览器脚本错误');
  console.log(`类目页 ${checks} 项检查通过，包括筛选组合、规格库存、导航、加购、404 和五种屏宽。`);
} finally {
  await context.close();
  await browser.close();
}
