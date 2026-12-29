import type { APIRoute } from 'astro';
import { randomBytes } from 'node:crypto';

export const ALL: APIRoute = async ({ request, url, cookies, params }) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
  if (!['GET', 'POST'].includes(request.method) || (request.method === 'POST' && request.headers.get('origin') !== url.origin)) {
    return new Response(JSON.stringify({ message: 'Invalid request.' }), { status: 403, headers });
  }
  const path = params.path || '';
  if (path && !/^\d+\/vote$/.test(path)) return new Response(null, { status: 404 });
  let voter = cookies.get('review_voter')?.value;
  if (!voter || !/^[a-f0-9]{64}$/.test(voter)) {
    voter = randomBytes(32).toString('hex');
    cookies.set('review_voter', voter, { httpOnly: true, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: 60 * 60 * 24 * 365 });
  }
  try {
    const endpoint = process.env.WORDPRESS_GRAPHQL_URL || import.meta.env.WORDPRESS_GRAPHQL_URL;
    if (!endpoint) throw new Error('WordPress endpoint is not configured.');
    const target = new URL(endpoint);
    target.pathname = target.pathname.replace(/\/graphql\/?$/, '') + `/wp-json/wokiee/v1/reviews${path ? `/${path}` : ''}`;
    target.search = url.search;
    const outgoingHeaders: Record<string, string> = { 'x-wokiee-voter': voter };
    const contentType = request.headers.get('content-type');
    if (contentType) outgoingHeaders['content-type'] = contentType;
    const response = await fetch(target, {
      method: request.method,
      headers: outgoingHeaders,
      body: request.method === 'POST' ? await request.arrayBuffer() : undefined,
      signal: AbortSignal.timeout(30000),
      cache: 'no-store',
    });
    const data = await response.json();
    return new Response(JSON.stringify(response.ok ? data : { message: response.status < 500 ? data.message : 'Reviews are temporarily unavailable.' }), { status: response.status, headers });
  } catch (error) {
    console.error('Review request failed', error);
    return new Response(JSON.stringify({ message: 'Reviews are temporarily unavailable.' }), { status: 502, headers });
  }
};
