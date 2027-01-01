import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const backend = createServer(async (request, response) => {
  for await (const chunk of request) { /* 消费模拟 GraphQL 请求体。 */ }
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify({ data: {
    products: { nodes: [], pageInfo: { hasNextPage: false } },
    productCategories: { nodes: [] },
    storefrontCurrency: 'USD',
  } }));
});
backend.listen(0, '127.0.0.1');
await once(backend, 'listening');

async function availablePort() {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function waitForPort(port, server, output) {
  // 仅检查 TCP 就绪，避免通过页面请求预热路由。
  for (let attempt = 0; attempt < 300; attempt++) {
    if (server.exitCode !== null) throw new Error(output());
    const ready = await new Promise((resolve) => {
      const socket = connect({ host: '127.0.0.1', port });
      socket.setTimeout(300);
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => { socket.destroy(); resolve(false); });
      socket.once('timeout', () => { socket.destroy(); resolve(false); });
    });
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`启动超时\n${output()}`);
}

async function verifyServer(mode, firstPath) {
  const port = await availablePort();
  const args = mode === 'dev'
    ? ['node_modules/astro/astro.js', 'dev', '--host', '127.0.0.1', '--port', String(port)]
    : ['dist/server/entry.mjs'];
  const server = spawn(process.execPath, args, {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(port),
      WORDPRESS_GRAPHQL_URL: `http://127.0.0.1:${backend.address().port}/graphql`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  let browser;
  const base = `http://127.0.0.1:${port}`;
  async function check(path, status, language, cookie = '') {
    const response = await fetch(`${base}${path}`, {
      headers: { Cookie: cookie }, signal: AbortSignal.timeout(60000),
    });
    const html = await response.text();
    assert.equal(response.status, status, `${mode} ${path}\n${output}`);
    assert.match(html, new RegExp(`<html lang="${language}"`), `${mode} ${path}`);
    assert.equal(response.url, `${base}${path}`);
    return response;
  }
  try {
    await waitForPort(port, server, () => output);
    const first = await check(firstPath, 200, 'fr');
    assert.match(first.headers.get('set-cookie'), /wokiee-language=fr/);
    await check('/fr/about-us?source=locale-test', 200, 'fr',
      'wokiee-language=de; wp-wpml_current_language=de; wcml_client_currency=EUR');
    const normalized = await fetch(`${base}/fr/about-us?lang=de&source=locale-test`, { redirect: 'manual' });
    assert.equal(normalized.status, 301);
    assert.equal(normalized.headers.get('location'), '/fr/about-us?source=locale-test');
    await normalized.text();
    await check('/fr/', 200, 'fr');
    await check('/fr/about-us', 200, 'fr');
    await check('/de/about-us', 200, 'de');
    await check('/it/about-us', 200, 'it');
    await check('/ar/about-us', 200, 'ar');
    await check('/about-us', 200, 'en');
    await check('/fr/locale-test-missing', 404, 'fr');
    await check('/locale-test-missing', 404, 'en');
    await check('/zz/about-us', 404, 'en');
    assert.equal((await fetch(`${base}/images/about-everyday.jpg`)).status, 200);

    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('wokiee-language', 'en');
      localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now()));
    });
    await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${base}/fr/about-us?source=locale-test#locale`, { waitUntil: 'networkidle' });
    const menu = page.locator('[data-locale-menu="language"]').first();
    await page.waitForFunction(() =>
      document.querySelector('a[href="/fr/shop"]') &&
      [...document.querySelectorAll('a')].some((link) => link.textContent.trim() === 'Accueil'));
    assert.equal(await page.locator('html').getAttribute('lang'), 'fr');
    assert.equal((await menu.locator('[data-language-label]').textContent()).trim(), 'Français');
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, '/fr/about-us');
    await menu.locator('summary').click();
    await Promise.all([
      page.waitForURL('**/de/about-us?source=locale-test#locale'),
      menu.locator('[data-language="de"]').click(),
    ]);
    assert.equal(await page.locator('html').getAttribute('lang'), 'de');
    await menu.locator('summary').click();
    await Promise.all([
      page.waitForURL('**/about-us?source=locale-test#locale'),
      menu.locator('[data-language="en"]').click(),
    ]);
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.deepEqual(errors, []);
    console.log(`PASS ${mode} 首次请求 ${firstPath}，语言前缀、刷新、Cookie 冲突、404、静态资源及浏览器切换`);
  } finally {
    await browser?.close();
    if (server.exitCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
  }
}

try {
  for (const mode of ['dev', 'production']) {
    for (const firstPath of ['/fr/about-us', '/fr/']) await verifyServer(mode, firstPath);
  }
} finally {
  backend.closeAllConnections();
  await new Promise((resolve) => backend.close(resolve));
}
