import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const { PHP_BINARY: php, PHP_CONFIG: ini } = process.env;
assert.ok(php && ini && process.env.WORDPRESS_PATH, '请配置 PHP_BINARY、PHP_CONFIG 和 WORDPRESS_PATH');
const tag = randomUUID();
function fixture(action) {
  return JSON.parse(execFileSync(php, [
    '-c', ini, '-d', 'mysqli.default_port=10034', '-d', 'display_errors=stderr',
    'scripts/contact-fixtures.php', action, tag,
  ], { encoding: 'utf8', env: process.env }).trim());
}
const data = fixture('check');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
await context.addInitScript(() => localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now())));
// 连续验收多个静态页面时，隔离共用页头请求，联系表单继续访问真实后台。
await context.route('**/api/cart', (route) => route.fulfill({
  contentType: 'application/json',
  body: JSON.stringify({ cart: { total: '$0.00', subtotal: '$0.00', discountTotal: '$0.00',
    appliedCoupons: [], contents: { itemCount: 0, nodes: [] } } }),
}));
await context.route('**/api/account/session', (route) => route.fulfill({
  contentType: 'application/json',
  body: JSON.stringify({ user: null, registrationEnabled: true }),
}));
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const footerPages = ['privacy-policy', 'terms-and-conditions', 'cookies-policy', 'about-us', 'contact-us', 'shipping-returns'];
const pages = [...footerPages, 'request-return', 'payment', 'warranty'];
const fields = { 1: 'Contact verification', 2: data.email, 3: 'TEST-123', 4: `Verification ${tag}`, 5: 'This is an automated contact form integration test.' };
try {
  for (const width of [1440, 1044, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const slug of pages) {
      assert.equal((await page.goto(`/${slug}`, { waitUntil: 'domcontentloaded' })).status(), 200);
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.equal(await page.locator('main h1').count(), 1);
      const hero = page.locator('.information-hero');
      assert.equal(await hero.locator('h1').innerText(), await page.locator('.information-nav [aria-current="page"] span').innerText());
      assert.equal(await hero.locator('p').innerText(), await page.locator('meta[name="description"]').getAttribute('content'));
      await hero.locator('img').evaluate((image) => image.decode());
      assert.equal(await page.locator('.information-nav [aria-current="page"]').count(), 1);
      await page.locator('.information-mobile-nav').waitFor({ state: 'attached' });
      await page.waitForFunction(() => !document.querySelector('.information-mobile-nav').hidden);
      assert.equal(await page.locator('#information-page').inputValue(), `/${slug}`);
      assert.equal(await page.locator('.information-mobile-nav').isVisible(), width <= 800);
      assert.equal(await page.locator('.information-nav').isVisible(), width > 800);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${slug} ${width} 不应横向溢出`);
      const alignment = await page.evaluate(() => {
        const breadcrumb = document.querySelector('.information-shell .site-breadcrumb').getBoundingClientRect();
        const layout = document.querySelector('.information-layout').getBoundingClientRect();
        const article = document.querySelector('.information-article').getBoundingClientRect();
        const hero = document.querySelector('.information-hero').getBoundingClientRect();
        const title = document.querySelector('.information-hero h1').getBoundingClientRect();
        const introduction = document.querySelector('.information-hero p').getBoundingClientRect();
        return { left: Math.abs(layout.left - breadcrumb.left), right: Math.abs(article.right - breadcrumb.right),
          heroLeft: Math.abs(title.left - breadcrumb.left), heroBeforeContent: hero.bottom <= breadcrumb.top,
          textFits: title.top >= hero.top && introduction.bottom <= hero.bottom };
      });
      assert.ok(alignment.left < 1 && alignment.right < 1, `${slug} ${width} 内容边界应与面包屑对齐`);
      assert.ok(alignment.heroLeft < 1 && alignment.heroBeforeContent && alignment.textFits, `${slug} ${width} Hero 位置、文字边界及内容应完整`);
      for (const field of await page.locator('.contact-field:visible :is(input, textarea, select)').all()) {
        const box = await field.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.height >= 44, `${slug} ${width} 表单可见且可触控`);
      }
      if (slug === 'contact-us') assert.equal(await page.locator('#contact-form').count(), 1);
      if (['about-us', 'contact-us', 'privacy-policy', 'payment', 'request-return'].includes(slug) && [1440, 390].includes(width)) {
        await page.evaluate(() => document.querySelector('astro-dev-toolbar')?.remove());
        for (const image of await page.locator('main img').all()) {
          await image.evaluate((node) => node.decode());
        }
        await page.screenshot({ path: `.astro/${slug}-${width}.png`, fullPage: true });
      }
    }
    await page.evaluate(() => document.querySelector('astro-dev-toolbar')?.remove());
    await page.screenshot({ path: `.astro/information-${width}.png`, fullPage: true });
    if (width <= 800) {
      await page.locator('#information-page').selectOption('/contact-us');
      await page.waitForURL('**/contact-us');
      assert.equal(await page.locator('main h1').innerText(), 'Contact us');
    }
  }
  console.log('PASS 九个英文页面、桌面侧栏与手机下拉切换、五种屏宽、表单触控尺寸与横向溢出');
  assert.equal((await page.goto('/information-missing-test')).status(), 404);
  await page.goto('/contact-us');
  for (const slug of footerPages) assert.ok(await page.locator(`footer a[href="/${slug}"]`).count() > 0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('.information-nav a[href="/about-us"]').click();
  assert.equal(new URL(page.url()).pathname, '/about-us');
  await page.goto('/contact-us');

  assert.equal((await context.request.post('/api/contact', { data: { fields, website: '' }, headers: { Origin: 'https://example.test' } })).status(), 403);
  const invalid = await context.request.post('/api/contact', {
    data: { fields: { ...fields, 2: 'bad-email', 5: '' }, website: '' }, headers: { Origin: baseURL },
  });
  assert.equal(invalid.status(), 400, await invalid.text());
  assert.equal((await invalid.json()).errors.length, 2);
  const trap = await context.request.post('/api/contact', {
    data: { fields, website: 'https://spam.example' }, headers: { Origin: baseURL },
  });
  assert.equal(trap.status(), 400);
  console.log('PASS 来源校验、邮箱与必填校验、蜜罐校验');

  for (const [id, value] of Object.entries(fields)) await page.locator(`#contact-${id}`).fill(value);
  await page.route('**/api/contact', (route) => route.fulfill({
    status: 502, contentType: 'application/json', body: JSON.stringify({ message: 'Test connection failure.' }),
  }));
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.locator('#contact-status[data-state="error"]').waitFor();
  assert.equal(await page.locator('#contact-5').inputValue(), fields[5]);
  assert.equal(await page.locator('.contact-submit').isEnabled(), true);
  await page.unroute('**/api/contact');
  const submitted = page.waitForResponse((response) => response.url().endsWith('/api/contact') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  const response = await submitted;
  assert.equal(response.status(), 200, await response.text());
  await page.locator('#contact-status[data-state="success"]').waitFor();
  assert.equal(await page.locator('#contact-5').inputValue(), '');
  const entries = fixture('inspect');
  assert.equal(entries.length, 1);
  for (const [id, value] of Object.entries(fields)) assert.equal(entries[0][id], value);
  console.log('PASS 失败后保留内容并重试、真实 Gravity Forms GraphQL 提交及后台 Entry 入库');

  const duplicate = await context.request.post('/api/contact', {
    data: { fields, website: '' }, headers: { Origin: baseURL },
  });
  assert.equal(duplicate.status(), 400);
  assert.ok((await duplicate.json()).errors.some((error) => error.message.includes('one minute')));
  assert.equal(fixture('inspect').length, 1);
  console.log('PASS 后台一分钟限流，未产生重复 Entry');
  assert.deepEqual(errors, []);
  console.log('PASS 浏览器无未处理脚本错误');
  const fallbackContext = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const fallback = await fallbackContext.newPage();
    await fallback.goto('/privacy-policy');
    assert.equal(await fallback.locator('.information-nav').isVisible(), true);
    await fallback.locator('.information-nav a[href="/contact-us"]').click();
    assert.equal(new URL(fallback.url()).pathname, '/contact-us');
    assert.equal(await fallback.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    console.log('PASS 禁用 JavaScript 时手机导航链接可用');
  } finally {
    await fallbackContext.close();
  }
} finally {
  console.log('清理本次测试留言', fixture('cleanup'));
  await context.close();
  await browser.close();
}
