import type { APIRoute } from 'astro';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };

export const POST: APIRoute = async ({ request, url }) => {
  if (request.headers.get('origin') !== url.origin) {
    return new Response(JSON.stringify({ error: 'Invalid request origin.' }), { status: 403, headers });
  }
  try {
    const input = await request.json();
    const endpoint = process.env.WORDPRESS_GRAPHQL_URL || import.meta.env.WORDPRESS_GRAPHQL_URL;
    if (!endpoint) throw new Error('WordPress endpoint is not configured.');
    const restUrl = new URL(endpoint);
    restUrl.pathname = restUrl.pathname.replace(/\/graphql\/?$/, '') + '/wp-json/wokiee/v1/questions';
    restUrl.search = '';
    const response = await fetch(restUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20000),
    });
    if (response.ok) return new Response(JSON.stringify({ success: true }), { status: 201, headers });
    const message = response.status === 429
      ? 'Please wait a minute before sending another question.'
      : response.status === 400
        ? 'Please check your details and try again.'
        : 'Unable to send your question. Please try again.';
    return new Response(JSON.stringify({ error: message }), { status: response.status < 500 ? response.status : 502, headers });
  } catch (error) {
    console.error('Product question request failed', error);
    return new Response(JSON.stringify({ error: 'Unable to send your question. Please try again.' }), { status: 502, headers });
  }
};
