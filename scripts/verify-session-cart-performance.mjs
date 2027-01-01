import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';

let sessionCalls = 0;
let cartCalls = 0;
let failSession = false;
let failCart = false;
let registration = true;
let nextToken = 0;
const carts = new Map();
const makeCart = (quantity = 0) => ({
  total: `$${quantity * 37}.00`, subtotal: `$${quantity * 37}.00`,
  discountTotal: '$0.00', shippingTotal: '$0.00', totalTax: '$0.00',
  appliedCoupons: [],
  contents: {
    itemCount: quantity,
    nodes: quantity ? [{ key: 'test-item', quantity, total: `$${quantity * 37}.00` }] : [],
  },
});
const backend = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.url.startsWith('/wp-json/wokiee/v1/account/session')) {
    sessionCalls++;
    if (failSession || request.headers['x-wokiee-auth'] === 'expired') {
      response.writeHead(failSession ? 503 : 401);
      response.end(JSON.stringify({ message: '测试会话错误' }));
      return;
    }
    response.end(JSON.stringify({
      user: request.headers['x-wokiee-auth'] ? { id: 1, email: 'customer@example.test' } : null,
      registration,
    }));
    return;
  }
  cartCalls++;
  if (failCart) {
    response.writeHead(503);
    response.end('{}');
    return;
  }
  let body = '';
  for await (const chunk of request) body += chunk;
  const { query, variables } = JSON.parse(body);
  const token = request.headers['woocommerce-session']?.replace(/^Session /, '') || `test-${++nextToken}`;
  response.setHeader('woocommerce-session', token);
  let quantity = carts.get(token) || 0;
  if (query.includes('mutation Add')) {
    quantity += variables.input.quantity;
    carts.set(token, quantity);
  }
  const cart = makeCart(quantity);
  response.end(JSON.stringify({
    data: {
      ...(query.includes('mutation Add') ? { addToCart: { cart } } : { cart }),
      storefrontShippingProgress: null,
      context: request.headers.cookie || '',
    },
  }));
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
    WORDPRESS_GRAPHQL_URL: `http://127.0.0.1:${backend.address().port}/graphql`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
server.stdout.on('data', (chunk) => { output += chunk; });
server.stderr.on('data', (chunk) => { output += chunk; });
const baseURL = `http://127.0.0.1:${port}`;
const get = async (path, cookie = '', expectedStatus = 200) => {
  const response = await fetch(`${baseURL}${path}`, { headers: { Cookie: cookie } });
  assert.equal(response.status, expectedStatus);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  return { response, data: await response.json() };
};
try {
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(`${baseURL}/api/account/unknown`)).status === 404) break; } catch {}
    if (attempt >= 100 || server.exitCode !== null) throw new Error(`服务启动失败\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await get('/api/account/session');
  await get('/api/account/session');
  assert.equal(sessionCalls, 1, '游客会话应复用');
  const member = await get('/api/account/session', 'wokiee_auth=member');
  assert.equal(member.data.user.id, 1);
  await get('/api/account/session', 'wokiee_auth=member');
  assert.equal(sessionCalls, 3, '账户凭据必须逐次回源');
  const expired = await get('/api/account/session', 'wokiee_auth=expired');
  assert.equal(expired.data.user, null);
  assert.match(expired.response.headers.get('set-cookie'), /wokiee_auth=/);
  assert.equal(sessionCalls, 4, '过期凭据必须经过后台校验');

  const empty = await get('/api/cart');
  assert.equal(empty.response.headers.get('set-cookie'), null, '空车不得签发共享会话');
  assert.equal(empty.data.cart.contents.itemCount, 0);
  await get('/api/cart');
  assert.equal(cartCalls, 1, '无凭据空车应复用');
  const french = await get('/api/cart', 'wp-wpml_current_language=fr; wcml_client_currency=EUR');
  assert.match(french.data.context, /wp-wpml_current_language=fr/);
  assert.match(french.data.context, /wcml_client_currency=EUR/);
  await get('/api/cart', 'wp-wpml_current_language=fr; wcml_client_currency=USD');
  assert.equal(cartCalls, 3, '语言及币种应隔离');
  await get('/api/cart', 'wokiee_auth=member');
  await get('/api/cart', 'wokiee_auth=member');
  await get('/api/cart', 'wokiee_session=existing');
  await get('/api/cart', 'wokiee_session=existing');
  assert.equal(cartCalls, 7, '已有账户及购物车必须逐次回源');
  const added = await fetch(`${baseURL}/api/cart`, {
    method: 'POST',
    headers: { Origin: baseURL, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add', productId: 1, quantity: 1 }),
  });
  assert.equal(added.status, 200);
  const cookie = added.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^wokiee_session=/);
  assert.equal((await added.json()).cart.contents.itemCount, 1);
  assert.equal((await get('/api/cart', cookie)).data.cart.contents.itemCount, 1);
  assert.equal((await get('/api/cart')).data.cart.contents.itemCount, 0, '游客之间必须隔离');

  failCart = true;
  await get('/api/cart', 'wp-wpml_current_language=de', 502);
  failCart = false;
  await get('/api/cart', 'wp-wpml_current_language=de');
  failSession = true;
  await get('/api/account/session?probe=error', '', 503);
  failSession = false;
  await get('/api/account/session?probe=error');
  console.log('通过游客复用、身份实时校验、过期清理、语言币种隔离、首次加购、会话保持与错误恢复验证。');

  const beforeCart = cartCalls;
  const beforeSession = sessionCalls;
  registration = false;
  console.log('等待 31 秒验证缓存到期后的真实回源与注册开关更新。');
  await new Promise((resolve) => setTimeout(resolve, 31000));
  assert.equal((await get('/api/account/session?probe=error')).data.registration, false);
  await get('/api/cart');
  assert.equal(cartCalls, beforeCart + 1);
  assert.equal(sessionCalls, beforeSession + 1);
  console.log('通过 30 秒有效期与后台注册开关更新验证。');
} finally {
  server.kill();
  if (server.exitCode === null) await once(server, 'exit');
  backend.closeAllConnections();
  await new Promise((resolve) => backend.close(resolve));
}
