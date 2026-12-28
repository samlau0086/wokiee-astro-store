import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
const base = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const url = `${base}/product/sample-color-size-sneakers`;
try {
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await desktop.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  const main = desktop.locator('#product-image');
  const thumb = desktop.locator('.product-thumbnail');
  await thumb.first().waitFor();
  assert.equal(await thumb.count(), 3);
  const first = await main.getAttribute('src');
  await desktop.locator('.product-main-image').hover();
  await desktop.getByRole('button', { name: 'Next product image' }).click();
  assert.notEqual(await main.getAttribute('src'), first);
  assert.equal(await thumb.nth(1).getAttribute('aria-pressed'), 'true');
  await desktop.getByRole('button', { name: 'Previous product image' }).click();
  assert.equal(await main.getAttribute('src'), first);
  await desktop.getByRole('button', { name: 'Previous product image' }).click();
  assert.equal(await thumb.last().getAttribute('aria-pressed'), 'true');
  const selectedColor = await desktop.locator('[data-attribute-group="color"] input:checked').inputValue();
  const nextColor = selectedColor === 'Black' ? 'Red' : 'Black';
  await desktop.locator('[data-attribute-group="color"] .variation-option').filter({ has: desktop.locator(`input[value="${nextColor}"]`) }).click();
  await desktop.waitForFunction((color) => document.querySelector(`[data-attribute-group="color"] input[value="${color}"]`)?.checked, nextColor);
  await desktop.waitForFunction(() => document.querySelector('.product-thumbnail')?.getAttribute('aria-pressed') === 'true');
  assert.equal(await thumb.first().getAttribute('aria-pressed'), 'true');
  const black = await main.getAttribute('src');
  assert.notEqual(black, first);
  await desktop.getByRole('button', { name: 'Next product image' }).click();
  assert.equal(await thumb.nth(1).getAttribute('aria-pressed'), 'true');
  await desktop.close();

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await mobile.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  const mobileThumbs = mobile.locator('.product-thumbnail');
  await mobileThumbs.first().waitFor();
  const swipe = async (startX, startY, endX, endY) => {
    await mobile.locator('.product-main-image').evaluate((element, points) => {
      const touch = (x, y) => new Touch({ identifier: 1, target: element, clientX: x, clientY: y });
      element.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(points[0], points[1])] }));
      element.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch(points[2], points[3])] }));
    }, [startX, startY, endX, endY]);
  };
  await swipe(300, 200, 100, 210);
  assert.equal(await mobileThumbs.nth(1).getAttribute('aria-pressed'), 'true');
  await swipe(100, 200, 300, 210);
  assert.equal(await mobileThumbs.first().getAttribute('aria-pressed'), 'true');
  await swipe(200, 200, 190, 400);
  assert.equal(await mobileThumbs.first().getAttribute('aria-pressed'), 'true');
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await mobile.close();
  console.log('商品图库桌面切换、变体切换及移动端滑动验证通过。');
} finally {
  await browser.close();
}
