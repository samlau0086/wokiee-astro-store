import type { APIRoute } from 'astro';
import { graphql } from '../../lib/wordpress';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
const reply = (message: string, status = 200) => new Response(JSON.stringify({ message }), { status, headers });

export const POST: APIRoute = async ({ request, url }) => {
  if (request.headers.get('origin') !== url.origin) return reply('Invalid request origin.', 403);
  if (Number(request.headers.get('content-length')) > 4096) return reply('Invalid request.', 413);
  let input;
  try { input = await request.json(); }
  catch { return reply('Invalid request.', 400); }
  const email = typeof input?.email === 'string' ? input.email.trim() : '';
  if (input?.website !== '' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return reply('Please enter a valid email address.', 400);
  }
  try {
    const { storefrontNewsletterForm: form } = await graphql<{
      storefrontNewsletterForm: { databaseId: number } | null;
    }>('query NewsletterForm { storefrontNewsletterForm { databaseId } }');
    if (!form) return reply('Subscriptions are temporarily unavailable. Please try again.', 503);
    const result = await graphql<{
      submitGfForm: { errors: { message: string }[] | null; confirmation: { type: string } | null };
    }>(`mutation NewsletterSubscription($input: SubmitGfFormInput!) {
      submitGfForm(input: $input) { errors { message } confirmation { type } }
    }`, { input: { id: String(form.databaseId), fieldValues: [{ id: 1, emailValues: { value: email } }] } });
    if (result.submitGfForm.errors?.length) return reply('Please check your email address. It may already be subscribed.', 400);
    if (!result.submitGfForm.confirmation) throw new Error('Newsletter confirmation missing.');
    return reply('Thanks for subscribing');
  } catch (error) {
    console.error('Newsletter submission failed', error);
    return reply('Could not confirm your subscription. Please try again.', 502);
  }
};
