import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cachedContent } from '../src/lib/content-cache.ts';

const directory = await mkdtemp(join(tmpdir(), 'wokiee-content-cache-'));
const originalDirectory = process.env.CONTENT_CACHE_DIR;
const originalTtl = process.env.CONTENT_CACHE_TTL_SECONDS;
const cacheTypes = [
  ['blogList', 'BLOG_LIST_CACHE_TTL_SECONDS', 'BlogList', '/blog'],
  ['blogArticle', 'BLOG_ARTICLE_CACHE_TTL_SECONDS', 'BlogArticle', '/blog/cached-article'],
  ['category', 'CATEGORY_CACHE_TTL_SECONDS', 'CategoryInfo', '/product-category/shoes'],
  ['catalog', 'CATALOG_CACHE_TTL_SECONDS', 'Catalog', '/product-category/shoes'],
  ['recommendations', 'PRODUCT_RECOMMENDATIONS_CACHE_TTL_SECONDS', 'Recommendations', '/api/product-recommendations?exclude=99'],
  ['product', 'PRODUCT_CACHE_TTL_SECONDS', 'Product', '/api/wishlist?slug=cached-product'],
  ['variations', 'PRODUCT_VARIATIONS_CACHE_TTL_SECONDS', 'MoreVariations', '/api/wishlist?slug=cached-variable'],
  ['stock', 'PRODUCT_STOCK_CACHE_TTL_SECONDS', 'ProductStock', '/api/wishlist?slug=cached-product'],
];
const originalTypeTtls = Object.fromEntries(cacheTypes.map(([, name]) => [name, process.env[name]]));
for (const [, name] of cacheTypes) delete process.env[name];
process.env.CONTENT_CACHE_DIR = directory;
delete process.env.CONTENT_CACHE_TTL_SECONDS;
delete process.env.PRODUCT_STOCK_CACHE_TTL_SECONDS;
let server;
let backend;
let serverOutput = '';

async function stopServer() {
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}

async function startServer(endpoint) {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  server = spawn(process.execPath, ['dist/server/entry.mjs'], {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(port),
      WORDPRESS_GRAPHQL_URL: endpoint,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { serverOutput += chunk; });
  server.stderr.on('data', (chunk) => { serverOutput += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await fetch(`${base}/payment`)).ok) return base;
    } catch {}
    if (server.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`测试服务启动失败\n${serverOutput}`);
}

try {
  let calls = 0;
  const load = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { nested: { value: calls } };
  };
  const results = await Promise.all(Array.from({ length: 12 }, () => cachedContent('parallel', load)));
  assert.equal(calls, 1);
  results[0].nested.value = 99;
  assert.equal(results[1].nested.value, 1);
  assert.equal((await cachedContent('parallel', load)).nested.value, 1);
  assert.equal(calls, 1);
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[a-f0-9]{64}\.json$/);
  const path = join(directory, files[0]);
  const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', `
    import { cachedContent } from ${JSON.stringify(new URL('../src/lib/content-cache.ts', import.meta.url).href)};
    const result = await cachedContent('parallel', () => { throw new Error('缓存未持久化'); });
    if (result.nested.value !== 1) process.exit(1);
  `], { env: process.env, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  console.log('PASS 文件命中、12 个并发请求合并、返回值独立、跨进程持久化');

  const entry = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(entry.expiresAt - entry.savedAt, 86400000);
  console.log('PASS 默认内容缓存有效期为 24 小时');
  let stockCalls = 0;
  const stockLoad = async () => ({ quantity: ++stockCalls });
  await cachedContent('stock-default', stockLoad, 'stock');
  const stockFile = (await readdir(directory)).find((name) => !files.includes(name));
  const stockEntry = JSON.parse(await readFile(join(directory, stockFile), 'utf8'));
  assert.equal(stockEntry.expiresAt - stockEntry.savedAt, 300000);
  await cachedContent('stock-default', stockLoad, 'stock');
  assert.equal(stockCalls, 1);
  process.env.PRODUCT_STOCK_CACHE_TTL_SECONDS = '0';
  await cachedContent('stock-default', stockLoad, 'stock');
  await cachedContent('stock-default', stockLoad, 'stock');
  assert.equal(stockCalls, 3);
  delete process.env.PRODUCT_STOCK_CACHE_TTL_SECONDS;
  process.env.CONTENT_CACHE_TTL_SECONDS = '0';
  await cachedContent('stock-default', stockLoad, 'stock');
  assert.equal(stockCalls, 4);
  delete process.env.CONTENT_CACHE_TTL_SECONDS;
  console.log('PASS 库存默认 5 分钟、独立关闭库存缓存和全局关闭');

  for (const [kind, variable] of cacheTypes) {
    const key = `configured-${kind}`;
    const storageKind = kind === 'stock' ? 'stock' : 'content';
    const digest = createHash('sha256').update(JSON.stringify({ key, kind: storageKind })).digest('hex');
    const cachePath = join(directory, `${digest}.json`);
    let loads = 0;
    const loadType = async () => ({ value: ++loads });
    process.env.CONTENT_CACHE_TTL_SECONDS = '120';
    await cachedContent(key, loadType, storageKind);
    // 分类后的查询复用升级前 content/stock 文件，并按新有效期校验。
    process.env[variable] = '17';
    await cachedContent(key, loadType, kind);
    assert.equal(loads, 1, `${kind} 应复用已有文件`);
    const legacyEntry = JSON.parse(await readFile(cachePath, 'utf8'));
    await writeFile(cachePath, JSON.stringify({ ...legacyEntry, savedAt: Date.now() - 18000 }));
    await cachedContent(key, loadType, kind);
    assert.equal(loads, 2, `${kind} 应按缩短后的有效期刷新`);
    const typedEntry = JSON.parse(await readFile(cachePath, 'utf8'));
    assert.equal(typedEntry.expiresAt - typedEntry.savedAt, 17000);
    process.env[variable] = '34';
    await cachedContent(key, loadType, kind);
    assert.equal(loads, 2);
    assert.equal(JSON.parse(await readFile(cachePath, 'utf8')).expiresAt, typedEntry.expiresAt);
    process.env[variable] = '0';
    await cachedContent(key, loadType, kind);
    await cachedContent(key, loadType, kind);
    assert.equal(loads, 4, `${kind} 应支持独立关闭`);
    process.env[variable] = '17';
    process.env.CONTENT_CACHE_TTL_SECONDS = '0';
    await cachedContent(key, loadType, kind);
    await cachedContent(key, loadType, kind);
    assert.equal(loads, 6, `${kind} 应遵循全局关闭`);
    process.env.CONTENT_CACHE_TTL_SECONDS = '120';
    for (const value of ['', '  ', '-1', 'abc', 'NaN', 'Infinity', '1e308']) {
      process.env[variable] = value;
      const fallbackKey = `${key}-fallback-${value}`;
      await cachedContent(fallbackKey, loadType, kind);
      const fallbackDigest = createHash('sha256').update(JSON.stringify({ key: fallbackKey, kind: storageKind })).digest('hex');
      const fallbackEntry = JSON.parse(await readFile(join(directory, `${fallbackDigest}.json`), 'utf8'));
      const fallbackTtls = { stock: 300000, recommendations: 86400000 };
      assert.equal(fallbackEntry.expiresAt - fallbackEntry.savedAt, fallbackTtls[kind] ?? 120000, `${variable}=${value}`);
    }
    delete process.env[variable];
  }
  for (const value of ['', '-1', 'abc', 'Infinity', '1e308']) {
    process.env.CONTENT_CACHE_TTL_SECONDS = value;
    const key = `invalid-global-${value}`;
    await cachedContent(key, async () => ({ ok: true }));
    const digest = createHash('sha256').update(JSON.stringify({ key, kind: 'content' })).digest('hex');
    const result = JSON.parse(await readFile(join(directory, `${digest}.json`), 'utf8'));
    assert.equal(result.expiresAt - result.savedAt, 86400000);
  }
  delete process.env.CONTENT_CACHE_TTL_SECONDS;
  console.log('PASS 八类独立有效期、推荐区默认 86400 秒、全局关闭、无效值回退、旧文件复用与有效期调整');

  await writeFile(path, JSON.stringify({ ...entry, savedAt: Date.now() - 10000, expiresAt: Date.now() - 1 }));
  assert.equal((await cachedContent('parallel', load)).nested.value, 2);
  await writeFile(path, '{broken');
  assert.equal((await cachedContent('parallel', load)).nested.value, 3);
  const recent = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...recent, savedAt: Date.now() - 2000 }));
  process.env.CONTENT_CACHE_TTL_SECONDS = '1';
  assert.equal((await cachedContent('parallel', load)).nested.value, 4);
  process.env.CONTENT_CACHE_TTL_SECONDS = '0';
  await cachedContent('parallel', load);
  await cachedContent('parallel', load);
  assert.equal(calls, 6);
  process.env.CONTENT_CACHE_TTL_SECONDS = '86400';
  const beforeFailure = await readdir(directory);
  await assert.rejects(cachedContent('failure', async () => { throw new Error('模拟后端失败'); }));
  assert.deepEqual(await readdir(directory), beforeFailure);
  assert.deepEqual(await cachedContent('failure', async () => ({ recovered: true })), { recovered: true });
  console.log('PASS 过期刷新、文件损坏恢复、缩短 TTL、关闭缓存及错误结果跳过保存');

  const blocked = join(directory, 'blocked');
  await writeFile(blocked, '该路径为文件');
  process.env.CONTENT_CACHE_DIR = blocked;
  const warn = console.warn;
  let warnings = 0;
  console.warn = () => { warnings++; };
  try {
    assert.deepEqual(await cachedContent('disk-failure', async () => ({ ok: true })), { ok: true });
    assert.equal(warnings, 1);
  } finally {
    console.warn = warn;
    process.env.CONTENT_CACHE_DIR = directory;
  }
  console.log('PASS 磁盘写入失败时返回后端数据');

  await Promise.all(Array.from({ length: 1001 }, (_, index) =>
    writeFile(join(directory, `${index.toString(16).padStart(64, '0')}.json`), '{}'),
  ));
  const temporary = `${'f'.repeat(64)}.json.11111111-1111-1111-1111-111111111111.tmp`;
  const temporaryPath = join(directory, temporary);
  await writeFile(temporaryPath, '未完成的缓存');
  const oldTime = new Date(Date.now() - 7200000);
  await utimes(temporaryPath, oldTime, oldTime);
  const originalNow = Date.now;
  const future = originalNow() + 61000;
  Date.now = () => future;
  try {
    await cachedContent('cleanup', async () => ({ ok: true }));
  } finally {
    Date.now = originalNow;
  }
  const remaining = await readdir(directory);
  assert.equal(remaining.filter((name) => name.endsWith('.json')).length, 1000);
  assert.ok(!remaining.includes(temporary));
  console.log('PASS 清理超额结果文件和遗留临时文件');

  const counts = {};
  let fail = false;
  let comments = 0;
  let stockStatus = 'IN_STOCK';
  let stockMode = 'normal';
  const variations = Array.from({ length: 101 }, (_, index) => ({
    databaseId: 1000 + index, price: '30',
    attributes: { nodes: [{ name: 'Size', value: String(index) }] },
    images: [],
  }));
  const product = {
    __typename: 'SimpleProduct', databaseId: 10, slug: 'cached-product', name: 'Cached product',
    description: '<p>Cached product description</p>', price: '25', regularPrice: '25',
    galleryImages: { nodes: [] }, attributes: { nodes: [] },
  };
  const variable = {
    ...product, __typename: 'VariableProduct', databaseId: 20, slug: 'cached-variable',
    attributes: { nodes: [{ name: 'Size', options: variations.map((item) => item.attributes.nodes[0].value), variation: true }] },
    variations: { nodes: variations.slice(0, 100), pageInfo: { hasNextPage: true, endCursor: 'next-variations' } },
  };
  backend = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.method === 'GET') {
      comments++;
      response.end(JSON.stringify({ comments: [], count: 0, page: 1, pages: 0, open: false, requiresLogin: false }));
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    const { query, variables = {} } = JSON.parse(body);
    const operation = query.match(/(?:query|mutation)\s+(\w+)/)?.[1];
    const counter = operation === 'CategoryInfo' && !variables.slug ? 'FooterCategories' : operation;
    counts[counter] = (counts[counter] || 0) + 1;
    if (fail) {
      response.end(JSON.stringify({ errors: [{ message: '模拟查询失败' }] }));
      return;
    }
    if (['Catalog', 'Recommendations', 'Product', 'MoreVariations', 'CategoryInfo', 'ProductStock'].includes(operation)) {
      assert.equal(request.headers['x-wokiee-public-cache'], '1');
      assert.match(request.headers.cookie, /wp-wpml_current_language=/);
      assert.match(request.headers.cookie, /wcml_client_currency=/);
    }
    if (['Catalog', 'Product', 'MoreVariations'].includes(operation)) {
      assert.doesNotMatch(query, /stockStatus|stockQuantity|manageStock/);
    }
    if (operation === 'ProductStock') {
      assert.ok(Object.keys(variables).length <= 50);
      if (stockMode === 'error') {
        response.end(JSON.stringify({ errors: [{ message: '库存暂不可用' }] }));
        return;
      }
      const data = Object.fromEntries(Object.entries(variables).map(([key, value]) => {
        const id = Number(Buffer.from(value, 'base64').toString().split(':')[1]);
        return [`stock${key.slice(2)}`, stockMode === 'removed' ? null : {
          __typename: id >= 1000 ? 'ProductVariation' : id === 20 ? 'VariableProduct' : 'SimpleProduct',
          databaseId: id, stockStatus, stockQuantity: stockStatus === 'IN_STOCK' ? 12 : 0, manageStock: 'TRUE',
        }];
      }));
      if (stockMode === 'partial') delete data.stock0;
      response.end(JSON.stringify({ data }));
      return;
    }
    if (operation === 'MoreVariations') {
      response.end(JSON.stringify({ data: { product: {
        variations: { nodes: variations.slice(100), pageInfo: { hasNextPage: false } },
      } } }));
      return;
    }
    const post = {
      databaseId: 1, slug: 'cached-article', title: `Cached article ${variables.language}`,
      excerpt: 'Cached excerpt', content: '<p>Cached content</p>',
      date: '2026-12-31T00:00:00', dateGmt: '2026-12-31T00:00:00',
      status: 'publish', language: { code: variables.language }, translations: [],
      commentCount: 0, categories: { nodes: [] }, tags: { nodes: [] },
    };
    const category = {
      databaseId: 1, name: 'Shoes', slug: 'shoes', count: 0, description: 'Shoes description',
      categoryFaq: { items: [{ question: 'Cached question', answer: 'Cached answer' }] },
    };
    let responseProduct = variables.slugs?.[0] === 'cached-variable' ? variable : product;
    if (operation === 'Recommendations') responseProduct = { ...responseProduct, stockStatus };
    response.end(JSON.stringify({ data: {
      posts: { nodes: [post], pageInfo: { hasNextPage: false, hasPreviousPage: false } },
      popular: { nodes: [] },
      cart: { contents: { itemCount: 0, nodes: [] }, total: '0' },
      storefrontShippingProgress: null,
      productCategory: category, productCategories: { nodes: [category] },
      products: { nodes: [responseProduct], pageInfo: { hasNextPage: false } },
      storefrontCurrency: request.headers.cookie?.includes('wcml_client_currency=EUR') ? 'EUR' : 'USD',
    } }));
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const endpoint = `http://127.0.0.1:${backend.address().port}/graphql`;
  process.env.CONTENT_CACHE_DIR = join(directory, 'integration');
  let base = await startServer(endpoint);
  const page = async (path, expected = 200, headers = {}) => {
    const response = await fetch(`${base}${path}`, { headers });
    const text = await response.text();
    assert.equal(response.status, expected, `${path}\n${serverOutput}`);
    return text;
  };
  assert.match(await page('/blog'), /Cached article en-us/);
  await page('/blog');
  assert.equal(counts.BlogList, 1);
  assert.match(await page('/fr/blog'), /Cached article fr/);
  assert.equal(counts.BlogList, 2);
  await page('/blog?category=style');
  await page('/blog?after=next');
  assert.equal(counts.BlogList, 4);
  await page('/blog/cached-article');
  await page('/blog/cached-article');
  assert.equal(counts.BlogArticle, 1);
  assert.equal(comments, 0);
  await page('/api/blog/comments/1');
  await page('/api/blog/comments/1');
  assert.equal(comments, 2);
  for (let index = 0; index < 2; index++) {
    assert.match(await page('/product-category/shoes'), /Cached question/);
    // 携带会话验证实时读取，匿名空车另有短期缓存。
    await page('/api/cart', 200, { Cookie: 'wokiee_session=content-cache-test' });
  }
  assert.equal(counts.CategoryInfo, 1);
  assert.equal(counts.Catalog, 1);
  assert.equal(counts.Cart, 2);
  assert.equal(counts.ProductStock, 1);
  console.log('PASS 生产入口博客、商品目录与 FAQ 命中、语言/分类/游标隔离、购物车和评论回源');

  const card = async (slug, headers = {}) => {
    const response = await fetch(`${base}/api/wishlist?slug=${slug}`, { headers });
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await card('cached-product')).data.stock, 'Available');
  await card('cached-product');
  assert.equal(counts.Product, 1);
  const variableCard = await card('cached-variable');
  assert.equal(variableCard.data.variations.length, 101);
  await card('cached-variable');
  assert.equal(counts.Product, 2);
  assert.equal(counts.MoreVariations, 1);
  const stockBefore = counts.ProductStock;
  stockStatus = 'OUT_OF_STOCK';
  assert.equal((await card('cached-product')).data.stock, 'Available');
  const expireStock = async () => {
    const cacheDirectory = process.env.CONTENT_CACHE_DIR;
    for (const name of await readdir(cacheDirectory)) {
      if (!name.endsWith('.json')) continue;
      const path = join(cacheDirectory, name);
      const entry = JSON.parse(await readFile(path, 'utf8'));
      const isStock = Object.hasOwn(entry.data, 'stock0');
      assert.equal(entry.expiresAt - entry.savedAt, isStock ? 300000 : 86400000);
      if (isStock) {
        await writeFile(path, JSON.stringify({ ...entry, savedAt: entry.savedAt - 300001, expiresAt: entry.expiresAt - 300001 }));
      } else {
        assert.doesNotMatch(JSON.stringify(entry.data), /"stockStatus"|"stockQuantity"|"manageStock"/);
      }
    }
  };
  await expireStock();
  assert.equal((await card('cached-product')).data.stock, 'Sold out');
  const soldVariable = await card('cached-variable');
  assert.equal(soldVariable.data.variations.length, 101);
  assert.ok(soldVariable.data.variations.every((item) => item.stockStatus === 'OUT_OF_STOCK'));
  assert.equal(counts.Product, 2);
  assert.equal(counts.MoreVariations, 1);
  assert.equal(counts.ProductStock, stockBefore + 4);
  console.log('PASS 商品与 101 个变体分页缓存、库存 5 分钟独立刷新、24 小时内容文件没有库存');

  const productsBeforeLocale = counts.Product;
  await card('cached-product', { Cookie: 'wcml_client_currency=EUR' });
  await card('cached-product', { Cookie: 'wcml_client_currency=EUR' });
  assert.equal(counts.Product, productsBeforeLocale + 1);
  await page('/fr/api/wishlist?slug=cached-product');
  await page('/fr/api/wishlist?slug=cached-product');
  assert.equal(counts.Product, productsBeforeLocale + 2);
  console.log('PASS 商品缓存按语言和币种隔离，并向 WordPress 传递对应 Cookie');

  for (const mode of ['partial', 'error']) {
    await expireStock();
    stockMode = mode;
    const before = counts.ProductStock;
    assert.equal((await card('cached-product')).status, 502);
    stockMode = 'normal';
    assert.equal((await card('cached-product')).status, 200);
    assert.equal(counts.ProductStock, before + 2);
  }
  await expireStock();
  stockMode = 'removed';
  assert.equal((await card('cached-product')).status, 404);
  stockMode = 'normal';
  console.log('PASS 库存缺失字段或错误不写缓存、恢复可重试、删除商品隐藏');

  await stopServer();
  base = await startServer(endpoint);
  await page('/blog');
  assert.equal(counts.BlogList, 4);
  console.log('PASS Astro 生产服务重启后继续命中文件');

  await stopServer();
  base = await startServer(`${endpoint}?source=other`);
  await page('/blog');
  assert.equal(counts.BlogList, 5);
  console.log('PASS 切换 WordPress 地址后使用独立缓存');

  fail = true;
  await page('/blog?category=failure', 503);
  fail = false;
  await page('/blog?category=failure');
  assert.equal(counts.BlogList, 7);
  console.log('PASS 生产查询错误跳过缓存，后端恢复后正常读取');

  for (const [, variable, operation, path] of cacheTypes) {
    await stopServer();
    process.env[variable] = '0';
    base = await startServer(`${endpoint}?ttl=${operation}`);
    const before = counts[operation] || 0;
    await page(path);
    await page(path);
    assert.equal(counts[operation] - before, 2, `${operation} 应独立关闭`);
    const otherPath = operation === 'BlogList' ? '/blog/cached-article' : '/blog';
    const otherOperation = operation === 'BlogList' ? 'BlogArticle' : 'BlogList';
    const otherBefore = counts[otherOperation] || 0;
    await page(otherPath);
    await page(otherPath);
    assert.equal(counts[otherOperation] - otherBefore, 1, `${operation} 的配置不应关闭 ${otherOperation}`);
    delete process.env[variable];
  }
  console.log('PASS 八类配置通过生产页面及接口分别生效，独立关闭保持其他类型缓存命中');
} finally {
  await stopServer();
  if (backend) {
    backend.closeAllConnections();
    await new Promise((resolve) => backend.close(resolve));
  }
  if (originalDirectory === undefined) delete process.env.CONTENT_CACHE_DIR;
  else process.env.CONTENT_CACHE_DIR = originalDirectory;
  if (originalTtl === undefined) delete process.env.CONTENT_CACHE_TTL_SECONDS;
  else process.env.CONTENT_CACHE_TTL_SECONDS = originalTtl;
  for (const [name, value] of Object.entries(originalTypeTtls)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  assert.ok(directory.startsWith(join(tmpdir(), 'wokiee-content-cache-')));
  await rm(directory, { recursive: true, force: true });
}
