import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const { PHP_BINARY: php, PHP_CONFIG: ini } = process.env;
assert.ok(php && ini && process.env.WORDPRESS_PATH, '请配置 PHP_BINARY、PHP_CONFIG 和 WORDPRESS_PATH');
const tag = randomUUID();
function fixture(action) {
  const output = execFileSync(php, ['-c', ini, '-d', 'mysqli.default_port=10034', '-d', 'display_errors=stderr', '-d', 'display_startup_errors=0', 'scripts/blog-fixtures.php', action, tag], {
    encoding: 'utf8', env: process.env,
  });
  return JSON.parse(output.trim());
}
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 } });
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
let data;
try {
  const listResponse = await page.goto('/blog');
  assert.equal(listResponse.status(), 200);
  assert.equal(await page.locator('.blog-post-row').count(), 5);
  const firstSlugs = await page.locator('.blog-post-row h2 a').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  await page.locator('.blog-pagination a[rel="next"]').click();
  assert.equal(await page.locator('.blog-post-row').count() > 0, true);
  const secondSlugs = await page.locator('.blog-post-row h2 a').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  assert.equal(firstSlugs.some((slug) => secondSlugs.includes(slug)), false);
  await page.locator('.blog-pagination a[rel="prev"]').click();
  assert.deepEqual(await page.locator('.blog-post-row h2 a').evaluateAll((links) => links.map((link) => link.getAttribute('href'))), firstSlugs);
  await page.goto('/blog?category=style');
  assert.equal(await page.locator('.blog-post-row').count(), 2);
  await page.locator('.blog-post-row').first().getByRole('link', { name: /^Read article:/ }).click();
  await page.locator('.blog-article h1').waitFor();
  await page.getByRole('link', { name: 'Back to Blog', exact: true }).click();
  assert.equal(new URL(page.url()).pathname, '/blog');
  await page.goto('/blog?category=does-not-exist-123');
  await page.getByText('No posts found.', { exact: true }).waitFor();
  assert.equal((await page.goto('/blog/article-does-not-exist-123')).status(), 404);
  console.log('PASS WordPress 文章列表、前后分页、分类、详情与返回、空结果、404');

  for (const width of [1440, 1044, 820, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const [name, path] of [['list', '/blog'], ['article', '/blog/sample-everyday-cotton']]) {
      assert.equal((await page.goto(path)).status(), 200);
      await page.evaluate(() => document.querySelector('astro-dev-toolbar')?.remove());
      for (const image of await page.locator('main img').all()) {
        await image.scrollIntoViewIfNeeded();
        await image.evaluate((node) => node.decode());
        assert.equal(await image.evaluate((node) => node.naturalWidth > 0), true);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: `.astro/blog-${name}-${width}.png`, fullPage: true });
    }
  }
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.locator('[data-blog-share-status]').filter({ hasText: 'Link copied.' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${baseURL}/blog/sample-everyday-cotton`);
  console.log('PASS 六种屏宽、图片加载、无横向溢出、分享复制链接');

  data = fixture('create');
  for (const kind of ['draft', 'protected']) {
    assert.equal((await page.goto(`/blog/${data[kind].slug}`)).status(), 404);
  }
  await page.goto(`/blog/${data.closed.slug}`);
  await page.getByText('Comments are closed for this article.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-blog-comment-form]').count(), 0);
  await page.goto(`/blog/${data.public.slug}`);
  const form = page.locator('[data-blog-comment-form]');
  await form.getByLabel('Name', { exact: true }).fill("Blog Tester's Name");
  await form.getByLabel('Email', { exact: true }).fill(`wokiee-blog-test-${tag}@example.test`);
  const message = `It's a test of WordPress comments, with "quotes" and 中文. ${tag}`;
  await form.getByLabel('Comment', { exact: true }).fill(message);
  await page.route('**/api/blog/comments', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fulfill({ status: 502, json: { message: 'Comment test failed. Please retry.' } });
  });
  await form.getByRole('button', { name: 'Post Comment' }).click();
  await form.locator('[data-blog-submit-skeleton]:visible').waitFor();
  await form.getByText('Comment test failed. Please retry.', { exact: true }).waitFor();
  assert.equal(await form.getByLabel('Comment', { exact: true }).inputValue(), message);
  await page.unroute('**/api/blog/comments');
  const submission = page.waitForResponse((response) => response.url().endsWith('/api/blog/comments'));
  await form.getByRole('button', { name: 'Post Comment' }).click();
  const submitted = await submission;
  assert.equal(submitted.status(), 201, await submitted.text());
  await form.getByText('Your comment has been submitted and is awaiting approval.', { exact: true }).waitFor();
  assert.equal(await form.getByLabel('Comment', { exact: true }).inputValue(), '');
  const pending = fixture('inspect');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].status, '0');
  assert.equal(pending[0].content, message);
  assert.equal(pending[0].name, "Blog Tester's Name");
  await page.reload();
  assert.equal(await page.locator('.blog-comment').count(), 0);
  const body = { postId: data.public.id, name: 'Blog Tester', email: `wokiee-blog-test-${tag}@example.test`, comment: `${message} again` };
  const request = (input, origin = baseURL) => context.request.post('/api/blog/comments', { data: input, headers: { Origin: origin } });
  assert.equal((await request(body)).status(), 429);
  assert.equal((await request(body, 'https://invalid.example')).status(), 403);
  assert.equal((await request({ ...body, email: 'invalid-email' })).status(), 400);
  assert.equal((await request({ ...body, postId: data.draft.id })).status(), 404);
  assert.equal((await request({ ...body, postId: data.protected.id })).status(), 404);
  assert.equal((await request({ ...body, postId: data.closed.id })).status(), 403);
  assert.equal((await request({ ...body, comment: ' ' })).status(), 400);
  fixture('approve');
  await page.reload();
  await page.locator('.blog-comment-content').filter({ hasText: message }).waitFor();
  assert.equal(await page.locator('.blog-comments-count').innerText(), '1 comment');
  assert.equal((await page.locator('main').innerText()).includes(body.email), false);
  assert.deepEqual(errors, []);
  console.log('PASS 真实评论提交与后台待审核、审核后显示、引号与中文、失败恢复骨架、限流及输入验证、草稿与密码保护、关闭评论、无客户端异常');
} finally {
  await browser.close();
  fixture('cleanup');
}
