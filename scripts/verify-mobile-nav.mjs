import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [320, 390, 440, 600, 768, 1440]) {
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
    await context.route('**/api/account/session', (route) => route.fulfill({
      json: { user: null, registration: true },
    }));
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:4322/payment');
    // 开发工具栏覆盖底部导航，验收时隐藏开发环境专用控件。
    await page.addStyleTag({ content: 'astro-dev-toolbar { display: none !important; }' });
    const nav = page.getByRole('navigation', { name: 'Mobile navigation', exact: true });
    assert.equal(await nav.isVisible(), width < 768);
    const header = page.locator('header');
    assert.equal(await header.getByRole('button', { name: 'Account', exact: true }).isVisible(), width >= 768);
    assert.equal(await header.locator('[data-open-wishlist]').isVisible(), width >= 768);
    if (width < 768) {
      assert.equal(await nav.locator(':scope > *').count(), 5);
      assert.deepEqual(await nav.locator(':scope > *').evaluateAll((items) => items.map((item) =>
        item.querySelector('[data-account-trigger]')?.getAttribute('aria-label')
        || item.textContent.replace(/\d/g, '').trim())), ['Home', 'Shop', 'Account', 'Wishlist', 'Cart']);
      assert.equal(await nav.locator('[data-open-compare]').count(), 0);
      assert.equal(await nav.getByRole('link', { name: 'Shop' }).getAttribute('href'), '/shop');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const account = nav.getByRole('button', { name: 'Account', exact: true });
      const popup = nav.locator('.account-popup');
      await account.click();
      await popup.waitFor({ state: 'visible' });
      assert.equal(await account.getAttribute('aria-expanded'), 'true');
      assert.equal(await popup.getByRole('link', { name: 'Sign in', exact: true }).getAttribute('href'), '/account/login');
      assert.ok(await popup.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.top >= 0 && rect.left >= 0 && rect.right <= innerWidth
          && Math.abs(rect.width - Math.min(innerWidth - 32, 448)) <= 1
          && Math.abs((rect.left + rect.right) / 2 - innerWidth / 2) <= 1
          && rect.bottom <= document.querySelector('.mobile-bottom-nav').getBoundingClientRect().top;
      }));
      const close = popup.getByRole('button', { name: 'Close account menu', exact: true });
      assert.ok(await close.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const panel = element.closest('.account-popup').getBoundingClientRect();
        return rect.width >= 44 && rect.height >= 44
          && Math.abs(rect.right - (panel.right - 8)) <= 1
          && Math.abs(rect.top - (panel.top + 8)) <= 1;
      }));
      await page.screenshot({ path: `.astro/mobile-nav-account-${width}.png` });
      await close.click();
      await popup.waitFor({ state: 'hidden' });
      assert.equal(await account.getAttribute('aria-expanded'), 'false');
      assert.equal(await account.evaluate((element) => element === document.activeElement), true);
      await account.click();
      await popup.waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await popup.waitFor({ state: 'hidden' });
      assert.equal(await account.getAttribute('aria-expanded'), 'false');
      assert.equal(await account.evaluate((element) => element === document.activeElement), true);
      for (const name of ['Wishlist']) {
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
    } else {
      await header.getByRole('button', { name: 'Account', exact: true }).click();
      await header.locator('.account-popup').waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await header.locator('.account-popup').waitFor({ state: 'hidden' });
    }
    await context.close();
  }
  console.log('移动底栏验收通过，覆盖 320、390、440、600、768、1440px、顶部图标显隐、账户弹层宽度与居中、右上角 X 关闭及焦点恢复、抽屉交互、溢出与固定加购布局。');
} finally {
  await browser.close();
}
