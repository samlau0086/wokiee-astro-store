import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
const page = await context.newPage();
const originalImageSource = async () => {
  const src = await page.locator('#product-image').getAttribute('src');
  return new URL(src, baseURL).searchParams.get('href') || src;
};
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

try {
  const response = await context.request.post('https://store.local/graphql', {
    data: { query: `{
      products(first: 10, where: { slugIn: ["sample-gallery-sneakers", "sample-red-sneakers", "sample-casual-sneakers"] }) {
        nodes {
          slug image { sourceUrl }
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
  const products = result.data.products.nodes;
  const sample = products.find((product) => product.slug === 'sample-gallery-sneakers');
  assert.equal(sample.variations.nodes.length, 2);
  const variations = sample.variations.nodes;
  for (const variation of variations) {
    const color = variation.attributes.nodes.find((attribute) => attribute.name === 'color').value;
    const sourceSlug = color === 'Red' ? 'sample-red-sneakers' : 'sample-casual-sneakers';
    assert.equal(variation.storefrontGallery.length, 3);
    assert.equal(variation.storefrontGallery[0].sourceUrl, products.find((product) => product.slug === sourceSlug).image.sourceUrl);
    assert.equal(new Set(variation.storefrontGallery.map((image) => image.sourceUrl)).size, 3);
  }
  console.log('后台两套变体图库与 Primary 顺序检查通过');

  for (const width of [1440, 1044, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1100 });
    const response = await page.goto('/product/sample-gallery-sneakers');
    assert.equal(response.status(), 200);
    assert.equal(await page.locator('.variation-image-tile img').count(), 2);
    const firstAvailable = variations.find((variation) => variation.stockStatus !== 'OUT_OF_STOCK');
    assert.ok(firstAvailable);
    assert.equal(await page.getByRole('radio', { name: firstAvailable.attributes.nodes.map((attribute) => attribute.value).join(' / '), exact: true }).isChecked(), true);
    assert.equal(await page.locator('#product-form legend').innerText(), `Color: ${firstAvailable.attributes.nodes.map((attribute) => attribute.value).join(' / ')}`);
    assert.equal(await page.locator('#product-form').evaluate((form) => form.checkValidity()), true);
    assert.equal(await page.locator('#product-price').innerText(), `$${Number(firstAvailable.price).toFixed(2)}`);
    assert.equal(await originalImageSource(), firstAvailable.storefrontGallery[0].sourceUrl);
    for (const variation of variations) {
      const option = page.locator('.variation-option').filter({ has: page.locator(`input[value="${variation.databaseId}"]`) });
      await option.click();
      assert.equal(await option.locator('input').isChecked(), true);
      const label = variation.attributes.nodes.map((attribute) => attribute.value).join(' / ');
      assert.equal(await page.locator('#product-form legend').innerText(), `Color: ${label}`);
      assert.equal(await page.getByRole('radio', { name: label, exact: true }).isChecked(), true);
      const tileStyle = await option.locator('.variation-image-tile').evaluate(async (tile) => {
        await Promise.all(tile.getAnimations().map((animation) => animation.finished));
        const style = getComputedStyle(tile);
        return { width: style.width, height: style.height, border: style.borderColor, background: style.backgroundColor };
      });
      assert.deepEqual(tileStyle, { width: '80px', height: '80px', border: 'rgb(23, 23, 23)', background: 'rgb(247, 247, 248)' });
      assert.equal(await originalImageSource(), variation.storefrontGallery[0].sourceUrl);
      assert.deepEqual(
        await page.locator('[data-product-image]').evaluateAll((buttons) => buttons.map((button) => button.dataset.productImage)),
        variation.storefrontGallery.map((image) => image.sourceUrl),
      );
      assert.equal(await page.locator('[data-product-image][aria-pressed="true"]').count(), 1);
      assert.equal(await page.locator('#product-price').innerText(), `$${Number(variation.price).toFixed(2)}`);
      const thumbnail = page.locator('[data-product-image]').nth(2);
      await thumbnail.click();
      assert.equal(await originalImageSource(), variation.storefrontGallery[2].sourceUrl);
      assert.equal(await thumbnail.getAttribute('aria-pressed'), 'true');
      await page.locator('#product-image').evaluate((image) => image.decode());
      assert.equal(await page.locator('#product-image').evaluate((image) => image.naturalWidth > 0), true);
    }
    await page.locator('.variation-image-tile img').evaluateAll((images) => Promise.all(images.map((image) => image.decode())));
    const imageSizes = await page.locator('.variation-image-tile img').evaluateAll((images) => images.map((image) => ({
      height: image.getBoundingClientRect().height,
      width: image.getBoundingClientRect().width,
      tileHeight: image.parentElement.clientHeight,
      tileWidth: image.parentElement.clientWidth,
    })));
    for (const size of imageSizes) {
      assert.equal(size.tileHeight, size.tileWidth);
      assert.equal(size.height, size.tileHeight);
      assert.ok(size.width >= size.tileWidth);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator('.product-page').screenshot({ path: `.astro/variation-gallery-${width}.png` });
    console.log(`${width}px 变体缩略图选择、图库替换、大图切换、价格和图片加载通过`);
  }

  // 横图以高度等比缩放并居中裁切，避免恢复为 contain 后出现上下留白。
  const landscapeSize = await page.locator('.variation-image-tile img').first().evaluate(async (image) => {
    const originalSource = image.src;
    const originalSourceSet = image.srcset;
    try {
      image.removeAttribute('srcset');
      image.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"></svg>';
      await image.decode();
      return { width: image.width, height: image.height, tileHeight: image.parentElement.clientHeight };
    } finally {
      image.src = originalSource;
      image.srcset = originalSourceSet;
      await image.decode();
    }
  });
  assert.equal(landscapeSize.height, landscapeSize.tileHeight);
  assert.equal(landscapeSize.width, landscapeSize.height * 2);

  await page.getByRole('radio', { name: 'Black', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('radio', { name: 'Red', exact: true }).isChecked(), true);
  assert.equal(await page.locator('[data-selected-variation]').innerText(), ': Red');
  assert.equal(await page.locator('.variation-option input:focus-visible').count(), 1);

  // 原有无专属图片的尺码变体继续使用父商品图库。
  await page.goto('/product/sample-denim-jeans');
  const parentImage = await page.locator('#product-image').getAttribute('src');
  await page.locator('.variation-option').filter({ has: page.getByRole('radio', { name: '28', exact: true }) }).click();
  assert.equal(await page.locator('#product-image').getAttribute('src'), parentImage);
  assert.equal(await page.getByRole('radio', { name: /32/ }).isDisabled(), true);
  assert.equal(await page.locator('.variation-image-tile').count(), 0);

  await page.goto('/product/sample-gallery-sneakers');
  const selected = variations.find((variation) => variation.attributes.nodes.some((attribute) => attribute.value === 'Black'));
  await page.locator('.variation-option').filter({ has: page.locator(`input[value="${selected.databaseId}"]`) }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((node) => node.hidden));
  await page.locator('#product-form button[type="submit"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-count]')].some((node) => node.textContent === '1'));
  const cart = (await (await context.request.get('/api/cart')).json()).cart;
  assert.equal(cart.contents.nodes.length, 1);
  assert.match(cart.contents.nodes[0].variation.node.name, /Black/);
  assert.match(cart.total, /359/);
  await page.goto('/cart');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-cart-loading]')].every((node) => node.hidden));
  assert.match(await page.locator('main').innerText(), /Black/);
  assert.deepEqual(errors, []);
  console.log('原有尺码回退、售罄禁用、Black 变体加购及购物车会话检查通过');
} finally {
  await context.close();
  await browser.close();
}
