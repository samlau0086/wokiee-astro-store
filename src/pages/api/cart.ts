import type { APIRoute } from 'astro';
import { cartFields, graphql } from '../../lib/wordpress';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
const readCart = (cookies: Parameters<typeof graphql>[2]) =>
  graphql(`query Cart { cart { ${cartFields} } }`, {}, cookies);

export const GET: APIRoute = async ({ cookies }) => {
  try {
    return new Response(JSON.stringify(await readCart(cookies)), { headers });
  } catch (error) {
    console.error(error);
    return new Response(JSON.stringify({ error: 'Could not load your cart. Please try again.' }), { status: 502, headers });
  }
};

export const POST: APIRoute = async ({ request, cookies, url }) => {
  if (request.headers.get('origin') !== url.origin) {
    return new Response(JSON.stringify({ error: 'Invalid request origin.' }), { status: 403, headers });
  }
  try {
    const input = await request.json();
    const quantity = Number(input.quantity);
    switch (input.action) {
      case 'add':
        if (!Number.isSafeInteger(input.productId) || input.productId <= 0 ||
            !Number.isSafeInteger(quantity) || quantity < 1 ||
            (input.variationId != null && (!Number.isSafeInteger(input.variationId) || input.variationId <= 0))) {
          throw new Error('Invalid product or quantity.');
        }
        await graphql(`mutation Add($input: AddToCartInput!) {
          addToCart(input: $input) { cartItem { key } }
        }`, { input: {
          productId: input.productId, quantity, variationId: input.variationId,
          variation: Array.isArray(input.variation) ? input.variation.map((attribute: { attributeName: string; attributeValue: string }) => ({
            attributeName: String(attribute.attributeName), attributeValue: String(attribute.attributeValue),
          })) : undefined,
        } }, cookies);
        break;
      case 'update':
        if (typeof input.key !== 'string' || !input.key ||
            !Number.isSafeInteger(quantity) || quantity < 0) throw new Error('Invalid cart quantity.');
        await graphql(`mutation Update($input: UpdateItemQuantitiesInput!) {
          updateItemQuantities(input: $input) { cart { total } }
        }`, { input: { items: [{ key: input.key, quantity }] } }, cookies);
        break;
      case 'coupon':
        if (typeof input.code !== 'string' || !input.code.trim()) throw new Error('Enter a coupon code.');
        await graphql(`mutation Coupon($input: ApplyCouponInput!) {
          applyCoupon(input: $input) { cart { total } }
        }`, { input: { code: input.code.trim() } }, cookies);
        break;
      case 'removeCoupon':
        if (typeof input.code !== 'string' || !input.code.trim()) throw new Error('Invalid coupon code.');
        await graphql(`mutation RemoveCoupon($input: RemoveCouponsInput!) {
          removeCoupons(input: $input) { cart { total } }
        }`, { input: { codes: [input.code] } }, cookies);
        break;
      case 'checkout': {
        const data = await graphql<{ customer: { checkoutUrl: string }; cart: { contents: { itemCount: number } } }>(
          'query Checkout { customer { checkoutUrl } cart { contents { itemCount } } }', {}, cookies,
        );
        if (!data.cart.contents.itemCount) throw new Error('Your cart is empty.');
        if (!data.customer.checkoutUrl) throw new Error('Checkout is unavailable.');
        return new Response(JSON.stringify({ checkoutUrl: data.customer.checkoutUrl }), { headers });
      }
      default:
        throw new Error('Unsupported cart action.');
    }
    return new Response(JSON.stringify(await readCart(cookies)), { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Cart action failed.';
    return new Response(JSON.stringify({ error: message }), { status: 400, headers });
  }
};
