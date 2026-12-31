import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mock } from 'node:test';
import { requestGraphql } from '../src/lib/graphql-request.ts';

let mode = '';
let calls = 0;
const backend = createServer(async (request, response) => {
  for await (const chunk of request) { /* 消耗本次测试请求体。 */ }
  calls++;
  if (mode === 'timeout' || (mode === 'timeout-recover' && calls === 1)) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (mode === 'reset' && calls === 1) return request.socket.destroy();
  if (mode === 'unavailable' || (mode === 'recover' && calls === 1)) {
    response.writeHead(503);
    return response.end('Unavailable');
  }
  if (mode === 'bad-request') {
    response.writeHead(400);
    return response.end('Bad request');
  }
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(mode === 'graphql-error' ? { errors: [{ message: 'Invalid query' }] } : { data: { ok: true } }));
});
backend.listen(0, '127.0.0.1');
await once(backend, 'listening');
const endpoint = `http://127.0.0.1:${backend.address().port}/graphql`;
const headers = { 'Content-Type': 'application/json' };
try {
  for (mode of ['reset', 'recover']) {
    calls = 0;
    const { result } = await requestGraphql(endpoint, headers, '{"query":"query Catalog { ok }"}', true);
    assert.equal(result.data.ok, true);
    assert.equal(calls, 2);
    console.log(`PASS ${mode} 公开查询自动恢复`);
  }
  for (const [scenario, retry, expected] of [['unavailable', true, 2], ['bad-request', true, 1], ['unavailable', false, 1], ['reset', false, 1]]) {
    mode = scenario;
    calls = 0;
    await assert.rejects(requestGraphql(endpoint, headers, '{}', retry));
    assert.equal(calls, expected);
    console.log(`PASS ${scenario} retry=${retry} 请求次数 ${expected}`);
  }
  mode = 'graphql-error';
  calls = 0;
  const { result } = await requestGraphql(endpoint, headers, '{}', true);
  assert.ok(result.errors);
  assert.equal(calls, 1);
  console.log('PASS GraphQL 业务错误不触发网络重试');
  const originalTimeout = AbortSignal.timeout;
  mock.method(AbortSignal, 'timeout', () => originalTimeout(80));
  mode = 'timeout-recover';
  calls = 0;
  assert.equal((await requestGraphql(endpoint, headers, '{}', true)).result.data.ok, true);
  assert.equal(calls, 2);
  console.log('PASS 超时后公开查询重试一次并恢复');
  mode = 'timeout';
  calls = 0;
  await assert.rejects(requestGraphql(endpoint, headers, '{}', true), { name: 'TimeoutError' });
  assert.equal(calls, 2);
  console.log('PASS 持续超时限制为两次请求');
} finally {
  mock.restoreAll();
  backend.closeAllConnections();
  await new Promise((resolve) => backend.close(resolve));
}
