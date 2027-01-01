import type { APIRoute } from 'astro';
import { graphql } from '../../lib/wordpress';

const headers = {
  'Content-Type': 'application/json',
  'Cache-Control': 'private, no-store',
  Vary: 'Cookie',
};
const tokenCookie = 'wokiee_checkout_token';
const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: import.meta.env.PROD,
  path: '/',
  maxAge: 60 * 60 * 48,
};

interface CheckoutResponse {
  order_id?: number;
  order_number?: string;
  status?: string;
  payment_result?: {
    payment_status?: string;
    redirect_url?: string;
  } | null;
  __experimentalCart?: {
    items_count?: number;
    payment_methods?: string[];
    totals?: { total_price?: string };
  } | null;
  [key: string]: unknown;
}

function apiUrl(path: string) {
  const endpoint = process.env.WORDPRESS_GRAPHQL_URL || import.meta.env.WORDPRESS_GRAPHQL_URL;
  if (!endpoint) throw new Error('Configure WORDPRESS_GRAPHQL_URL.');
  const target = new URL(endpoint);
  target.pathname = `${target.pathname.replace(/\/graphql\/?$/, '').replace(/\/$/, '')}/wp-json/wc/store/v1/${path}`;
  target.search = '';
  return target;
}

async function getToken(cookies: Parameters<typeof graphql>[2], refresh = false) {
  const savedToken = cookies?.get(tokenCookie)?.value;
  if (savedToken && !refresh) return savedToken;
  const data = await graphql<{ storefrontCheckoutCartToken?: string }>(
    'query CheckoutSession { cart { contents { itemCount } } storefrontCheckoutCartToken }',
    {},
    cookies,
  );
  if (!data.storefrontCheckoutCartToken) throw new Error('Could not initialize checkout.');
  cookies?.set(tokenCookie, data.storefrontCheckoutCartToken, cookieOptions);
  return data.storefrontCheckoutCartToken;
}

async function storeRequest(
  path: string,
  token: string,
  method = 'GET',
  body?: unknown,
  auth?: string,
) {
  const response = await fetch(apiUrl(path), {
    method,
    headers: {
      'Cart-Token': token,
      'X-Wokiee-Storefront': '1',
      ...(auth ? { 'x-wokiee-auth': auth } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(method === 'POST' && ['checkout', 'cart/extensions'].includes(path) ? 60000 : 20000),
  });
  const data = await response.json().catch(() => ({}));
  const nextToken = response.headers.get('Cart-Token');
  if (!response.ok) {
    const message = typeof data.message === 'string' ? data.message : 'Checkout is temporarily unavailable.';
    throw new Error(message);
  }
  return { data, token: nextToken || token };
}

function cleanAddress(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Enter your delivery details.');
  const allowedFields = [
    'first_name', 'last_name', 'company', 'address_1', 'address_2',
    'city', 'state', 'postcode', 'country', 'email', 'phone',
  ];
  const address: Record<string, string> = {};
  for (const field of allowedFields) {
    const fieldValue = (value as Record<string, unknown>)[field];
    if (fieldValue !== undefined) {
      if (typeof fieldValue !== 'string' || fieldValue.length > 200) throw new Error('One of the address fields is too long.');
      address[field] = fieldValue.trim();
    }
  }
  return address;
}

function cleanShippingAddress(value: unknown) {
  const address = cleanAddress(value);
  delete address.email;
  return address;
}

function cleanPaymentData(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 30) throw new Error('Invalid payment details.');
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invalid payment details.');
    const key = (entry as Record<string, unknown>).key;
    const data = (entry as Record<string, unknown>).value;
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(key) ||
        (typeof data !== 'string' && typeof data !== 'boolean') ||
        (typeof data === 'string' && data.length > 4000)) throw new Error('Invalid payment details.');
    return { key, value: data };
  });
}

export const GET: APIRoute = async ({ cookies }) => {
  try {
    const token = await getToken(cookies, true);
    const result = await storeRequest('checkout', token, 'GET', undefined, cookies.get('wokiee_auth')?.value);
    cookies.set(tokenCookie, result.token, cookieOptions);
    return new Response(JSON.stringify(result.data), { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load checkout.';
    return new Response(JSON.stringify({ error: message }), { status: 502, headers });
  }
};

export const POST: APIRoute = async ({ request, cookies, url }) => {
  if (request.headers.get('origin') !== url.origin) {
    return new Response(JSON.stringify({ error: 'Invalid request origin.' }), { status: 403, headers });
  }
  if (Number(request.headers.get('content-length')) > 24000) {
    return new Response(JSON.stringify({ error: 'Request is too large.' }), { status: 413, headers });
  }
  try {
    const input = await request.json();
    const token = await getToken(cookies);
    const auth = cookies.get('wokiee_auth')?.value;
    let result: { data: unknown; token: string };
    if (input.action === 'paypalCreateOrder') {
      if (!['ppcp', 'ppcp_card', 'ppcp_googlepay', 'ppcp_applepay'].includes(input.payment_method) ||
          typeof input.expected_total !== 'string' || !/^\d{1,20}$/.test(input.expected_total)) {
        throw new Error('Choose an available PayPal payment method and review your total.');
      }
      result = await storeRequest('cart/extensions', token, 'POST', {
        namespace: 'wokiee_paypal',
        data: { payment_method: input.payment_method, expected_total: input.expected_total },
      }, auth);
    } else if (input.action === 'applyCoupon' || input.action === 'removeCoupon') {
      if (typeof input.code !== 'string' || !input.code.trim() || input.code.length > 200) {
        throw new Error('Enter a valid coupon code.');
      }
      const path = input.action === 'applyCoupon' ? 'cart/apply-coupon' : 'cart/remove-coupon';
      result = await storeRequest(path, token, 'POST', { code: input.code.trim() }, auth);
    } else if (input.action === 'updateCustomer') {
      result = await storeRequest('cart/update-customer', token, 'POST', {
        billing_address: cleanAddress(input.billing_address),
        shipping_address: cleanShippingAddress(input.shipping_address),
      }, auth);
    } else if (input.action === 'selectShippingRate') {
      if (typeof input.rate_id !== 'string' || input.rate_id.length > 160 ||
          (typeof input.package_id !== 'string' && typeof input.package_id !== 'number')) {
        throw new Error('Choose an available delivery method.');
      }
      result = await storeRequest('cart/select-shipping-rate', token, 'POST', {
        package_id: input.package_id,
        rate_id: input.rate_id,
      }, auth);
    } else if (input.action === 'placeOrder') {
      const current = await storeRequest('checkout', token, 'GET', undefined, auth);
      const checkout = current.data as CheckoutResponse;
      const cart = checkout.__experimentalCart;
      const paymentMethod = input.payment_method;
      if (!cart?.items_count) throw new Error('Your cart is empty.');
      if (typeof paymentMethod !== 'string' || !cart.payment_methods?.includes(paymentMethod)) {
        throw new Error('Choose an available payment method.');
      }
      if (typeof input.expected_total !== 'string' || !/^\d{1,20}$/.test(input.expected_total)) {
        throw new Error('Review the order total before placing your order.');
      }
      result = await storeRequest('checkout', current.token, 'POST', {
        billing_address: cleanAddress(input.billing_address),
        shipping_address: cleanShippingAddress(input.shipping_address),
        payment_method: paymentMethod,
        payment_data: cleanPaymentData(input.payment_data),
        expected_total: input.expected_total,
        customer_note: typeof input.customer_note === 'string' ? input.customer_note.slice(0, 500) : '',
      }, auth);
      const completed = result.data as CheckoutResponse;
      const redirectUrl = completed.payment_result?.redirect_url;
      if (redirectUrl) {
        const target = new URL(redirectUrl, apiUrl('checkout'));
        if (target.origin === apiUrl('checkout').origin && /\/order-received(?:\/|$)/.test(target.pathname)) {
          completed.payment_result = { ...completed.payment_result, redirect_url: undefined };
        }
      }
      if (completed.payment_result) result.data = completed;
    } else {
      throw new Error('Unsupported checkout action.');
    }
    cookies.set(tokenCookie, result.token, cookieOptions);
    return new Response(JSON.stringify(result.data), { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Checkout could not be completed.';
    return new Response(JSON.stringify({ error: message }), { status: 400, headers });
  }
};
