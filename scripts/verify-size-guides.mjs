import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

try {
  const response = await context.request.post('https://store.local/graphql', {
    data: { query: `{
      products(first: 10, where: { slugIn: ["sample-color-size-sneakers", "sample-gallery-sneakers", "sample-denim-jeans"] }) {
        nodes {
          slug
          ... on WithAcfProductSizeGuide {
            productSizeGuide { sizeGuide { node { ... on SizeGuide { databaseId title content status } } } }
          }
        }
      }
    }` },
  });
  assert.ok(response.ok());
  const result = await response.json();
  assert.equal(result.errors, undefined, JSON.stringify(result.errors));
  const products = result.data.products.nodes;
  const guide = products.find((product) => product.slug === 'sample-color-size-sneakers').productSizeGuide.sizeGuide.node;
  assert.equal(guide.status, 'publish');
  assert.match(guide.content, /<table>/);
  assert.equal(products.find((product) => product.slug === 'sample-gallery-sneakers').productSizeGuide.sizeGuide.node.databaseId, guide.databaseId);
  assert.equal(products.find((product) => product.slug === 'sample-denim-jeans').productSizeGuide.sizeGuide, null);

  for (const width of [1440, 1044, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal((await page.goto('/product/sample-color-size-sneakers')).status(), 200);
    const trigger = page.getByRole('button', { name: 'Size Guide', exact: true });
    const dialog = page.getByRole('dialog');
    assert.equal(await dialog.count(), 0);
    const selected = await page.locator('[data-resolved-variation]').inputValue();
    await trigger.click();
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.getAttribute('aria-labelledby'), 'size-guide-title');
    assert.equal(await page.locator('#size-guide-title').innerText(), guide.title);
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('body').evaluate((body) => body.style.overflow), 'hidden');
    assert.equal(await dialog.locator('tbody tr').count(), 6);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-size-guide-close')), '');
    const bounds = await dialog.boundingBox();
    assert.ok(Math.abs(bounds.x + bounds.width - width) <= 1);
    assert.ok(Math.abs(bounds.width - Math.min(width, 520)) <= 1);
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => document.querySelector('#size-guide').contains(document.activeElement)));
    }
    await page.getByRole('button', { name: 'Close size guide' }).focus();
    await page.keyboard.press('Shift+Tab');
    assert.ok(await page.evaluate(() => document.querySelector('#size-guide').contains(document.activeElement)));
    const table = dialog.locator('.wp-block-table');
    if (width === 320) {
      assert.ok(await table.evaluate((element) => element.scrollWidth > element.clientWidth));
      await table.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
      assert.ok(await table.evaluate((element) => element.scrollLeft > 0));
      await table.evaluate((element) => { element.scrollLeft = 0; });
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: `.astro/size-guide-${width}.png` });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#size-guide').evaluate((element) => element.open), false);
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('body').evaluate((body) => body.style.overflow), '');
    assert.equal(await trigger.evaluate((button) => button === document.activeElement), true);
    assert.equal(await page.locator('[data-resolved-variation]').inputValue(), selected);
    await trigger.click();
    await page.getByRole('button', { name: 'Close size guide' }).click();
    assert.equal(await dialog.count(), 0);
    if (width > 520) {
      await trigger.click();
      await page.mouse.click(10, 150);
      assert.equal(await dialog.count(), 0);
    }
    console.log(`${width}px 尺码抽屉、表格、键盘焦点、关闭恢复与规格保持通过`);
  }
  assert.equal((await page.goto('/product/sample-denim-jeans')).status(), 200);
  assert.equal(await page.locator('[data-size-guide-open]').count(), 0);
  assert.equal(await page.locator('#size-guide').count(), 0);
  assert.deepEqual(errors, []);
  console.log('ACF 关联、共享指南、未配置商品隐藏入口检查通过');
} finally {
  await context.close();
  await browser.close();
}
