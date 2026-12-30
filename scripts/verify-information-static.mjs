import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const pages = ['about-us', 'contact-us', 'request-return', 'shipping-returns', 'payment', 'warranty', 'privacy-policy', 'terms-and-conditions', 'cookies-policy'];
let backendRequests = 0;
const backend = createServer((request, response) => {
  backendRequests++;
  response.writeHead(503, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ message: 'Backend unavailable for static-page verification.' }));
});
backend.listen(0, '127.0.0.1');
await once(backend, 'listening');
const backendPort = backend.address().port;
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = spawn(process.execPath, ['dist/server/entry.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), WORDPRESS_GRAPHQL_URL: `http://127.0.0.1:${backendPort}/graphql` },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
server.stdout.on('data', (chunk) => { output += chunk; });
server.stderr.on('data', (chunk) => { output += chunk; });
const base = `http://127.0.0.1:${port}`;
try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(output);
    try {
      const response = await fetch(`${base}/privacy-policy`);
      ready = response.ok;
      if (ready) break;
    } catch { /* 等待临时生产服务监听端口。 */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);
  for (const slug of pages) {
    const html = await readFile(`dist/client/${slug}/index.html`, 'utf8');
    assert.match(html, /<h1>/);
    assert.match(html, /class="information-hero"/);
    assert.match(html, /\/images\/information-hero.webp/);
    assert.match(html, /name="description"/);
    const response = await fetch(`${base}/${slug}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), html);
    console.log(`PASS 静态 HTML 与生产响应一致 /${slug}`);
    if (slug === 'contact-us' || slug === 'request-return') {
      for (const id of [1, 2, 3, 4, 5]) assert.ok(html.includes(`id="contact-${id}"`));
      assert.ok(html.includes('id="contact-form"'));
      if (slug === 'request-return') {
        assert.ok(html.includes('id="contact-6"'));
        assert.ok(html.includes('data-endpoint="/api/returns"'));
      }
    }
  }
  assert.equal(backendRequests, 0, '信息页文档请求应完全独立于 WordPress');
  assert.equal((await fetch(`${base}/information-missing-test`)).status, 404);
  console.log('PASS WordPress 不可用时九页均正常响应，页面文档触发后台请求数为 0');
} finally {
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  await new Promise((resolve) => backend.close(resolve));
}
