import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const base = (process.env.STOREFRONT_URL || 'http://127.0.0.1:4337').replace(/\/$/, '');
const origin = process.env.SITE_URL || base;
const output = path.resolve(process.env.SEO_VERIFY_OUTPUT || '.astro/seo-recheck');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const parser = await browser.newPage();
const checks = [];
async function documentAt(route, options = {}) {
  const response = await fetch(base + route, { signal: AbortSignal.timeout(65000), ...options });
  const html = await response.text();
  const document = await parser.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const meta = (name) => doc.querySelector(`meta[name="${name}"],meta[property="${name}"]`)?.content;
    return {
      title: doc.title, lang: doc.documentElement.lang, dir: doc.documentElement.dir,
      canonical: [...doc.querySelectorAll('link[rel="canonical"]')].map((node) => node.href),
      descriptions: [...doc.querySelectorAll('meta[name="description"]')].map((node) => node.content),
      robots: meta('robots'), ogUrl: meta('og:url'), image: meta('og:image'),
      price: doc.querySelector('#product-price')?.textContent?.trim(),
      schemas: [...doc.querySelectorAll('script[type="application/ld+json"]')].map((node) => JSON.parse(node.textContent)),
      links: [...doc.querySelectorAll('a[href]')].map((node) => ({ href: node.getAttribute('href'), language: node.getAttribute('data-language') })),
      alternates: [...doc.querySelectorAll('link[hreflang]')].map((node) => ({ language: node.hreflang, href: node.href })),
      images: [...doc.querySelectorAll('main img[src]')].map((node) => ({ srcset: node.srcset, sizes: node.sizes })),
    };
  }, html);
  return { ...document, response, html };
}
function record(name, details) {
  checks.push({ name, passed: true, ...details });
  console.log(`PASS ${name}`);
}
try {
  for (const route of ['/', '/shop', '/blog', '/about-us', '/contact-us', '/shipping-returns', '/payment', '/warranty', '/privacy-policy', '/terms-and-conditions', '/cookies-policy', '/cart', '/checkout', '/account', '/account/login', '/account/register', '/account/forgot-password', '/account/reset-password', '/account/verify-email', '/account/orders', '/account/addresses', '/account/profile', '/order-tracking', '/request-return']) {
    const doc = await documentAt(route);
    assert.equal(doc.response.status, 200, route);
    assert.deepEqual(doc.canonical, [origin + route]);
    assert.equal(doc.descriptions.length, 1, route);
    assert.ok(doc.descriptions[0], route);
    assert.equal(doc.ogUrl, doc.canonical[0]);
    if (/^\/(cart|checkout|account|order-tracking|request-return)(\/|$)/.test(route)) assert.match(doc.robots, /noindex/);
    record(`元信息与功能页索引 ${route}`, { canonical: doc.canonical[0], robots: doc.robots });
  }
  for (const query of ['?search=cotton', '?sort=price-asc', '?stock=IN_STOCK', '?min=1&max=999', '?attr:color=Red&attr:color=Black']) {
    const doc = await documentAt('/shop' + query);
    assert.match(doc.robots, /noindex/);
    assert.deepEqual(doc.canonical, [origin + '/shop']);
  }
  record('搜索、排序、库存、价格及重复属性参数索引');
  for (const [route, target] of [
    ['/en/about-us', '/about-us'], ['/about-us/', '/about-us'],
    ['/about-us?lang=fr&source=test', '/fr/about-us?source=test'],
    ['/fr/about-us?lang=de', '/fr/about-us'], ['/shop?page=1', '/shop'],
    ['/shop?page=-1', '/shop'], ['/shop?page=999', '/shop'], ['/product-variable?source=test', '/shop?source=test'],
    ['/fr/product-variable?source=test', '/fr/shop?source=test'],
  ]) {
    const response = await fetch(base + route, { redirect: 'manual' });
    assert.equal(response.status, 301, route);
    assert.equal(response.headers.get('location'), target, route);
    await response.text();
  }
  record('英语别名、尾斜杠、语言参数、非法分页及旧商品地址永久跳转');
  const english = await documentAt('/about-us', { headers: { Cookie: 'wokiee-language=ar' } });
  assert.equal(english.lang, 'en');
  for (const code of ['fr', 'it', 'de', 'ar']) {
    const doc = await documentAt(`/${code}/about-us`, { headers: { Cookie: 'wokiee-language=en' } });
    assert.equal(doc.lang, code);
    assert.equal(doc.dir, code === 'ar' ? 'rtl' : 'ltr');
    assert.deepEqual(doc.canonical, [`${origin}/${code}/about-us`]);
    assert.match(doc.robots, /noindex/);
    assert.ok(doc.links.some((link) => link.href === `/${code}/shop`));
    assert.ok(doc.links.some((link) => link.language === 'en' && link.href === '/about-us'));
    assert.match(doc.response.headers.get('cache-control'), /private/);
  }
  record('稳定 URL 语言、服务端本地化链接、语言菜单、RTL 及 HTML 缓存隔离');
  const shop = await documentAt('/shop');
  const variantCases = [];
  const productPaths = [...new Set(shop.links.map((link) => link.href).filter((href) => href.startsWith('/product/')))];
  assert.ok(productPaths.length, '需要后台至少一件公开商品');
  for (const route of productPaths) {
    const doc = await documentAt(route);
    const schema = doc.schemas.find((item) => ['Product', 'ProductGroup'].includes(item['@type']));
    assert.ok(schema, route);
    assert.ok(doc.schemas.some((item) => item['@type'] === 'BreadcrumbList'), route);
    const variants = schema.hasVariant || [schema];
    if (schema.hasVariant) {
      const available = variants.find((item) => item.offers?.availability === 'https://schema.org/InStock');
      const unavailable = variants.find((item) => item.offers?.availability === 'https://schema.org/OutOfStock');
      if (available) variantCases.push(available);
      if (unavailable) variantCases.push(unavailable);
    }
    for (const variant of variants) {
      if (variant.offers) {
        assert.ok(Number.isFinite(variant.offers.price), route);
        assert.match(variant.offers.priceCurrency, /^[A-Z]{3}$/);
        assert.match(variant.offers.url, /^https?:\/\//);
        assert.ok(!variant.aggregateRating, '评分须另行核实真实评价');
      }
    }
    assert.ok(doc.images.every((image) => image.srcset && image.sizes), route);
    record(`商品结构化数据与响应式图片 ${route}`, { type: schema['@type'], variants: variants.length });
  }
  const variantPage = await browser.newPage();
  await variantPage.route('**/api/**', (route) => route.fulfill({ json: {} }));
  for (const variant of variantCases) {
    const url = new URL(variant.url);
    await variantPage.goto(base + url.pathname + url.search, { waitUntil: 'networkidle' });
    const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: variant.offers.priceCurrency }).format(variant.offers.price);
    assert.equal((await variantPage.locator('#product-price').textContent()).trim(), price);
    const soldOut = variant.offers.availability === 'https://schema.org/OutOfStock';
    assert.equal(await variantPage.locator('#product-form button[type="submit"]').isDisabled(), soldOut);
    if (!soldOut) {
      const selected = variantPage.locator('[data-resolved-variation], input[name="variationId"]:checked').first();
      assert.equal(await selected.inputValue(), url.searchParams.get('variation'));
    }
  }
  await variantPage.close();
  record('结构化数据变体 URL 的实际预选、价格与缺货禁用', { count: variantCases.length });
  const blog = await documentAt('/blog');
  const articlePath = blog.links.find((link) => /^\/blog\/[^/?#]+$/.test(link.href))?.href;
  assert.ok(articlePath);
  const article = await documentAt(articlePath);
  assert.ok(article.schemas.some((item) => item['@type'] === 'BlogPosting'));
  for (const alternate of article.alternates) {
    assert.match(alternate.href, /^https?:\/\//);
    const target = new URL(alternate.href);
    const translated = await documentAt(target.pathname);
    assert.equal(translated.response.status, 200);
    assert.deepEqual(translated.canonical, [alternate.href]);
    assert.ok(translated.alternates.some((item) => item.href === article.canonical[0]));
  }
  record('文章 JSON-LD 与绝对、互相引用的真实译文链接');
  const pagedBlog = await documentAt('/blog?category=style&after=seo-test&source=campaign');
  for (const link of pagedBlog.links.filter((item) => item.language && item.language !== 'en')) {
    const target = new URL(link.href, base);
    assert.equal(target.searchParams.get('source'), 'campaign');
    for (const parameter of ['category', 'after', 'before']) assert.equal(target.searchParams.has(parameter), false);
  }
  record('博客跨语言切换清除分类与游标并保留追踪参数');
  const robots = await fetch(base + '/robots.txt');
  assert.equal(robots.status, 200);
  assert.ok((await robots.text()).includes(`Sitemap: ${origin}/sitemap.xml`));
  const sitemap = await fetch(base + '/sitemap.xml');
  assert.equal(sitemap.status, 200);
  const xml = await sitemap.text();
  const sitemapUrls = await parser.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('无效 XML');
    return [...doc.querySelectorAll('url > loc')].map((node) => node.textContent);
  }, xml);
  for (const value of sitemapUrls) {
    const url = new URL(value);
    assert.equal(url.origin, new URL(origin).origin);
    const doc = await documentAt(url.pathname + url.search);
    assert.equal(doc.response.status, 200, value);
    assert.doesNotMatch(doc.robots, /noindex/, value);
    assert.deepEqual(doc.canonical, [value]);
  }
  record('robots 与全部 sitemap URL 的 200、canonical、索引资格', { count: sitemapUrls.length });
  assert.equal((await fetch(base + '/favicon.png')).status, 200);
  const errors = [];
  const page = await browser.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [name, route] of [['home', '/'], ['shop', '/shop'], ['product', productPaths[0]], ['arabic', '/ar/about-us'], ['article', articlePath]]) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${route} ${width}`);
      assert.equal(await page.locator('[data-newsletter-popup]').isVisible(), false);
      await page.screenshot({ path: path.join(output, `${name}-${width}.png`) });
    }
    await page.goto(base + '/', { waitUntil: 'networkidle' });
    await page.locator('[data-newsletter-open]').click();
    assert.equal(await page.locator('[data-newsletter-popup]').isVisible(), true);
    if (width < 768) {
      const popup = await page.locator('[data-newsletter-popup]').boundingBox();
      const navigation = await page.locator('.mobile-bottom-nav').boundingBox();
      assert.ok(popup.y + popup.height <= navigation.y);
    }
    await page.locator('[data-newsletter-close]').click();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('[data-newsletter-popup]').isVisible(), false);
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('[data-newsletter-popup]').isVisible(), false);
  }
  assert.deepEqual(errors, []);
  record('320/390/1440px 布局、15 张截图、订阅主动打开关闭和导航无遮挡');
} finally {
  await writeFile(path.join(output, 'verification.json'), JSON.stringify({ date: new Date().toISOString(), base, checks }, null, 2));
  await browser.close();
}
