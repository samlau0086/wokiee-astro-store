import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import path from 'node:path';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4337';
const origin = new URL(baseURL).origin;
const output = path.resolve(process.env.SEO_AUDIT_OUTPUT || '.astro/seo-audit');
const locales = ['', '/it', '/fr', '/de', '/ar'];
const staticPaths = [
  '/', '/shop', '/blog', '/about-us', '/contact-us', '/shipping-returns',
  '/request-return', '/payment', '/warranty', '/privacy-policy',
  '/terms-and-conditions', '/cookies-policy', '/cart', '/checkout',
  '/order-tracking', '/account', '/account/login', '/account/register',
  '/account/forgot-password', '/account/reset-password', '/account/verify-email',
  '/account/orders', '/account/addresses', '/account/profile',
];
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const parserContext = await browser.newContext();
const parser = await parserContext.newPage();
const queue = [];
const discovered = new Set();
const pages = [];
const probes = [];
const startedAt = new Date().toISOString();
await mkdir(output, { recursive: true });

function enqueue(value, from, depth = 0) {
  const url = new URL(value, origin);
  if (url.origin !== origin) return;
  url.hash = '';
  const clean = url.pathname.replace(/^\/(en|it|fr|de|ar)(?=\/|$)/, '') || '/';
  if (clean.startsWith('/api/') || clean.startsWith('/_') || /\.[a-z0-9]+$/i.test(clean)) return;
  // 限定可发现的分页参数，防止筛选组合和追踪参数无限扩张。
  const allowed = new Set(clean === '/blog' ? ['category', 'after', 'before'] : ['page']);
  if ([...url.searchParams.keys()].some((key) => !allowed.has(key))) return;
  const key = url.pathname + url.search;
  if (discovered.has(key)) return;
  discovered.add(key);
  queue.push({ path: key, from, depth });
}

async function extract(html) {
  return parser.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const meta = (name) => doc.querySelector(`meta[name="${name}"],meta[property="${name}"]`)?.getAttribute('content') || '';
    const main = doc.querySelector('main')?.cloneNode(true);
    main?.querySelectorAll('script,style,template,noscript,form,.collection-sidebar').forEach((node) => node.remove());
    const text = main?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const article = doc.querySelector('.information-content,.blog-prose,.product-description');
    return {
      title: doc.title,
      descriptions: [...doc.querySelectorAll('meta[name="description"]')].map((node) => node.content),
      canonical: [...doc.querySelectorAll('link[rel="canonical"]')].map((node) => node.getAttribute('href')),
      robots: meta('robots'),
      googlebot: meta('googlebot'),
      lang: doc.documentElement.lang,
      dir: doc.documentElement.getAttribute('dir'),
      h1: [...doc.querySelectorAll('main h1')].map((node) => node.textContent.trim()),
      headings: [...doc.querySelectorAll('main h1,main h2,main h3,main h4')].map((node) => ({ level: node.tagName, text: node.textContent.trim() })),
      alternates: [...doc.querySelectorAll('link[hreflang]')].map((node) => ({ language: node.hreflang, href: node.getAttribute('href') })),
      jsonLd: [...doc.querySelectorAll('script[type="application/ld+json"]')].map((node) => {
        try { return { valid: true, data: JSON.parse(node.textContent) }; }
        catch (error) { return { valid: false, error: error.message }; }
      }),
      og: { title: meta('og:title'), description: meta('og:description'), image: meta('og:image'), url: meta('og:url'), type: meta('og:type'), twitter: meta('twitter:card') },
      images: [...doc.querySelectorAll('main img')].map((node) => ({
        src: node.getAttribute('src'), alt: node.getAttribute('alt'),
        width: node.getAttribute('width'), height: node.getAttribute('height'),
        loading: node.loading, fetchpriority: node.getAttribute('fetchpriority'),
        srcset: node.getAttribute('srcset'), sizes: node.getAttribute('sizes'),
      })),
      links: [...doc.querySelectorAll('a[href]')].map((node) => ({ href: node.getAttribute('href'), text: (node.textContent || node.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim() })),
      textLength: text.length,
      wordCount: text.split(/\s+/).filter(Boolean).length,
      text,
      articleText: article?.textContent?.replace(/\s+/g, ' ').trim() || '',
      gtm: [...doc.scripts].some((node) => node.textContent.includes('googletagmanager.com/gtm.js')),
    };
  }, html);
}

async function requestPage(item) {
  const started = performance.now();
  try {
    const response = await fetch(new URL(item.path, origin), { redirect: 'manual', signal: AbortSignal.timeout(65000) });
    const ttfbMs = Math.round(performance.now() - started);
    const html = await response.text();
    const contentType = response.headers.get('content-type') || '';
    const details = contentType.includes('text/html') ? await extract(html) : {};
    const row = {
      ...item, status: response.status, location: response.headers.get('location'),
      ttfbMs, totalMs: Math.round(performance.now() - started), bytes: Buffer.byteLength(html),
      headers: Object.fromEntries(['content-type', 'cache-control', 'x-robots-tag', 'link', 'vary', 'retry-after', 'strict-transport-security'].map((name) => [name, response.headers.get(name)])),
      ...details,
    };
    if (row.text) row.mainHash = createHash('sha256').update(row.text).digest('hex');
    delete row.text;
    return row;
  } catch (error) {
    return { ...item, status: null, error: error.message, totalMs: Math.round(performance.now() - started) };
  }
}

function csv(rows, fields) {
  const escape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  return '\uFEFF' + [fields.map(escape).join(','), ...rows.map((row) => fields.map((field) => escape(typeof row[field] === 'object' ? JSON.stringify(row[field]) : row[field])).join(','))].join('\r\n') + '\r\n';
}

try {
  for (const locale of locales) {
    for (const route of staticPaths) enqueue(`${locale}${route === '/' ? '/' : route}`, 'seed');
  }
  while (queue.length && pages.length < 350) {
    const item = queue.shift();
    const row = await requestPage(item);
    pages.push(row);
    if (row.location) enqueue(new URL(row.location, origin).href, row.path, item.depth + 1);
    if (row.status === 200) {
      for (const link of row.links || []) {
        if (/^(\/|https?:)/.test(link.href)) enqueue(link.href, row.path, item.depth + 1);
      }
      for (const alternate of row.alternates || []) enqueue(alternate.href, row.path, item.depth + 1);
      // 商品及类目详情使用每种语言实际响应验证。
      if (/^\/(product|product-category)\//.test(row.path)) {
        for (const locale of locales.slice(1)) enqueue(locale + row.path, row.path, item.depth + 1);
      }
    }
    if (pages.length % 10 === 0) console.log(`已抓取 ${pages.length} 个地址，待抓取 ${queue.length} 个，最近 ${row.path} ${row.status}`);
    if (pages.length % 25 === 0) {
      await writeFile(path.join(output, 'crawl.json'), JSON.stringify({ startedAt, baseURL, pages, pending: queue }, null, 2));
    }
  }
  const product = pages.find((row) => /^\/product\//.test(row.path) && row.status === 200)?.path;
  const category = pages.find((row) => /^\/product-category\//.test(row.path) && row.status === 200)?.path;
  const article = pages.find((row) => /^\/blog\//.test(row.path) && row.status === 200)?.path;
  const diagnosticPaths = [
    '/robots.txt', '/sitemap.xml', '/sitemap-index.xml', '/wp-sitemap.xml',
    '/seo-audit-missing-page', '/product/seo-audit-missing-product',
    '/product-category/seo-audit-missing-category', '/blog/seo-audit-missing-article',
    '/fr/seo-audit-missing-page', '/es/about-us', '/en/about-us', '/about-us/',
    '/shop?page=1', '/shop?page=2', '/shop?page=999999', '/shop?page=-1',
    '/shop?sort=price-asc', '/shop?search=seo-audit-no-match-1297',
    '/shop?stock=OUT_OF_STOCK', '/shop?utm_source=seo-audit',
    '/about-us?lang=fr', '/product-variable', '/blog?category=seo-audit-missing',
  ];
  if (category) diagnosticPaths.push(`${category}?page=999999`, `${category}?sort=price-asc`);
  if (article) diagnosticPaths.push(`${article}?comments=1`, `${article}?cpage=2`);
  for (const route of diagnosticPaths) probes.push(await requestPage({ path: route, from: 'diagnostic', depth: null }));

  const browserResults = [];
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, ignoreHTTPSErrors: true });
    // 布局及 Schema 检查保留页面内容和真实脚本，只固定购物车和游客会话。
    await context.route('**/api/cart', (route) => route.fulfill({ json: { cart: { total: '$0.00', subtotal: '$0.00', discountTotal: '$0.00', appliedCoupons: [], contents: { itemCount: 0, nodes: [] } } } }));
    await context.route('**/api/account/session', (route) => route.fulfill({ json: { user: null, registration: true } }));
    const page = await context.newPage();
    const routes = ['/', '/shop', category, product, '/blog', article, '/about-us', '/contact-us', '/cart', '/checkout', '/account/login', '/fr/about-us', '/ar/about-us'].filter(Boolean);
    for (const route of routes) {
      const errors = [];
      const onError = (error) => errors.push(error.message);
      page.on('pageerror', onError);
      try {
        const response = await page.goto(origin + route, { waitUntil: 'load', timeout: 65000 });
        await page.waitForTimeout(1200);
        const details = await page.evaluate(() => ({
          lang: document.documentElement.lang,
          direction: getComputedStyle(document.body).direction,
          title: document.title,
          h1: [...document.querySelectorAll('main h1')].map((node) => node.textContent.trim()),
          canonical: [...document.querySelectorAll('link[rel="canonical"]')].map((node) => node.href),
          jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map((node) => {
            try { return { valid: true, data: JSON.parse(node.textContent) }; }
            catch (error) { return { valid: false, error: error.message }; }
          }),
          overflow: document.documentElement.scrollWidth > innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          innerWidth,
          brokenImages: [...document.querySelectorAll('main img')].filter((node) => node.getBoundingClientRect().width > 0 && node.complete && node.naturalWidth === 0).map((node) => node.currentSrc),
          linkSample: [...document.querySelectorAll('header a[href],main a[href]')].slice(0, 12).map((node) => node.getAttribute('href')),
          newsletterVisible: !!document.querySelector('[data-newsletter-popup]') && !document.querySelector('[data-newsletter-popup]').hidden,
          navigation: (() => {
            const timing = performance.getEntriesByType('navigation')[0];
            return timing ? { ttfbMs: Math.round(timing.responseStart - timing.requestStart), domContentLoadedMs: Math.round(timing.domContentLoadedEventEnd), loadMs: Math.round(timing.loadEventEnd) } : null;
          })(),
        }));
        const screenshot = `browser-${width}-${route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'}.png`;
        await page.screenshot({ path: path.join(output, screenshot), fullPage: false });
        browserResults.push({ path: route, width, status: response.status(), finalUrl: page.url(), ...details, errors, screenshot });
      } catch (error) {
        browserResults.push({ path: route, width, error: error.message, errors });
      } finally {
        page.off('pageerror', onError);
      }
    }
    // 从受控引荐页验证立即返回及正常交互后的返回行为。
    for (const delay of [0, 1500]) {
      await page.route('**/seo-audit-referrer', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>SEO audit referrer</title><a href="/?utm_source=seo-audit&utm_campaign=history-test">进入店面</a>' }));
      await page.goto(origin + '/seo-audit-referrer');
      await page.locator('a').click();
      if (delay) {
        await page.waitForTimeout(delay);
        await page.mouse.wheel(0, 350);
      }
      await page.goBack({ waitUntil: 'domcontentloaded' });
      browserResults.push({ test: 'back-navigation', width, delay, passed: new URL(page.url()).pathname === '/seo-audit-referrer', finalUrl: page.url() });
      await page.unroute('**/seo-audit-referrer');
    }
    await context.close();
    console.log(`浏览器 ${width}px 检查完成`);
  }

  const localeCookies = [];
  for (const cookie of ['', 'wokiee-language=fr', 'wokiee-language=ar']) {
    const response = await fetch(origin + '/about-us', { headers: cookie ? { cookie } : {} });
    const result = await extract(await response.text());
    localeCookies.push({ cookie, status: response.status, lang: result.lang, title: result.title, h1: result.h1 });
  }
  const all = [...pages, ...probes];
  const summary = {
    startedAt, finishedAt: new Date().toISOString(), baseURL,
    crawlCount: pages.length, diagnosticCount: probes.length, remaining: queue.length,
    statusCounts: Object.fromEntries([...new Set(pages.map((row) => row.status))].map((status) => [String(status), pages.filter((row) => row.status === status).length])),
    html200: pages.filter((row) => row.status === 200 && row.title !== undefined).length,
    missingCanonical: pages.filter((row) => row.status === 200 && row.canonical?.length === 0).length,
    missingDescription: pages.filter((row) => row.status === 200 && row.descriptions?.length === 0).length,
    missingH1: pages.filter((row) => row.status === 200 && row.h1?.length === 0).length,
    multipleH1: pages.filter((row) => row.status === 200 && row.h1?.length > 1).length,
    noindex: pages.filter((row) => /noindex/i.test(`${row.robots} ${row.googlebot} ${row.headers?.['x-robots-tag']}`)).length,
    withJsonLd: pages.filter((row) => row.jsonLd?.length).length,
    browserChecks: browserResults.filter((row) => row.path).length,
    browserOverflow: browserResults.filter((row) => row.overflow).length,
    browserWithJsonLd: browserResults.filter((row) => row.jsonLd?.length).length,
    backChecks: browserResults.filter((row) => row.test).length,
    backFailed: browserResults.filter((row) => row.test && !row.passed).length,
  };
  await writeFile(path.join(output, 'crawl.json'), JSON.stringify({ summary, pages, probes, localeCookies }, null, 2));
  await writeFile(path.join(output, 'browser.json'), JSON.stringify(browserResults, null, 2));
  await writeFile(path.join(output, 'pages.csv'), csv(all, ['path', 'from', 'depth', 'status', 'location', 'title', 'descriptions', 'canonical', 'robots', 'lang', 'h1', 'wordCount', 'ttfbMs', 'bytes', 'mainHash', 'error']));
  const visited = new Map(all.map((row) => [row.path, row]));
  const links = pages.flatMap((row) => (row.links || []).flatMap((link) => {
    const target = new URL(link.href, new URL(row.path, origin));
    if (target.origin !== origin || !['http:', 'https:'].includes(target.protocol)) return [];
    return [{ from: row.path, href: link.href, anchor: link.text, target: target.pathname + target.search }];
  }));
  const extraLinkChecks = [];
  for (const target of new Set(links.map((link) => link.target))) {
    if (visited.has(target)) continue;
    const row = await requestPage({ path: target, from: 'link-check', depth: null });
    visited.set(target, row);
    extraLinkChecks.push(row);
  }
  const linkRows = links.map((link) => ({ ...link, status: visited.get(link.target)?.status ?? '未检测' }));
  await writeFile(path.join(output, 'links.csv'), csv(linkRows, ['from', 'href', 'anchor', 'target', 'status']));
  await writeFile(path.join(output, 'link-checks.json'), JSON.stringify({
    checkedAt: new Date().toISOString(),
    uniqueTargets: new Set(links.map((link) => link.target)).size,
    checks: extraLinkChecks,
  }, null, 2));
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await browser.close();
}
