import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const address = {
  first_name: 'Payment', last_name: 'Tester', email: 'payment@example.test',
  address_1: '123 Main Street', city: 'New York', country: 'US', state: 'NY', postcode: '10001',
};
const methods = {
  ppcp: { title: 'PayPal', description: '', intent: 'capture' },
  ppcp_card: { title: 'Credit or debit card', description: '', intent: 'capture' },
  ppcp_googlepay: { title: 'Google Pay', description: '', intent: 'capture' },
  ppcp_applepay: { title: 'Apple Pay', description: '', intent: 'capture' },
};
const cart = {
  items: [{ key: 'test-item', name: 'Test product', quantity: 1, prices: { price: '2500' } }],
  items_count: 1, needs_shipping: false, needs_payment: true, shipping_rates: [],
  billing_address: address, shipping_address: address, payment_methods: [...Object.keys(methods), 'cod'],
  totals: { currency_code: 'USD', currency_minor_unit: 2, total_price: '2500', total_items: '2500' },
  extensions: { wokiee_paypal: { client_id: 'mock-client', currency: 'USD', country: 'US', environment: 'sandbox', methods } },
};
const sdkMock = `
const namespace = document.currentScript.dataset.namespace;
window[namespace] = {
  FUNDING: { PAYPAL: 'paypal' },
  Buttons(options = {}) {
    window.paypalButtonStyle = options.style;
    return {
      isEligible: () => true,
      async render(host) {
        const wrapper = document.createElement('div');
        wrapper.style.height = '64px';
        const button = document.createElement('button');
        button.textContent = 'Mock PayPal';
        button.style.height = '48px';
        button.onclick = async () => {
          try { await options.onApprove({ orderID: await options.createOrder() }); }
          catch { options.onError(); }
        };
        wrapper.append(button);
        host.append(wrapper);
      }
    };
  },
  CardFields(options = {}) {
    window.cardFieldStyle = options.style;
    const fields = {
      isEligible: () => true,
      async submit() {
        if (window.cardError) throw new Error('Invalid card');
        await options.onApprove({ orderID: await options.createOrder() });
      },
    };
    for (const name of ['NameField', 'NumberField', 'ExpiryField', 'CVVField']) {
      fields[name] = () => ({ async render(host) {
        const wrapper = document.createElement('div');
        wrapper.style.height = '48px';
        const frame = document.createElement('iframe');
        frame.title = name;
        frame.style.cssText = 'width:100%;height:100%;border:0';
        const inputStyle = Object.entries(options.style.input).map(([key, value]) => key + ':' + value).join(';');
        const bodyStyle = Object.entries(options.style.body || {}).map(([key, value]) => key + ':' + value).join(';');
        frame.srcdoc = '<style>body{margin:0;padding:6px;overflow:hidden;display:flex;' + bodyStyle + '}input{box-sizing:border-box;width:100%;' + inputStyle + '}</style><input placeholder="Secure card field">';
        wrapper.append(frame);
        host.append(wrapper);
        await new Promise(resolve => frame.onload = resolve);
      } });
    }
    return fields;
  },
  Googlepay: () => ({
    config: async () => ({ isEligible: !!window.mockWallets, allowedPaymentMethods: [{ type: 'CARD' }], merchantInfo: {} }),
    confirmOrder: async () => ({ status: 'PAYER_ACTION_REQUIRED' }),
    initiatePayerAction: async () => { window.google3ds = true; },
  }),
  Applepay: () => ({
    config: async () => ({ isEligible: !!window.mockWallets, supportedNetworks: ['visa'], merchantCapabilities: ['supports3DS'] }),
    validateMerchant: async () => ({ merchantSession: {} }),
    confirmOrder: async () => ({ approveApplePayPayment: { status: 'APPROVED' } }),
  }),
};`;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [1440, 1024, 768, 390, 320]) {
    for (const method of Object.keys(methods)) {
      const context = await browser.newContext({ baseURL, viewport: { width, height: 950 } });
      await context.addInitScript(() => {
        localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now()));
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const requests = [];
      if (['ppcp_googlepay', 'ppcp_applepay'].includes(method)) {
        await context.addInitScript(() => {
          window.mockWallets = true;
          window.ApplePaySession = class {
            static STATUS_SUCCESS = 1;
            static STATUS_FAILURE = 0;
            static canMakePayments() { return true; }
            constructor(version, options) { window.appleAmount = options.total.amount; }
            begin() { this.onvalidatemerchant({ validationURL: 'https://apple.test/session' }); }
            completeMerchantValidation() { this.onpaymentauthorized({ payment: { token: {}, billingContact: {} } }); }
            completePayment(status) { window.appleStatus = status; }
          };
        });
      }
      await context.route('https://www.paypal.com/sdk/js?**', (route) => route.fulfill({ contentType: 'text/javascript', body: sdkMock }));
      await context.route('https://pay.google.com/gp/p/js/pay.js', (route) => route.fulfill({
        contentType: 'text/javascript',
        body: `window.google = { payments: { api: { PaymentsClient: class {
          async isReadyToPay() { return { result: true }; }
          createButton(options) { const button = document.createElement('button'); button.textContent = 'Mock Google Pay'; button.onclick = options.onClick; return button; }
          async loadPaymentData(options) { window.googleAmount = options.transactionInfo.totalPrice; return { paymentMethodData: {} }; }
        } } } };`,
      }));
      await context.route('https://applepay.cdn-apple.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
      await context.route('**/api/account/session', (route) => route.fulfill({ json: { user: null } }));
      await context.route('**/api/account/countries', (route) => route.fulfill({ json: { countries: { US: 'United States' }, states: { US: { NY: 'New York' } } } }));
      await context.route('**/api/checkout', async (route) => {
        const data = route.request().postDataJSON();
        if (data) requests.push(data);
        if (data?.action === 'paypalCreateOrder') {
          assert.equal(data.payment_method, method);
          assert.equal(data.expected_total, '2500');
          await route.fulfill({ json: { ...cart, extensions: { wokiee_paypal: { ...cart.extensions.wokiee_paypal, order_id: 'MOCKPAYPALORDER123' } } } });
        } else if (data?.action === 'placeOrder') {
          assert.deepEqual(data.payment_data, [{ key: `${method}_paypal_order_id`, value: 'MOCKPAYPALORDER123' }]);
          assert.equal(JSON.stringify(data).includes('card_number'), false);
          await route.fulfill({ json: { order_number: '1001', status: 'processing', payment_result: { payment_status: 'success' } } });
        } else {
          await route.fulfill({ json: data ? cart : { billing_address: address, shipping_address: address, __experimentalCart: cart } });
        }
      });
      await page.goto('/checkout');
      await page.locator('[data-checkout-content]').waitFor({ state: 'visible' });
      await page.locator('[data-next-step]').click();
      await page.locator('[data-delivery-form] button[type="submit"]').click();
      await page.locator('[data-checkout-panel="2"]').waitFor({ state: 'visible' });
      assert.equal(new URL(page.url()).searchParams.get('step'), 'payment');
      const paymentOption = page.locator(`[name="payment_method"][value="${method}"]`).locator('xpath=..');
      assert.equal(await paymentOption.locator('.checkout-payment-icon').count(), 1);
      const expectedIcon = method === 'ppcp' ? '/images/payment-methods/paypal.svg' :
        method === 'ppcp_card' ? null :
        method === 'ppcp_googlepay' ? '/images/payment-methods/google-pay.svg' :
        '/images/payment-methods/apple-pay.svg';
      if (expectedIcon) {
        const iconImage = paymentOption.locator('.checkout-payment-icon img');
        await iconImage.waitFor({ state: 'visible' });
        assert.equal(await iconImage.evaluate((image) => image.complete && image.naturalWidth > 0), true);
        assert.ok((await iconImage.getAttribute('src')).endsWith(expectedIcon));
      } else {
        assert.equal(await paymentOption.locator('.checkout-payment-icon svg').count(), 1);
      }
      await page.reload();
      await page.locator('[data-checkout-panel="2"]').waitFor({ state: 'visible' });
      assert.equal(new URL(page.url()).searchParams.get('step'), 'payment');
      await page.locator(`[name="payment_method"][value="${method}"]`).check();
      if (['ppcp', 'ppcp_card'].includes(method)) {
        assert.equal(await page.locator('[value="ppcp_googlepay"]').count(), 0);
        assert.equal(await page.locator('[value="ppcp_applepay"]').count(), 0);
      }
      await page.locator('[data-payment-form] button[type="submit"]').click();
      await page.goBack();
      await page.locator('[data-checkout-panel="2"]').waitFor({ state: 'visible' });
      await page.goForward();
      await page.locator('[data-checkout-panel="3"]').waitFor({ state: 'visible' });
      assert.equal(new URL(page.url()).searchParams.get('step'), 'review');
      assert.equal(await page.locator('[data-place-order]').isHidden(), true);
      const providerContainer = page.locator('[data-provider-payment]');
      assert.equal(await providerContainer.evaluate((container) => getComputedStyle(container).overflow), 'visible');
      if (method === 'ppcp_card') {
        await page.getByRole('button', { name: 'Pay now', exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.cardFieldStyle.input['line-height']), '24px');
        assert.equal(await page.evaluate(() => window.cardFieldStyle.input.padding), '11px 12px');
        assert.equal(await page.evaluate(() => window.cardFieldStyle.body.padding), '0');
        assert.equal(await page.locator('[data-provider-payment] iframe').count(), 4);
        const cardFields = page.locator('.checkout-paypal-field > div');
        for (const field of await cardFields.all()) {
          assert.equal((await field.boundingBox()).height, 48);
          assert.equal(await field.locator('iframe').evaluate((frame) => frame.getBoundingClientRect().height), 48);
        }
        for (const frame of page.frames().filter((frame) => frame.url() === 'about:srcdoc')) {
          assert.equal(await frame.locator('input').evaluate((input) => {
            const bounds = input.getBoundingClientRect();
            return bounds.top >= 0 && bounds.bottom <= innerHeight;
          }), true);
        }
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await page.screenshot({ path: `.astro/checkout-card-${width}.png`, fullPage: true });
        const paymentBox = await page.locator('[data-provider-payment]').boundingBox();
        const summaryBox = await page.locator('.checkout-review-order').boundingBox();
        if (width > 760) assert.ok(paymentBox.x + paymentBox.width <= summaryBox.x);
        else assert.ok(paymentBox.y + paymentBox.height <= summaryBox.y);
        await page.evaluate(() => { window.cardError = true; });
        await page.getByRole('button', { name: 'Pay now', exact: true }).click();
        await page.locator('[data-checkout-status][data-error="true"]').waitFor();
        assert.equal(requests.some((request) => request.action === 'placeOrder'), false);
        await page.evaluate(() => { window.cardError = false; });
      } else if (method === 'ppcp') {
        const paypalButton = providerContainer.getByRole('button', { name: 'Mock PayPal' });
        await paypalButton.waitFor();
        assert.equal(await page.evaluate(() => window.paypalButtonStyle.height), 48);
        assert.equal((await paypalButton.boundingBox()).height, 48);
        assert.equal(await providerContainer.locator('.checkout-paypal-buttons > div').evaluate((wrapper) => wrapper.getBoundingClientRect().height), 64);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (method === 'ppcp_card') {
        await page.reload();
        await page.locator('[data-checkout-panel="2"]').waitFor({ state: 'visible' });
        assert.equal(new URL(page.url()).searchParams.get('step'), 'payment');
        assert.equal(requests.some((request) => request.action === 'placeOrder'), false);
        await page.locator(`[name="payment_method"][value="${method}"]`).check();
        await page.locator('[data-payment-form] button[type="submit"]').click();
        await page.getByRole('button', { name: 'Pay now', exact: true }).waitFor();
      }
      if (method === 'ppcp_applepay') await page.locator('apple-pay-button').click();
      else await page.getByRole('button', { name: { ppcp: 'Mock PayPal', ppcp_card: 'Pay now', ppcp_googlepay: 'Mock Google Pay' }[method], exact: true }).click();
      await page.locator('[data-checkout-panel="4"]').waitFor({ state: 'visible' });
      if (method === 'ppcp_googlepay') {
        assert.equal(await page.evaluate(() => window.googleAmount), '25.00');
        assert.equal(await page.evaluate(() => window.google3ds), true);
      }
      if (method === 'ppcp_applepay') {
        assert.equal(await page.evaluate(() => window.appleAmount), '25.00');
        assert.equal(await page.evaluate(() => window.appleStatus), 1);
      }
      assert.equal(requests.filter((request) => request.action === 'placeOrder').length, 1);
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`PASS ${width}px ${method} 托管组件、授权后提交、失败重试、钱包资格过滤`);
    }
  }
} finally { await browser.close(); }
