import type { APIRoute } from 'astro';
import { getProduct } from '../../lib/wordpress';
import { catalogCardData } from '../../lib/catalog-card';
import { getRequestLocale } from '../../lib/i18n';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };

export const GET: APIRoute = async ({ url, cookies, locals }) => {
  const slug = url.searchParams.get('slug') || '';
  if (!slug || slug.length > 200) return new Response(JSON.stringify({ error: 'Invalid product.' }), { status: 400, headers });
  try {
    const { product, storefrontCurrency } = await getProduct(slug, getRequestLocale(url, cookies, locals));
    return new Response(JSON.stringify(product ? catalogCardData(product, storefrontCurrency) : null), {
      status: product ? 200 : 404, headers,
    });
  } catch (error) {
    console.error(error);
    return new Response(JSON.stringify({ error: 'Could not refresh this product. Please try again.' }), { status: 502, headers });
  }
};
