import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [320, 390, 768, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    await context.addInitScript(() => {
      localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now()));
    });
    await context.route('**/api/cart', (route) => route.fulfill({
      json: { cart: {
        total: '$0.00', subtotal: '$0.00', discountTotal: '$0.00',
        appliedCoupons: [], contents: { itemCount: 0, nodes: [] },
      } },
    }));
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:4322/payment');
    // 开发工具栏覆盖底部导航，验收时隐藏开发环境专用控件。
    await page.addStyleTag({ content: 'astro-dev-toolbar { display: none !important; }' });
    const nav = page.getByRole('navigation', { name: 'Mobile navigation', exact: true });
    assert.equal(await nav.isVisible(), width < 768);
    if (width < 768) {
      assert.equal(await nav.locator(':scope > *').count(), 5);
      assert.equal(await nav.getByRole('link', { name: 'Shop' }).getAttribute('href'), '/shop');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      for (const name of ['Compare', 'Wishlist']) {
        await nav.getByRole('button', { name: new RegExp(name) }).click();
        await page.locator('dialog[open]').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('dialog[open]').waitFor({ state: 'hidden' });
      }
      await nav.getByRole('button', { name: /Cart/ }).click();
      await page.locator('#mini-cart').waitFor({ state: 'visible' });
      await page.evaluate(() => window.closeDrawer('mini-cart'));
      await page.locator('#mini-cart').waitFor({ state: 'hidden' });
      await page.screenshot({ path: `.astro/mobile-nav-${width}.png` });
      await page.evaluate(() => {
        document.body.classList.add('has-product-sticky');
        const bar = document.createElement('div');
        bar.className = 'product-sticky-add';
        bar.textContent = 'Add to cart';
        document.body.append(bar);
      });
      assert.ok(await page.evaluate(() =>
        document.querySelector('.product-sticky-add').getBoundingClientRect().bottom
        <= document.querySelector('.mobile-bottom-nav').getBoundingClientRect().top));
    }
    await context.close();
  }
  console.log('移动底栏验收通过，覆盖 320、390、768、1440px、抽屉交互、溢出与固定加购布局。');
} finally {
  await browser.close();
}
