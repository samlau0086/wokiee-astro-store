import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

let scenario = '';
let calls = [];
let commentMode = 'closed';
let commentCalls = [];
let submissions = [];
const post = {
  databaseId: 1, slug: 'retry-article', title: 'Retry article', excerpt: 'Test excerpt',
  content: '<p>Test content</p>', date: '2026-12-31T00:00:00', dateGmt: '2026-12-31T00:00:00',
  status: 'publish', commentCount: 0, categories: { nodes: [] }, tags: { nodes: [] },
};
const backend = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.method === 'GET') {
    commentCalls.push({ url: request.url, auth: request.headers['x-wokiee-auth'] });
    if (commentMode === 'slow') await new Promise((resolve) => setTimeout(resolve, 1800));
    if (commentMode === 'error') {
      response.writeHead(503);
      response.end('{}');
      return;
    }
    const page = Number(new URL(request.url, 'http://test').searchParams.get('page') || 1);
    response.end(JSON.stringify({
      comments: commentMode === 'closed' ? [] : [{ id: page, name: '<Test reader>', content: `<p>Comment page ${page}</p>`, date: '2026-12-31T00:00:00' }],
      count: commentMode === 'closed' ? 0 : 11, page, pages: commentMode === 'closed' ? 1 : 2,
      open: commentMode !== 'closed', requiresLogin: commentMode === 'login',
    }));
    return;
  }
  let body = '';
  for await (const chunk of request) body += chunk;
  const input = JSON.parse(body);
  if (request.url.includes('/comments')) {
    submissions.push(input);
    response.writeHead(201);
    response.end(JSON.stringify({ success: true }));
    return;
  }
  if (input.query.includes('query CategoryInfo')) {
    response.end(JSON.stringify({ data: { productCategories: { nodes: [] } } }));
    return;
  }
  calls.push(input);
  if (scenario === 'reset' && calls.length === 1) return request.socket.destroy();
  if (scenario === 'unavailable' || (scenario === 'recover' && calls.length === 1)) {
    response.writeHead(503);
    response.end('{}');
    return;
  }
  if (scenario === 'schema') {
    response.end(JSON.stringify({ errors: [{ message: 'Invalid test query' }] }));
    return;
  }
  const translated = {
    ...post, databaseId: 159, slug: 'article-traduit', title: 'Article traduit',
    content: '<p>Contenu en français</p>', language: { code: 'fr' },
    translations: [{ slug: post.slug, status: 'publish', language: { code: 'en-us' } }],
  };
  const english = {
    ...post, language: { code: 'en-us' },
    translations: [{ slug: translated.slug, status: scenario === 'draft' ? 'draft' : 'publish', language: { code: 'fr' } }],
  };
  const localizedPost = input.variables.language === 'fr' ? translated : english;
  const articlePost = input.variables.slug === translated.slug ? translated : english;
  const translationScenario = ['translation', 'draft', 'protected'].includes(scenario);
  const nodes = scenario === 'missing' || (scenario === 'protected' && input.variables.lookupLanguage === 'fr')
    ? [] : [translationScenario ? (input.variables.slug ? articlePost : localizedPost) : {
      ...post, language: { code: input.variables.language },
    }];
  const pageInfo = { hasNextPage: true, hasPreviousPage: false, startCursor: 'start', endCursor: 'end' };
  response.end(JSON.stringify({ data: {
    posts: { nodes, pageInfo },
    popular: { nodes: [] },
  } }));
});
backend.listen(0, '127.0.0.1');
await once(backend, 'listening');
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = spawn(process.execPath, ['dist/server/entry.mjs'], {
  env: {
    ...process.env, HOST: '127.0.0.1', PORT: String(port),
    CONTENT_CACHE_TTL_SECONDS: '0',
    WORDPRESS_GRAPHQL_URL: `http://127.0.0.1:${backend.address().port}/graphql`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
server.stdout.on('data', (chunk) => { output += chunk; });
server.stderr.on('data', (chunk) => { output += chunk; });
try {
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(`${base}/payment`)).ok) break; } catch {}
    if (attempt === 100 || server.exitCode !== null) throw new Error(`启动失败\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  for (const path of ['/blog', '/fr/blog', '/fr/blog/retry-article']) {
    for (const [mode, status, expectedCalls] of [
      ['recover', 200, 2], ['reset', 200, 2], ['unavailable', 503, 2], ['schema', 503, 1],
    ]) {
      scenario = mode;
      calls = [];
      const response = await fetch(`${base}${path}`);
      const html = await response.text();
      assert.equal(response.status, status, `${path} ${mode}`);
      assert.equal(calls.length, expectedCalls, `${path} ${mode}`);
      assert.match(html, new RegExp(`<html lang="${path.startsWith('/fr/') ? 'fr' : 'en'}"`));
      if (status === 200) assert.match(html, /Retry article/);
    }
    console.log(`PASS ${path} 503/断连恢复、持续故障重试上限、GraphQL 错误边界`);
  }
  scenario = 'ok';
  for (const [query, variables] of [
    ['?category=style&after=cursor-next', { first: 5, after: 'cursor-next', category: 'style' }],
    ['?category=style&before=cursor-prev', { last: 5, before: 'cursor-prev', category: 'style' }],
  ]) {
    calls = [];
    const response = await fetch(`${base}/fr/blog${query}`);
    assert.equal(response.status, 200);
    await response.text();
    assert.deepEqual(calls[0].variables, { ...variables, language: 'fr' });
  }
  scenario = 'translation';
  for (const [path, language, title] of [
    ['/blog', 'en-us', 'Retry article'], ['/fr/blog', 'fr', 'Article traduit'],
  ]) {
    calls = [];
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), new RegExp(title));
    assert.equal(calls[0].variables.language, language);
    assert.match(calls[0].query, /where: \{ language: \$language, status: PUBLISH, hasPassword: false/);
    assert.match(calls[0].query, /categoryName: \$category/);
  }
  for (const [path, destination] of [
    ['/fr/blog/retry-article?cpage=2', '/fr/blog/article-traduit?cpage=2'],
    ['/blog/article-traduit', '/blog/retry-article'],
  ]) {
    const response = await fetch(`${base}${path}`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), destination);
    await response.text();
  }
  const article = await fetch(`${base}/fr/blog/article-traduit`);
  assert.equal(article.status, 200);
  const articleHtml = await article.text();
  assert.match(articleHtml, /Contenu en français/);
  assert.ok(articleHtml.includes(`hreflang="en" href="${base}/blog/retry-article"`));
  const untranslated = await fetch(`${base}/ar/blog/retry-article`);
  assert.equal(untranslated.status, 404);
  await untranslated.text();
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    scenario = 'ok';
    commentMode = 'slow';
    commentCalls = [];
    const start = performance.now();
    const fastArticle = await fetch(`${base}/blog/retry-article`);
    assert.match(await fastArticle.text(), /Test content/);
    assert.ok(performance.now() - start < 1500, '正文响应应独立于慢评论');
    assert.equal(commentCalls.length, 0);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addCookies([{ name: 'wokiee_auth', value: 'test-session', url: base }]);
    const commentPage = await context.newPage();
    await commentPage.route('**/api/account/**', (route) => route.fulfill({ json: {} }));
    await commentPage.route('**/api/cart', (route) => route.fulfill({ json: {} }));
    await commentPage.route('https://**/*', (route) => route.abort());
    const commentErrors = [];
    commentPage.on('pageerror', (error) => commentErrors.push(error.message));
    await commentPage.goto(`${base}/blog/retry-article`, { waitUntil: 'domcontentloaded' });
    assert.equal(await commentPage.locator('.blog-prose').innerText(), 'Test content');
    await commentPage.locator('.blog-comments-loading:visible').waitFor();
    await commentPage.locator('[data-blog-comment-form]').waitFor();
    assert.equal(commentCalls.at(-1).auth, 'test-session');
    assert.equal(await commentPage.locator('.blog-comment strong').innerText(), '<Test reader>');
    assert.equal(await commentPage.locator('.blog-comment strong test').count(), 0);
    const commentResponse = await context.request.get(`${base}/api/blog/comments/1`);
    assert.equal(commentResponse.headers()['cache-control'], 'private, no-store');
    assert.equal((await context.request.get(`${base}/api/blog/comments/invalid`)).status(), 400);
    commentMode = 'error';
    await commentPage.reload({ waitUntil: 'domcontentloaded' });
    await commentPage.getByText('Comments are temporarily unavailable.', { exact: true }).waitFor();
    assert.equal(await commentPage.locator('.blog-prose').innerText(), 'Test content');
    commentMode = 'open';
    await commentPage.getByRole('link', { name: 'Try again', exact: true }).click();
    const commentForm = commentPage.locator('[data-blog-comment-form]');
    await commentForm.waitFor();
    await commentForm.getByLabel('Name', { exact: true }).fill('Test reader');
    await commentForm.getByLabel('Email', { exact: true }).fill('reader@example.test');
    await commentForm.getByLabel('Comment', { exact: true }).fill('New comment');
    await commentPage.route('**/api/blog/comments', (route) => route.fulfill({ status: 502, json: { message: 'Please retry.' } }));
    await commentForm.getByRole('button', { name: 'Post Comment' }).click();
    await commentForm.getByText('Please retry.', { exact: true }).waitFor();
    assert.equal(await commentForm.getByLabel('Comment', { exact: true }).inputValue(), 'New comment');
    await commentPage.unroute('**/api/blog/comments');
    await commentForm.getByRole('button', { name: 'Post Comment' }).click();
    await commentForm.getByText('Your comment has been submitted and is awaiting approval.', { exact: true }).waitFor();
    assert.equal(submissions.at(-1).comment, 'New comment');
    await commentPage.getByRole('link', { name: 'Next comments' }).click();
    await commentPage.getByText('Comment page 2', { exact: true }).waitFor();
    assert.equal(new URL(commentPage.url()).searchParams.get('cpage'), '2');
    assert.equal(await commentPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    commentMode = 'login';
    await commentPage.reload({ waitUntil: 'domcontentloaded' });
    await commentPage.locator('.blog-comment-notice a').getByText('Sign in', { exact: true }).waitFor();
    assert.equal(await commentPage.locator('[data-blog-comment-form]').count(), 0);
    commentMode = 'closed';
    await commentPage.reload({ waitUntil: 'domcontentloaded' });
    await commentPage.getByText('Comments are closed for this article.', { exact: true }).waitFor();
    const noJs = await browser.newContext({ javaScriptEnabled: false });
    const fallback = await noJs.newPage();
    await fallback.goto(`${base}/blog/retry-article`, { waitUntil: 'domcontentloaded' });
    await fallback.getByRole('link', { name: 'View comments' }).click();
    await fallback.getByText('Comments are closed for this article.', { exact: true }).waitFor();
    await noJs.close();
    assert.deepEqual(commentErrors, []);
    await context.close();
    console.log('PASS 慢评论不阻塞正文、骨架、失败重试、分页、提交失败恢复、认证透传、登录及关闭状态、无 JS 回退、手机无溢出');
    scenario = 'translation';
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.route('**/api/**', (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: '{}',
    }));
    await page.goto(`${base}/blog/retry-article?test=wpml#comments`);
    await page.locator('[data-locale-menu="language"]:visible summary').click();
    await Promise.all([
      page.waitForURL(`${base}/fr/blog/article-traduit?test=wpml#comments`),
      page.locator('[data-language="fr"]:visible').click(),
    ]);
    assert.match(await page.locator('.blog-prose').innerText(), /Contenu en français/);
    await page.locator('[data-locale-menu="language"]:visible summary').click();
    await Promise.all([
      page.waitForURL(`${base}/blog/retry-article?test=wpml#comments`),
      page.locator('[data-language="en"]:visible').click(),
    ]);
    assert.match(await page.locator('.blog-article h1').innerText(), /Retry article/);
    console.log('PASS 浏览器语言菜单双向切换译文地址，保留查询参数及锚点');
  } finally {
    await browser.close();
  }
  for (const mode of ['draft', 'protected']) {
    scenario = mode;
    const response = await fetch(`${base}/fr/blog/retry-article`);
    assert.equal(response.status, 404, mode);
    assert.doesNotMatch(await response.text(), /Contenu en français/);
  }
  console.log('PASS WPML 语言参数、法语正文、双向译文 slug 跳转、查询参数及草稿/密码保护');
  scenario = 'missing';
  calls = [];
  const missing = await fetch(`${base}/fr/blog/missing-article`);
  assert.equal(missing.status, 404);
  await missing.text();
  console.log('PASS 分类与前后游标参数保持，缺失文章返回 404');
} finally {
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  backend.closeAllConnections();
  await new Promise((resolve) => backend.close(resolve));
}
