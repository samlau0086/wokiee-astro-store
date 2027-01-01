import type { APIRoute } from 'astro';
import { createContext } from 'astro/middleware';
import { cartFields, graphql } from '../../lib/wordpress';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
const shippingProgressFields = 'threshold amount qualified';
const emptyCarts = new Map<string, { expires: number; data: CartResponse }>();
interface CartResponse {
  cart: {
    contents: { itemCount: number; nodes?: unknown[] };
    appliedCoupons?: { code: string }[];
  };
  storefrontShippingProgress?: { threshold: number; amount: number; qualified: boolean } | null;
}
interface CartMutationResponse extends CartResponse {
  addToCart?: { cart: CartResponse['cart'] };
  updateItemQuantities?: { cart: CartResponse['cart'] };
  applyCoupon?: { cart: CartResponse['cart'] };
  removeCoupons?: { cart: CartResponse['cart'] };
}

const readCart = async (cookies: Parameters<typeof graphql>[2]) => {
  const query = `query Cart { cart { ${cartFields} } storefrontShippingProgress { ${shippingProgressFields} } }`;
  const data = await graphql<CartResponse>(query, {}, cookies);
  if (data.cart.contents.itemCount === 0 && data.cart.appliedCoupons?.length) {
    await graphql(`mutation RemoveCoupon($input: RemoveCouponsInput!) {
      removeCoupons(input: $input) { cart { total } }
    }`, { input: { codes: data.cart.appliedCoupons.map((coupon) => coupon.code) } }, cookies);
    return graphql<CartResponse>(query, {}, cookies);
  }
  return data;
};

export const GET: APIRoute = async ({ cookies, request }) => {
  try {
    if (!cookies.get('wokiee_auth')?.value && !cookies.get('wokiee_session')?.value) {
      const key = JSON.stringify([
        process.env.WORDPRESS_GRAPHQL_URL || import.meta.env.WORDPRESS_GRAPHQL_URL,
        cookies.get('wp-wpml_current_language')?.value || '',
        cookies.get('wcml_client_currency')?.value || '',
      ]);
      const cached = emptyCarts.get(key);
      if (cached && cached.expires > Date.now()) {
        return new Response(JSON.stringify(cached.data), { headers });
      }
      // 空购物车无需创建浏览器会话，首次加购时再由 WooGraphQL 签发。
      const temporaryCookies = createContext({ request, defaultLocale: 'en' }).cookies;
      const data = await readCart(temporaryCookies);
      if (data.cart.contents.itemCount === 0 && data.cart.contents.nodes?.length === 0
        && !data.cart.appliedCoupons?.length && !data.storefrontShippingProgress) {
        for (const [entryKey, entry] of emptyCarts) {
          if (entry.expires <= Date.now()) emptyCarts.delete(entryKey);
        }
        if (emptyCarts.size >= 64) emptyCarts.delete(emptyCarts.keys().next().value!);
        emptyCarts.set(key, { expires: Date.now() + 30000, data });
      } else {
        cookies.merge(temporaryCookies);
      }
      return new Response(JSON.stringify(data), { headers });
    }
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
    let data: CartMutationResponse;
    switch (input.action) {
      case 'add':
        if (!Number.isSafeInteger(input.productId) || input.productId <= 0 ||
            !Number.isSafeInteger(quantity) || quantity < 1 ||
            (input.variationId != null && (!Number.isSafeInteger(input.variationId) || input.variationId <= 0))) {
          throw new Error('Invalid product or quantity.');
        }
        data = await graphql<CartMutationResponse>(`mutation Add($input: AddToCartInput!) {
          addToCart(input: $input) { cart { ${cartFields} } }
          storefrontShippingProgress { ${shippingProgressFields} }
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
        data = await graphql<CartMutationResponse>(`mutation Update($input: UpdateItemQuantitiesInput!) {
          updateItemQuantities(input: $input) { cart { ${cartFields} } }
          storefrontShippingProgress { ${shippingProgressFields} }
        }`, { input: { items: [{ key: input.key, quantity }] } }, cookies);
        break;
      case 'coupon':
        if (typeof input.code !== 'string' || !input.code.trim()) throw new Error('Enter a coupon code.');
        data = await graphql<CartMutationResponse>(`mutation Coupon($input: ApplyCouponInput!) {
          applyCoupon(input: $input) { cart { ${cartFields} } }
          storefrontShippingProgress { ${shippingProgressFields} }
        }`, { input: { code: input.code.trim() } }, cookies);
        break;
      case 'removeCoupon':
        if (typeof input.code !== 'string' || !input.code.trim()) throw new Error('Invalid coupon code.');
        data = await graphql<CartMutationResponse>(`mutation RemoveCoupon($input: RemoveCouponsInput!) {
          removeCoupons(input: $input) { cart { ${cartFields} } }
          storefrontShippingProgress { ${shippingProgressFields} }
        }`, { input: { codes: [input.code] } }, cookies);
        break;
      case 'checkout': {
        const checkoutData = await graphql<{ cart: { contents: { itemCount: number } } }>(
          'query Checkout { cart { contents { itemCount } } }', {}, cookies,
        );
        if (!checkoutData.cart.contents.itemCount) throw new Error('Your cart is empty.');
        return new Response(JSON.stringify({ checkoutUrl: '/checkout?step=delivery' }), { headers });
      }
      default:
        throw new Error('Unsupported cart action.');
    }
    const cart = data.addToCart?.cart || data.updateItemQuantities?.cart
      || data.applyCoupon?.cart || data.removeCoupons?.cart;
    if (!cart) throw new Error('WordPress returned no updated cart.');
    if (cart.contents.itemCount === 0 && cart.appliedCoupons?.length) {
      return new Response(JSON.stringify(await readCart(cookies)), { headers });
    }
    return new Response(JSON.stringify({ cart, storefrontShippingProgress: data.storefrontShippingProgress }), { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Cart action failed.';
    return new Response(JSON.stringify({ error: message }), { status: 400, headers });
  }
};
