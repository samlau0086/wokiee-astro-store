import type { APIRoute } from 'astro';
import { graphql } from '../../../lib/wordpress';
import { getCountries, getCountryCallingCode } from 'libphonenumber-js';

const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure: import.meta.env.PROD, path: '/' };
const actions = new Set(['session', 'login', 'register', 'logout', 'forgot-password', 'reset-password', 'verify-email', 'profile', 'countries', 'addresses', 'address', 'orders', 'tracking']);
const attempts = new Map<string, { count: number; expires: number }>();
let guestSession: { endpoint: string; expires: number; data: { user: null; registration: boolean } } | undefined;

export const ALL: APIRoute = async ({ request, url, cookies, params, clientAddress }) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'Vary': 'Cookie' };
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
  const action = params.path || '';
  if (!actions.has(action)) return reply({ message: 'Not found.' }, 404);
  if (!['GET', 'POST'].includes(request.method)) return reply({ message: 'Method not allowed.' }, 405);
  if (request.method === 'POST' && request.headers.get('origin') !== url.origin) return reply({ message: 'Invalid request origin.' }, 403);
  if (['login', 'register', 'forgot-password', 'reset-password', 'verify-email', 'tracking'].includes(action)) {
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.expires <= now) attempts.delete(key);
    const key = `${clientAddress}:${action}`;
    const entry = attempts.get(key) || { count: 0, expires: now + 900000 };
    if (++entry.count > 60 || (!attempts.has(key) && attempts.size >= 10000)) return reply({ message: 'Too many attempts. Please try again in 15 minutes.' }, 429);
    attempts.set(key, entry);
  }
  if (Number(request.headers.get('content-length')) > 16000) return reply({ message: 'Request is too large.' }, 413);
  try {
    const endpoint = process.env.WORDPRESS_GRAPHQL_URL || import.meta.env.WORDPRESS_GRAPHQL_URL;
    const target = new URL(endpoint);
    target.pathname = target.pathname.replace(/\/graphql\/?$/, '') + `/wp-json/wokiee/v1/account/${action}`;
    target.search = url.search;
    const auth = cookies.get('wokiee_auth')?.value;
    if (action === 'session' && request.method === 'GET' && !auth
      && guestSession?.endpoint === target.href && guestSession.expires > Date.now()) {
      return reply(guestSession.data);
    }
    // 登录及密码重置忽略旧会话；物流查询携带可选登录身份，游客仍可访问。
    const publicAction = ['login', 'register', 'forgot-password', 'reset-password', 'verify-email'].includes(action);
    const outgoing: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth && !publicAction) outgoing['x-wokiee-auth'] = auth;
    const body = request.method === 'POST' ? await request.text() : undefined;
    if (body && body.length > 16000) return reply({ message: 'Request is too large.' }, 413);
    const response = await fetch(target, { method: request.method, headers: outgoing, body, cache: 'no-store', signal: AbortSignal.timeout(30000) });
    const data = await response.json();
    if (action === 'countries' && data && typeof data === 'object' && !Array.isArray(data)) {
      data.callingCodes = Object.fromEntries(
        getCountries().map((country) => [country, getCountryCallingCode(country)]),
      );
    }
    if (response.status === 401 && !publicAction) {
      cookies.delete('wokiee_auth', { path: '/' });
      cookies.delete('wokiee_session', { path: '/' });
      if (action === 'session') return reply({ user: null });
    }
    if (!response.ok) return reply({ message: response.status < 500 ? data.message : 'Your account is temporarily unavailable. Please try again.' }, response.status);
    if (action === 'session' && request.method === 'GET' && !auth
      && data.user === null && typeof data.registration === 'boolean') {
      guestSession = {
        endpoint: target.href, expires: Date.now() + 30000,
        data: { user: null, registration: data.registration },
      };
    }
    if (data.credential) {
      cookies.set('wokiee_auth', data.credential, { ...cookieOptions, maxAge: data.maxAge });
      delete data.credential;
      delete data.maxAge;
      // WooGraphQL 原生处理游客购物车迁移。必须在新身份下完成首次会话请求。
      try {
        await graphql('query AccountCart { cart { contents { itemCount } } }', {}, cookies);
      } catch (error) {
        console.error('Account cart synchronization failed', error);
        data.cartWarning = 'Signed in. Your cart could not be refreshed. Please reload before checkout.';
      }
    }
    if (action === 'logout') {
      cookies.delete('wokiee_auth', { path: '/' });
      cookies.delete('wokiee_session', { path: '/' });
    }
    return reply(data);
  } catch (error) {
    console.error('Account request failed', error);
    return reply({ message: 'Your account is temporarily unavailable. Please try again.' }, 502);
  }
};
