import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
await context.addInitScript(() => localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now())));
// 页面内容使用真实后台，空购物车与游客会话固定，避免连续导航堆积后台请求。
await context.route('**/api/cart', (route) => route.fulfill({ json: { cart: { total: '$0.00', subtotal: '$0.00', discountTotal: '$0.00', appliedCoupons: [], contents: { itemCount: 0, nodes: [] } } } }));
await context.route('**/api/account/session', (route) => route.fulfill({ json: { user: null, registration: true } }));
await context.route('**/api/reviews?**', (route) => route.fulfill({ json: { total: 0, average: 0, page: 1, pages: 1, canSubmit: true, reviews: [] } }));
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

async function audit(label) {
  await page.waitForTimeout(400);
  const findings = await page.evaluate(async () => {
    const { rulesCategories } = await import('/node_modules/astro/dist/runtime/client/dev-toolbar/apps/audit/rules/index.js');
    const problems = [];
    for (const category of rulesCategories) {
      for (const rule of category.rules) {
        for (const element of document.querySelectorAll(rule.selector)) {
          // 与 Astro 工具栏保持一致，跳过隐藏元素，但继续检查可见的屏外图片。
          if ((element.children[0] || element).offsetParent === null || getComputedStyle(element).display === 'none') continue;
          if (!rule.match || await rule.match(element)) problems.push({ code: rule.code, html: element.outerHTML.slice(0, 300) });
        }
      }
    }
    return problems;
  });
  assert.deepEqual(findings, [], `${label}\n${JSON.stringify(findings, null, 2)}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${label} 横向溢出`);
  console.log(`${label} Audit 通过`);
}

try {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const categoryPath = await page.locator('main a[href*="/product-category/"]').first().getAttribute('href');
    assert.ok(categoryPath, '首页应有真实商品分类入口');
    const paths = ['/', '/shop', categoryPath, '/product/sample-casual-sneakers', '/product/sample-color-size-sneakers', '/blog', '/about-us', '/contact-us', '/shipping-returns', '/request-return', '/payment', '/warranty', '/privacy-policy', '/terms-and-conditions', '/cookies-policy', '/cart', '/account/login', '/account/register', '/account/forgot-password', '/order-tracking', '/checkout'];
    for (const path of paths) {
      const response = await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 90000 });
      assert.equal(response.status(), 200, path);
      await page.waitForTimeout(700);
      await audit(`${width}px ${path}`);
      if (path === '/blog') {
        const href = await page.locator('.blog-list-image').first().getAttribute('href');
        if (href) {
          await page.goto(href, { waitUntil: 'domcontentloaded' });
          await audit(`${width}px 博客正文`);
        }
      }
      if (path === '/product/sample-color-size-sneakers') {
        await page.locator('#product-image').evaluate((image) => image.decode());
        const before = await page.locator('#product-image').getAttribute('src');
        await page.locator('[data-attribute-group="color"] label').filter({ has: page.locator('input:not(:checked)') }).first().click();
        await page.locator('#product-image').evaluate((image) => image.decode());
        assert.notEqual(await page.locator('#product-image').getAttribute('src'), before);
        await page.locator('[data-product-image]').last().click();
        await page.locator('#product-image').evaluate((image) => image.decode());
        await audit(`${width}px 切换规格与图库`);
        for (const selector of ['[data-size-guide-open]', '[data-question-open]']) {
          await page.locator(selector).click();
          assert.equal(await page.locator('dialog[open] button').first().evaluate((button) => document.activeElement === button), true);
          await audit(`${width}px ${selector}`);
          await page.keyboard.press('Escape');
          assert.equal(await page.locator(selector).evaluate((button) => document.activeElement === button), true);
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `.astro/audit-product-${width}.png` });
      }
      if (path === '/shop') {
        await page.locator('main [data-catalog-card]').first().hover();
        await page.locator('[data-card-preview]').first().click();
        await audit(`${width}px 快速查看`);
        await page.keyboard.press('Escape');
        if (width === 1440) {
          await page.locator('[aria-controls="header-shop-menu"]').click();
          await audit('1440px Shop 菜单');
          await page.keyboard.press('Escape');
        }
      }
    }
  }
  assert.deepEqual(errors, [], '浏览器脚本错误');
} finally {
  await browser.close();
}
