import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

const group = (key) => page.locator(`[data-attribute-group="${key}"]`);
const choose = (key, value) => group(key).locator('.variation-option').filter({ has: page.locator(`input[value="${value}"]`) }).click();
const selectedId = () => page.locator('[data-resolved-variation]').inputValue();
const submit = () => page.locator('#product-form button[type="submit"]');

try {
  const response = await context.request.post('https://store.local/graphql', {
    data: { query: `{
      products(first: 1, where: { slugIn: ["sample-color-size-sneakers"] }) {
        nodes {
          databaseId
          ... on VariableProduct {
            variations(first: 100) {
              nodes {
                databaseId price(format: RAW) stockStatus
                attributes { nodes { name value } }
                storefrontGallery { sourceUrl thumbnailUrl }
              }
            }
          }
        }
      }
    }` },
  });
  const result = await response.json();
  assert.equal(result.errors, undefined, JSON.stringify(result.errors));
  const product = result.data.products.nodes[0];
  const variants = product.variations.nodes;
  assert.equal(variants.length, 12);
  const valueOf = (variation, key) => variation.attributes.nodes.find((attribute) => attribute.name === key).value;
  const variant = (color, size) => variants.find((variation) => valueOf(variation, 'color') === color && valueOf(variation, 'size') === size);
  assert.equal(variants.filter((variation) => variation.storefrontGallery.length).length, 2);
  for (const variation of variants) {
    assert.equal(variation.storefrontGallery.length, valueOf(variation, 'size') === '36' ? 3 : 0);
  }
  assert.equal(variant('Black', '40').stockStatus, 'OUT_OF_STOCK');
  console.log('后台 12 个颜色尺码组合通过，仅两套颜色图库，其他尺码组合图库为空');

  for (const width of [1440, 1044, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1100 });
    const response = await page.goto('/product/sample-color-size-sneakers');
    assert.equal(response.status(), 200);
    await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((node) => node.hidden));
    assert.equal(await page.locator('[data-attribute-group]').count(), 2);
    assert.equal(await group('color').locator('.variation-image-tile img').count(), 2);
    assert.equal(await group('size').locator('img').count(), 0);
    assert.equal(await group('size').getByRole('radio').count(), 6);
    const firstAvailable = variants.find((variation) => variation.stockStatus !== 'OUT_OF_STOCK');
    assert.ok(firstAvailable);
    for (const key of ['color', 'size']) {
      assert.equal(await group(key).locator('input:checked').inputValue(), valueOf(firstAvailable, key));
    }
    assert.equal(await selectedId(), String(firstAvailable.databaseId));
    assert.equal(await submit().isEnabled(), true);
    assert.equal(await page.locator('#product-form').evaluate((form) => form.checkValidity()), true);

    await choose('color', 'Black');
    assert.equal(await group('color').locator('legend').innerText(), 'Color: Black');
    assert.equal(await group('size').getByRole('radio', { name: '40', exact: true }).isDisabled(), true);
    assert.equal(new URL(await page.locator('#product-image').getAttribute('src'), baseURL).searchParams.get('href'), variant('Black', '36').storefrontGallery[0].sourceUrl);
    const retainedSize = await group('size').locator('input:checked').inputValue();
    assert.equal(await selectedId(), String(variant('Black', retainedSize).databaseId));
    await choose('size', '37');
    assert.equal(await selectedId(), String(variant('Black', '37').databaseId));
    assert.equal(await group('size').locator('legend').innerText(), 'Size: 37');
    assert.equal(await submit().isEnabled(), true);
    assert.equal(await page.locator('#product-price').innerText(), '$359.00');

    const thumbnails = page.locator('[data-product-image]');
    assert.equal(await thumbnails.count(), 3);
    await thumbnails.nth(2).click();
    const detailImage = await page.locator('#product-image').getAttribute('src');
    await choose('size', '41');
    assert.equal(await page.locator('#product-image').getAttribute('src'), detailImage);
    assert.equal(await page.locator('#product-price').innerText(), '$379.00');
    assert.equal(await selectedId(), String(variant('Black', '41').databaseId));

    await choose('color', 'Red');
    assert.equal(await group('size').getByRole('radio', { name: '41', exact: true }).isChecked(), true);
    assert.equal(await page.locator('#product-price').innerText(), '$319.00');
    assert.equal(new URL(await page.locator('#product-image').getAttribute('src'), baseURL).searchParams.get('href'), variant('Red', '36').storefrontGallery[0].sourceUrl);
    assert.deepEqual(await thumbnails.evaluateAll((buttons) => buttons.map((button) => button.dataset.productImage)), variant('Red', '36').storefrontGallery.map((image) => image.sourceUrl));

    await choose('size', '40');
    await choose('color', 'Black');
    assert.equal(await group('size').locator('input:checked').count(), 0);
    assert.equal(await selectedId(), '');
    assert.equal(await submit().isDisabled(), true);
    await choose('size', '39');
    assert.equal(await selectedId(), String(variant('Black', '39').databaseId));
    const sizeStyle = await group('size').locator('input:checked + span').evaluate(async (tile) => {
      await Promise.all(tile.getAnimations().map((animation) => animation.finished));
      return getComputedStyle(tile).backgroundColor;
    });
    assert.equal(sizeStyle, 'rgb(23, 23, 23)');
    await page.locator('.variation-image-tile img, #product-image').evaluateAll((images) => Promise.all(images.map((image) => image.decode())));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const dimensions = await page.locator('.variation-image-tile').evaluateAll((tiles) => tiles.map((tile) => ({ width: tile.offsetWidth, height: tile.offsetHeight })));
    assert.deepEqual(dimensions, [{ width: 80, height: 80 }, { width: 80, height: 80 }]);
    await page.locator('.product-page').screenshot({ path: `.astro/mixed-variations-${width}.png` });
    console.log(`${width}px 分组、无图库尺码、图库保持、价格匹配、缺货禁用和颜色切换清理通过`);
  }

  // 先选尺码与先选颜色得到相同的真实 SKU。
  await page.reload();
  await choose('size', '37');
  const selectedColor = await group('color').locator('input:checked').inputValue();
  assert.equal(await selectedId(), String(variant(selectedColor, '37').databaseId));
  await choose('color', 'Black');
  assert.equal(await selectedId(), String(variant('Black', '37').databaseId));
  await group('size').getByRole('radio', { name: '37', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await group('size').getByRole('radio', { name: '38', exact: true }).isChecked(), true);
  assert.equal(await selectedId(), String(variant('Black', '38').databaseId));
  await choose('size', '41');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((node) => node.hidden));
  const added = page.waitForRequest((request) => request.url().endsWith('/api/cart') && request.method() === 'POST');
  await submit().click();
  const payload = (await added).postDataJSON();
  assert.equal(payload.variationId, variant('Black', '41').databaseId);
  assert.deepEqual(payload.variation, [
    { attributeName: 'color', attributeValue: 'Black' },
    { attributeName: 'size', attributeValue: '41' },
  ]);
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-count]')].some((node) => node.textContent === '1')).catch(async (error) => {
    console.error('加购状态', await page.locator('#store-status').innerText());
    console.error('当前购物车', await (await context.request.get('/api/cart')).json());
    throw error;
  });
  const cart = (await (await context.request.get('/api/cart')).json()).cart;
  assert.equal(cart.contents.nodes.length, 1);
  assert.match(cart.contents.nodes[0].variation.node.name, /Black.*41/);
  assert.match(cart.total, /379/);
  const isolated = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  try {
    const emptyCart = (await (await isolated.request.get('/api/cart')).json()).cart;
    assert.equal(emptyCart.contents.itemCount, 0);
    assert.equal((await (await context.request.get('/api/cart')).json()).cart.contents.itemCount, 1);
  } finally {
    await isolated.close();
  }
  await page.goto('/cart');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((node) => node.hidden));
  assert.match(await page.locator('main').innerText(), /Black.*41/s);
  assert.deepEqual(errors, []);
  console.log('尺码优先选择、键盘操作、真实 Black / 41 SKU 加购、金额和购物车会话通过');
} finally {
  await context.close();
  await browser.close();
}
