import type { APIRoute } from 'astro';
import { blogRestUrl } from '../../../lib/blog';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
export const POST: APIRoute = async ({ request, url, cookies }) => {
  if (request.headers.get('origin') !== url.origin) {
    return new Response(JSON.stringify({ message: 'Invalid request origin.' }), { status: 403, headers });
  }
  let input;
  try { input = await request.json(); }
  catch { return new Response(JSON.stringify({ message: 'Invalid request.' }), { status: 400, headers }); }
  if (!Number.isSafeInteger(input?.postId) || input.postId <= 0 ||
    typeof input.name !== 'string' || !input.name.trim() || input.name.length > 100 ||
    typeof input.email !== 'string' || input.email.length > 254 ||
    typeof input.comment !== 'string' || !input.comment.trim() || input.comment.length > 10000) {
    return new Response(JSON.stringify({ message: 'Please check your name, email and comment.' }), { status: 400, headers });
  }
  try {
    const outgoing: Record<string, string> = { 'Content-Type': 'application/json' };
    const auth = cookies.get('wokiee_auth')?.value;
    if (auth) outgoing['x-wokiee-auth'] = auth;
    const response = await fetch(blogRestUrl(`${input.postId}/comments`), {
      method: 'POST', headers: outgoing,
      body: JSON.stringify({ name: input.name, email: input.email, comment: input.comment }),
      signal: AbortSignal.timeout(20000), cache: 'no-store',
    });
    const data = await response.json();
    return new Response(JSON.stringify(response.ok ? { success: true } : {
      message: response.status < 500 ? data.message : 'Could not post your comment. Please try again.',
    }), { status: response.status, headers });
  } catch (error) {
    console.error('Blog comment failed', error);
    return new Response(JSON.stringify({ message: 'Could not post your comment. Please try again.' }), { status: 502, headers });
  }
};
