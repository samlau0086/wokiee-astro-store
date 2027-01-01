import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const errors = [];
const countries = {
  countries: {
    US: 'United States', FR: 'France', CN: 'China', IS: 'Iceland',
    NO: 'Norway', DE: 'Germany', AF: 'Afghanistan', CA: 'Canada',
  },
  states: { US: { CA: 'California', NY: 'New York' }, FR: {}, CN: { GD: 'Guangdong / 广东' } },
  callingCodes: { US: '1', FR: '33', CN: '86', IS: '354', NO: '47', DE: '49', AF: '93', CA: '1' },
};
const item = {
  key: 'test-item-key',
  name: 'Everyday Canvas Backpack',
  quantity: 2,
  images: [{ src: 'https://store.local/wp-content/uploads/backpack.jpg', alt: 'Canvas backpack' }],
  prices: { price: '4850' },
  variation: { attributes: [{ name: 'Color', value: 'Black' }] },
};
const cart = {
  items: [item],
  items_count: 2,
  needs_shipping: true,
  needs_payment: true,
  has_calculated_shipping: false,
  billing_address: { country: 'US', email: '', phone: '' },
  shipping_address: { country: 'US' },
  shipping_rates: [],
  payment_methods: ['bacs', 'cod'],
  totals: {
    currency_code: 'USD',
    currency_minor_unit: 2,
    total_items: '9700',
    total_discount: '0',
    total_shipping: '0',
    total_tax: '0',
    total_price: '9700',
  },
};
const checkout = {
  order_id: 0,
  order_number: '0',
  payment_method: 'bacs',
  billing_address: cart.billing_address,
  shipping_address: cart.shipping_address,
  __experimentalCart: structuredClone(cart),
};
const shippingRates = [{
  package_id: 0,
  name: 'Shipment',
  shipping_rates: [
    { rate_id: 'flat_rate:1', name: 'Standard delivery', price: '0', selected: false },
    { rate_id: 'flat_rate:2', name: 'Express delivery', price: '3500', selected: false },
  ],
}];

async function chooseAddressOption(page, field, query, code) {
  const search = page.locator(`#address-${field}-search`);
  await search.fill(query);
  const option = page.locator(`#address-${field}-search-options [data-value="${code}"]`);
  if (page.viewportSize().width < 600) await option.tap();
  else await option.click();
}

try {
  for (const { width, signedIn } of [
    { width: 1440, signedIn: false },
    { width: 390, signedIn: false },
    { width: 320, signedIn: false },
    { width: 390, signedIn: true },
  ]) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 960 },
      ignoreHTTPSErrors: true,
      hasTouch: width < 600,
    });
    await context.addInitScript(() => {
      sessionStorage.setItem('cart-order-note', 'Leave the package by the side door.');
      localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now()));
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    let liveCart = structuredClone(cart);
    let noShippingRates = false;
    let paidShippingOnly = false;
    const storedAddress = {
      id: 'stored-shipping', label: 'Home', first_name: 'Stored', last_name: 'Customer',
      address_1: '8 Saved Street', address_2: '', company: '', country: 'US', state: 'NY',
      city: 'New York', postcode: '10001', phone: '555-0199',
    };
    let addressBook = { version: 1, addresses: [storedAddress], shipping: storedAddress.id, billing: storedAddress.id };
    let addressWrites = 0;
    let releaseInitialCheckout;
    const initialCheckoutGate = new Promise((resolve) => { releaseInitialCheckout = resolve; });
    await context.route('**/api/checkout', async (route) => {
      if (route.request().method() === 'GET') {
        await initialCheckoutGate;
        await route.fulfill({ json: { ...checkout, __experimentalCart: structuredClone(liveCart) } });
        return;
      }
      const body = route.request().postDataJSON();
      if (body.action === 'applyCoupon' || body.action === 'removeCoupon') {
        if (body.code === 'invalid') {
          await route.fulfill({ status: 400, json: { error: 'Your current cart hasn&#039;t met the conditions set for this coupon.' } });
          return;
        }
        const applied = body.action === 'applyCoupon';
        liveCart = {
          ...liveCart,
          coupons: applied ? [{ code: body.code }] : [],
          totals: { ...liveCart.totals, total_discount: applied ? '1000' : '0', total_price: applied ? '8700' : '9700' },
        };
        await route.fulfill({ json: structuredClone(liveCart) });
        return;
      }
      if (body.action === 'updateCustomer') {
        await new Promise((resolve) => setTimeout(resolve, 500));
        liveCart = {
          ...liveCart,
          ...body,
          has_calculated_shipping: true,
          shipping_rates: noShippingRates ? [] : shippingRates.map((shippingPackage) => ({
            ...shippingPackage,
            shipping_rates: shippingPackage.shipping_rates.map((rate) => ({
              ...rate,
              price: paidShippingOnly && rate.price === '0' ? '2000' : rate.price,
            })),
          })),
          extensions: { wokiee_shipping_progress: { threshold: 100, amount: 97, qualified: false } },
        };
        await route.fulfill({ json: structuredClone(liveCart) });
        return;
      }
      if (body.action === 'selectShippingRate') {
        const shippingPrice = shippingRates[0].shipping_rates.find((rate) => rate.rate_id === body.rate_id).price;
        liveCart = {
          ...liveCart,
          totals: { ...liveCart.totals, total_shipping: shippingPrice, total_price: String(9700 + Number(shippingPrice)) },
          shipping_rates: shippingRates.map((shippingPackage) => ({
            ...shippingPackage,
            shipping_rates: shippingPackage.shipping_rates.map((rate) => ({
              ...rate,
              selected: rate.rate_id === body.rate_id,
            })),
          })),
        };
        await route.fulfill({ json: structuredClone(liveCart) });
        return;
      }
      if (body.action === 'placeOrder') {
        await new Promise((resolve) => setTimeout(resolve, 500));
        assert.equal(body.payment_method, 'bacs');
        assert.equal(body.expected_total, '9700');
        assert.equal(body.billing_address.email, 'shopper@example.net');
        assert.equal(body.customer_note, 'Leave the package by the side door.');
        await route.fulfill({
          json: {
            order_number: '1042',
            status: 'processing',
            payment_result: { payment_status: 'success', redirect_url: null },
          },
        });
        return;
      }
      await route.fulfill({ status: 400, json: { error: 'Unexpected checkout action.' } });
    });
    await context.route('**/api/account/**', async (route) => {
      const action = new URL(route.request().url()).pathname.split('/').at(-1);
      if (action === 'addresses') {
        assert.equal(signedIn, true, 'Guests must not request the account address book');
        await route.fulfill({ json: addressBook });
        return;
      }
      if (action === 'address') {
        assert.equal(signedIn, true);
        const body = route.request().postDataJSON();
        assert.equal(body.version, addressBook.version);
        assert.equal(body.operation, 'save');
        const saved = { ...body, id: body.id || `saved-${++addressWrites}` };
        addressBook = {
          version: addressBook.version + 1,
          addresses: [...addressBook.addresses.filter((address) => address.id !== saved.id), saved],
          shipping: body.default_shipping ? saved.id : addressBook.shipping,
          billing: body.default_billing ? saved.id : addressBook.billing,
        };
        await route.fulfill({ json: addressBook });
        return;
      }
      await route.fulfill({
        json: action === 'countries' ? countries : {
          user: signedIn ? { id: 42, email: 'shopper@example.net' } : null, registration: true,
        },
      });
    });
    await context.route('**/api/cart', async (route) => {
      await route.fulfill({
        json: {
          cart: {
            total: '$97.00',
            subtotal: '$97.00',
            discountTotal: '$0.00',
            appliedCoupons: [],
            contents: { itemCount: 2, nodes: [] },
          },
        },
      });
    });
    await context.route('**/backpack.jpg', async (route) => {
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#d7dde7"/><path d="M34 47h52v54H34zM43 47V36a17 17 0 0 1 34 0v11" fill="#223d68" stroke="#17253e" stroke-width="5"/></svg>',
      });
    });

    const directDelivery = width === 320;
    await page.goto(directDelivery ? '/checkout?step=delivery' : '/checkout');
    await page.addStyleTag({ content: 'astro-dev-toolbar { display: none !important; }' });
    await page.locator(`[data-checkout-skeleton="${directDelivery ? 1 : 0}"]`).waitFor({ state: 'visible' });
    const loadingBox = await page.locator('[data-checkout-loading]').boundingBox();
    const loadingStatus = page.locator('[data-checkout-status]');
    assert.equal(await loadingStatus.evaluate((node) => getComputedStyle(node).display), 'flex');
    assert.equal(await loadingStatus.evaluate((node) => getComputedStyle(node, '::before').width), '16px');
    for (const reducedMotion of ['no-preference', 'reduce']) {
      await page.emulateMedia({ reducedMotion });
      const rotation = await loadingStatus.evaluate(async (node) => {
        const before = getComputedStyle(node, '::before').transform;
        await new Promise((resolve) => setTimeout(resolve, 180));
        const after = getComputedStyle(node, '::before');
        return { before, after: after.transform, animation: after.animationName };
      });
      assert.equal(rotation.animation, 'checkout-status-spin');
      assert.notEqual(rotation.before, rotation.after, `${reducedMotion} 模式下加载指示器应持续旋转`);
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.screenshot({ path: `.astro/checkout-${width}-loading.png`, fullPage: true });
    releaseInitialCheckout();
    if (directDelivery) {
      await page.locator('[data-checkout-panel="1"]').waitFor({ state: 'visible' });
      assert.equal(new URL(page.url()).searchParams.get('step'), 'delivery');
      await page.getByRole('button', { name: 'Back to cart' }).click();
    }
    await page.locator('[data-checkout-panel="0"]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-checkout-coupon]').isVisible(), true);
    await page.locator('.checkout-coupon summary').click();
    await page.locator('#checkout-coupon-code').fill('save10');
    await page.locator('[data-coupon-checkout-form] button').click();
    await page.getByText('Coupon applied.').waitFor();
    assert.match(await page.locator('[data-checkout-total]').textContent(), /87\.00/);
    await page.getByRole('button', { name: 'Remove coupon save10' }).click();
    await page.getByText('Coupon removed.').waitFor();
    await page.locator('.checkout-coupon summary').click();
    assert.equal(new URL(page.url()).searchParams.get('step'), 'cart');
    assert.equal(await page.locator('[data-checkout-loading]').isVisible(), false);
    assert.equal(await page.locator('.checkout-item').count(), 1);
    assert.equal(await page.locator('[data-checkout-shipping-row]').isVisible(), true);
    assert.equal(await page.locator('[data-checkout-shipping-row] dt').innerText(), 'Shipping');
    assert.match(await page.locator('[data-checkout-shipping]').innerText(), /^(?:US)?\$0\.00$/);
    const firstStepActions = page.locator('[data-checkout-panel="0"] .checkout-actions');
    const checkMobileLayout = async (step) => {
      assert.equal(await page.locator(`[data-checkout-panel="${step}"] .checkout-panel-heading .checkout-eyebrow`).isVisible(), width > 767);
      if (width > 767) return;
      assert.equal(await page.locator('.checkout-page > .site-breadcrumb').isVisible(), false);
      assert.equal(await page.locator('.checkout-heading').isVisible(), false);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const steps = page.locator('.checkout-steps');
      const actions = page.locator(`[data-checkout-panel="${step}"] .checkout-actions`);
      const headerBox = await page.locator('header').first().boundingBox();
      const stepsBox = await steps.boundingBox();
      const actionsBox = await actions.boundingBox();
      assert.equal(await steps.evaluate((node) => getComputedStyle(node).position), 'sticky');
      assert.equal(await actions.evaluate((node) => getComputedStyle(node).position), 'fixed');
      assert.ok(headerBox && stepsBox && Math.abs(stepsBox.y - (headerBox.y + headerBox.height)) <= 1);
      assert.ok(actionsBox && Math.abs(actionsBox.y + actionsBox.height - 960) <= 1);
    };
    await checkMobileLayout(0);
    const cartPanelBox = await page.locator('[data-checkout-panel="0"]').boundingBox();
    assert.equal(loadingBox.x, cartPanelBox.x, '加载态与内容左边界一致');
    assert.equal(loadingBox.width, cartPanelBox.width, '加载态与内容宽度一致');
    const continueButton = firstStepActions.locator('[data-next-step]');
    const returnToCart = firstStepActions.getByRole('link', { name: 'Return to cart' });
    assert.equal(await returnToCart.getAttribute('href'), '/cart');
    assert.ok(await returnToCart.evaluate((link, button) => (
      link.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING
    ), await continueButton.elementHandle()));
    assert.ok(await returnToCart.evaluate((link) => link.classList.contains('checkout-button-secondary')));
    assert.match(await returnToCart.textContent(), /^\s*←\s*Return to cart\s*$/);
    const returnBox = await returnToCart.boundingBox();
    const continueBox = await continueButton.boundingBox();
    if (width > 767) assert.ok(returnBox.x < continueBox.x);
    else assert.ok(continueBox.y < returnBox.y);
    await mkdir('.astro', { recursive: true });
    await page.screenshot({ path: `.astro/checkout-${width}-cart.png`, fullPage: true });
    await page.locator('[data-next-step]').click();
    await page.locator('[data-checkout-panel="1"]').waitFor({ state: 'visible' });
    await checkMobileLayout(1);
    await page.locator('.checkout-coupon summary').click();
    const couponInput = page.locator('#checkout-coupon-code');
    await couponInput.fill('invalid');
    await page.locator('[data-coupon-checkout-form] button').click();
    await page.getByText("Your current cart hasn't met the conditions set for this coupon.").waitFor();
    assert.equal(await page.locator('[data-coupon-feedback]').getAttribute('data-error'), 'true');
    assert.equal(await page.locator('[data-checkout-status]').textContent(), '');
    await couponInput.fill('save10');
    await page.locator('[data-coupon-checkout-form] button').click();
    await page.getByText('Coupon applied.').waitFor();
    assert.match(await page.locator('[data-checkout-discount]').textContent(), /10\.00/);
    await page.getByRole('button', { name: 'Remove coupon save10' }).click();
    await page.getByText('Coupon removed.').waitFor();
    assert.match(await page.locator('[data-checkout-total]').textContent(), /97\.00/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const deliveryPanelBox = await page.locator('[data-checkout-panel="1"]').boundingBox();
    if (width > 760) {
      assert.equal(deliveryPanelBox.x, cartPanelBox.x);
      assert.equal(deliveryPanelBox.width, cartPanelBox.width);
    }
    assert.equal(new URL(page.url()).searchParams.get('step'), 'delivery');
    await page.goBack();
    await page.locator('[data-checkout-panel="0"]').waitFor({ state: 'visible' });
    assert.equal(new URL(page.url()).searchParams.get('step'), 'cart');
    await page.goForward();
    await page.locator('[data-checkout-panel="1"]').waitFor({ state: 'visible' });
    const delivery = page.locator('[data-delivery-form]');
    const emailInput = delivery.locator('[name="email"]');
    const editEmail = async (value) => {
      if (!await emailInput.isVisible()) await delivery.locator('[data-email-edit]').click();
      await emailInput.fill(value);
      await delivery.locator('[data-email-save]').click();
    };
    assert.equal(await delivery.locator('[data-email-display]').isVisible(), signedIn);
    assert.equal(await emailInput.isVisible(), !signedIn);
    if (signedIn) {
      assert.equal(await delivery.locator('[data-email-value]').innerText(), 'shopper@example.net');
      await delivery.locator('[data-email-edit]').click();
    } else {
      assert.equal(await emailInput.inputValue(), '');
      assert.equal(await delivery.locator('[data-email-save]').isVisible(), true);
      assert.equal(await delivery.locator('[data-email-cancel]').isVisible(), false);
      await page.screenshot({ path: `.astro/checkout-${width}-email-empty.png`, fullPage: true });
    }
    assert.equal(await emailInput.isVisible(), true);
    await emailInput.fill('invalid-email');
    await delivery.locator('[data-email-save]').click();
    assert.equal(await emailInput.evaluate((input) => input.checkValidity()), false);
    assert.equal(await delivery.locator('[data-email-editor]').isVisible(), true);
    assert.equal(await delivery.locator('[data-email-cancel]').isVisible(), signedIn);
    await editEmail('shopper@example.net');
    assert.equal(await emailInput.isVisible(), false);
    assert.equal(await delivery.locator('[data-email-value]').innerText(), 'shopper@example.net');
    await delivery.locator('[data-email-edit]').click();
    assert.equal(await delivery.locator('[data-email-cancel]').isVisible(), true);
    await emailInput.fill('cancelled@example.net');
    await delivery.locator('[data-email-cancel]').click();
    assert.equal(await emailInput.isVisible(), false);
    assert.equal(await emailInput.inputValue(), 'shopper@example.net');
    assert.equal(await delivery.locator('[data-email-value]').innerText(), 'shopper@example.net');
    if (signedIn) {
      assert.equal(await delivery.locator('[name="first_name"]').inputValue(), 'Stored');
      assert.equal(await delivery.locator('[name="state"]').inputValue(), 'NY');
      assert.equal(await emailInput.inputValue(), 'shopper@example.net');
      assert.equal(await delivery.locator('[name="phone"]').inputValue(), '555-0199');
      await delivery.locator('[data-address-edit]').first().click();
    }
    const fieldBoxes = {};
    for (const field of ['postcode', 'company', 'first_name', 'last_name']) {
      fieldBoxes[field] = await delivery.locator(`[name="${field}"]`).boundingBox();
    }
    assert.ok(fieldBoxes.postcode.y < fieldBoxes.first_name.y);
    assert.ok(fieldBoxes.company.y < fieldBoxes.first_name.y);
    if (width > 480) {
      assert.equal(fieldBoxes.postcode.y, fieldBoxes.company.y);
      assert.equal(fieldBoxes.first_name.y, fieldBoxes.last_name.y);
      assert.ok(fieldBoxes.postcode.x < fieldBoxes.company.x);
    } else {
      assert.ok(fieldBoxes.postcode.y < fieldBoxes.company.y);
      assert.ok(fieldBoxes.first_name.y < fieldBoxes.last_name.y);
    }
    const countrySearch = delivery.locator('#address-country-search');
    const requiredMark = (field) => delivery.locator(field).evaluate((input) => {
      const caption = input.closest('.checkout-field').querySelector(':scope > span:first-child');
      return getComputedStyle(caption, '::after').content.startsWith('" *"');
    });
    for (const field of ['email', 'phone', 'postcode', 'first_name', 'last_name', 'address_1', 'city']) {
      assert.equal(await requiredMark(`[name="${field}"]`), true, `${field} should show a required mark`);
    }
    assert.equal(await requiredMark('#address-country-search'), true);
    assert.equal(await requiredMark('#address-state-search'), true);
    for (const field of ['company', 'address_2']) {
      assert.equal(await requiredMark(`[name="${field}"]`), false, `${field} should have no required mark`);
    }
    const expectedCountryOrder = ['US', 'CA', 'FR', 'DE', 'AF', 'CN', 'IS', 'NO'];
    for (const field of ['country', 'billing_country', 'phone_country']) {
      assert.deepEqual(await delivery.locator(`select[name="${field}"] option`).evaluateAll((options) => (
        options.map((option) => option.value).filter(Boolean)
      )), expectedCountryOrder);
    }
    await countrySearch.click();
    assert.deepEqual(await delivery.locator('#address-country-search-options [role="option"]').evaluateAll((options) => (
      options.map((option) => option.dataset.value)
    )), expectedCountryOrder);
    await page.screenshot({ path: `.astro/checkout-${width}-country-options.png`, fullPage: true });
    await countrySearch.press('Escape');
    await countrySearch.fill('no-such-country');
    await delivery.locator('.address-select-empty:visible').waitFor();
    await countrySearch.press('Escape');
    await chooseAddressOption(page, 'country', 'France', 'FR');
    assert.equal(await delivery.locator('[name="phone_country"]').inputValue(), signedIn ? 'US' : 'FR');
    assert.equal(await delivery.locator('select[name="state"]').count(), 0);
    assert.equal(await requiredMark('input[name="state"]'), false);
    await delivery.locator('input[name="state"]').fill('Île-de-France');
    await chooseAddressOption(page, 'country', 'CN', 'CN');
    assert.equal(await requiredMark('#address-state-search'), true);
    assert.equal(await delivery.locator('[name="phone_country"]').inputValue(), signedIn ? 'US' : 'CN');
    assert.equal(await delivery.locator('[name="state"]').inputValue(), '');
    await chooseAddressOption(page, 'state', '广东', 'GD');
    if (!signedIn) await delivery.locator('[name="phone"]').fill('555');
    await countrySearch.fill('united');
    await countrySearch.press('Enter');
    assert.equal(await delivery.locator('[name="country"]').inputValue(), 'US');
    assert.equal(await delivery.locator('[name="phone_country"]').inputValue(), signedIn ? 'US' : 'CN');
    await chooseAddressOption(page, 'phone_country', 'United States', 'US');
    assert.equal(await delivery.locator('[name="phone_country"]').inputValue(), 'US');
    const phoneSearch = delivery.locator('#address-phone_country-search');
    assert.equal(await phoneSearch.inputValue(), '+1');
    await phoneSearch.fill('Canada');
    assert.deepEqual(await delivery.locator('#address-phone_country-search-options [role="option"]').allTextContents(), ['+1']);
    await page.screenshot({ path: `.astro/checkout-${width}-phone-options.png`, fullPage: true });
    await phoneSearch.press('Tab');
    assert.equal(await delivery.locator('[name="phone_country"]').inputValue(), 'CA');
    await chooseAddressOption(page, 'phone_country', '+86', 'CN');
    assert.equal(await phoneSearch.inputValue(), '+86');
    await chooseAddressOption(page, 'phone_country', 'US', 'US');
    assert.equal(await delivery.locator('.checkout-phone-country .address-select-flag').first().isVisible(), true);
    const stateSearch = delivery.locator('#address-state-search');
    assert.equal(await stateSearch.evaluate((input) => input.checkValidity()), false);
    await stateSearch.fill('new y');
    await stateSearch.press('ArrowDown');
    await stateSearch.press('Enter');
    assert.equal(await delivery.locator('[name="state"]').inputValue(), 'NY');
    await editEmail('shopper@example.net');
    await delivery.locator('[name="phone"]').fill('555-0100');
    await delivery.locator('[name="first_name"]').fill('Taylor');
    await delivery.locator('[name="last_name"]').fill('Customer');
    await delivery.locator('[name="address_1"]').fill('12 Market Street');
    await chooseAddressOption(page, 'state', 'California', 'CA');
    await delivery.locator('[name="city"]').fill('Oakland');
    await delivery.locator('[name="postcode"]').fill('94612');
    await delivery.locator('[name="phone"]').fill('');
    assert.equal(await delivery.locator('[name="phone"]').evaluate((input) => input.validity.valueMissing), true);
    await delivery.locator(signedIn ? '[data-address-save]' : 'button[type="submit"]').click();
    assert.equal(new URL(page.url()).searchParams.get('step'), 'delivery');
    assert.equal(await delivery.locator('[name="phone"]').evaluate((input) => document.activeElement === input), true);
    await delivery.locator('[name="phone"]').fill('555-0100');
    assert.equal(await delivery.locator('[name="phone"]').evaluate((input) => input.checkValidity()), true);
    if (!signedIn) {
      await delivery.locator('[name="billing_same"]').uncheck();
      await delivery.locator('[name="billing_address_1"]').fill('99 Invoice Street');
      await chooseAddressOption(page, 'billing_country', 'France', 'FR');
      await delivery.locator('input[name="billing_state"]').fill('Île-de-France');
      await chooseAddressOption(page, 'billing_country', 'US', 'US');
      await chooseAddressOption(page, 'billing_state', 'NY', 'NY');
      await page.reload();
      await page.locator('[data-checkout-panel="1"]').waitFor({ state: 'visible' });
      await delivery.locator('.checkout-rate input').first().waitFor({ state: 'visible' });
      assert.equal(new URL(page.url()).searchParams.get('step'), 'delivery');
      assert.equal(await delivery.locator('[name="address_1"]').inputValue(), '12 Market Street');
      assert.equal(await delivery.locator('[name="state"]').inputValue(), 'CA');
      assert.equal(await emailInput.inputValue(), 'shopper@example.net');
      assert.equal(await delivery.locator('[name="phone"]').inputValue(), '555-0100');
      assert.equal(await delivery.locator('[name="billing_same"]').isChecked(), false);
      assert.equal(await delivery.locator('[name="billing_address_1"]').inputValue(), '99 Invoice Street');
      assert.equal(await delivery.locator('#address-country-search').inputValue(), 'United States');
      assert.equal(await delivery.locator('#address-state-search').inputValue(), 'California');
      assert.equal(await delivery.locator('#address-billing_state-search').inputValue(), 'New York');
      await delivery.locator('[name="billing_same"]').check();
      assert.equal(await delivery.locator('.checkout-address-card').count(), 1);
      assert.match(await delivery.locator('.checkout-address-card').innerText(), /12 Market Street/);
      assert.match(await delivery.locator('.checkout-address-card').innerText(), /555-0100/);
      if (width === 390) {
        await delivery.locator('[data-address-add]').click();
        assert.equal(await delivery.locator('[name="phone"]').inputValue(), '');
        await delivery.locator('[name="phone"]').fill('555-0200');
        await delivery.locator('[name="first_name"]').fill('Second');
        await delivery.locator('[name="last_name"]').fill('Customer');
        await delivery.locator('[name="address_1"]').fill('20 New Street');
        await chooseAddressOption(page, 'country', 'US', 'US');
        await chooseAddressOption(page, 'state', 'NY', 'NY');
        await delivery.locator('[name="city"]').fill('New York');
        await delivery.locator('[name="postcode"]').fill('10001');
        await delivery.locator('[data-address-save]').click();
        await delivery.locator('.checkout-rate input').first().waitFor({ state: 'visible' });
        assert.equal(await delivery.locator('.checkout-address-card').count(), 2);
        assert.match(await delivery.locator('.checkout-address-card:has(input:checked)').innerText(), /20 New Street/);
        assert.match(await delivery.locator('.checkout-address-card:has(input:checked)').innerText(), /555-0200/);
        await delivery.locator('.checkout-address-card').filter({ hasText: '12 Market Street' }).locator('input').check();
        await delivery.locator('.checkout-rate input').first().waitFor({ state: 'visible' });
        assert.equal(await delivery.locator('[name="phone"]').inputValue(), '555-0100');
        await page.reload();
        await delivery.locator('.checkout-rate input').first().waitFor({ state: 'visible' });
        assert.match(await delivery.locator('.checkout-address-card:has(input:checked)').innerText(), /12 Market Street/);
        page.once('dialog', (dialog) => dialog.accept());
        await delivery.locator('.checkout-address-card').filter({ hasText: '20 New Street' }).locator('[data-address-delete]').click();
        await delivery.locator('.checkout-address-card').filter({ hasText: '20 New Street' }).waitFor({ state: 'detached' });
        assert.equal(await delivery.locator('.checkout-address-card').count(), 1);
      }
    }
    if (width === 390 && !signedIn) {
      noShippingRates = true;
      await editEmail('alternate@example.net');
      await editEmail('shopper@example.net');
      await page.getByRole('button', { name: /Continue to payment/ }).click();
      await delivery.locator('.checkout-rate-unavailable').waitFor({ state: 'visible' });
      assert.match(await delivery.locator('.checkout-rate-unavailable').innerText(), /No delivery methods are available/);
      assert.equal(await delivery.locator('.checkout-free-shipping-hint').count(), 0);
      noShippingRates = false;
      paidShippingOnly = true;
      await page.getByRole('button', { name: /Continue to payment/ }).click();
      await delivery.locator('.checkout-free-shipping-hint').waitFor({ state: 'visible' });
      assert.match(await delivery.locator('.checkout-free-shipping-hint').innerText(), /3\.00.*free shipping/i);
      await delivery.locator('[data-address-edit]').first().click();
      await delivery.locator('[name="city"]').fill('Oakland ');
      assert.equal(await delivery.locator('.checkout-free-shipping-hint').count(), 0);
      paidShippingOnly = false;
      await delivery.locator('[data-address-cancel]').click();
      await delivery.locator('.checkout-rate input').first().waitFor({ state: 'visible' });
    }
    if (signedIn) {
      await delivery.locator('[data-address-save]').click();
      await delivery.locator('.checkout-rate input').first().waitFor({ state: 'visible' });
    }
    await page.getByRole('button', { name: /Continue to payment/ }).click();
    await page.locator('.checkout-rate input').first().waitFor({ state: 'visible' });
    assert.equal(await delivery.locator('.checkout-free-shipping-hint').count(), 0);
    if (signedIn) {
      assert.equal(addressWrites, 0);
      assert.equal(addressBook.shipping, addressBook.billing);
      assert.equal(addressBook.addresses.find((address) => address.id === addressBook.shipping).address_1, '12 Market Street');
      assert.equal(await page.evaluate(() => localStorage.getItem('wokiee-guest-checkout-addresses')), null);
    }
    assert.equal(await page.locator('[data-payment-form] [name="customer_note"]').inputValue(), 'Leave the package by the side door.');
    await page.screenshot({ path: `.astro/checkout-${width}-delivery.png`, fullPage: true });
    await page.locator('.checkout-rate input').nth(1).check();
    await page.waitForFunction(() => /^(?:US)?\$35\.00$/.test(document.querySelector('[data-checkout-shipping]').textContent));
    assert.match(await page.locator('[data-checkout-total]').textContent(), /^(?:US)?\$132\.00$/);
    await page.locator('.checkout-rate input').first().check();
    await page.waitForFunction(() => /^(?:US)?\$0\.00$/.test(document.querySelector('[data-checkout-shipping]').textContent));
    await page.getByRole('button', { name: /Continue to payment/ }).click();
    await page.locator('[data-checkout-panel="2"]').waitFor({ state: 'visible' });
    await checkMobileLayout(2);
    assert.equal(await page.locator('[data-checkout-coupon]').isVisible(), true);
    if (!await couponInput.isVisible()) await page.locator('.checkout-coupon summary').click();
    await couponInput.fill('save10');
    await page.locator('[data-coupon-checkout-form] button').click();
    await page.getByText('Coupon applied.').waitFor();
    await page.getByRole('button', { name: 'Remove coupon save10' }).click();
    await page.getByText('Coupon removed.').waitFor();
    const paymentPanelBox = await page.locator('[data-checkout-panel="2"]').boundingBox();
    if (width > 760) {
      assert.equal(paymentPanelBox.x, cartPanelBox.x);
      assert.equal(paymentPanelBox.width, cartPanelBox.width);
    }
    assert.equal(new URL(page.url()).searchParams.get('step'), 'payment');
    await page.screenshot({ path: `.astro/checkout-${width}-payment.png`, fullPage: true });
    await page.getByRole('button', { name: /Review order/ }).click();
    await page.locator('[data-checkout-panel="3"]').waitFor({ state: 'visible' });
    await checkMobileLayout(3);
    assert.equal(await page.locator('[data-checkout-coupon]').isVisible(), true);
    if (!await couponInput.isVisible()) await page.locator('.checkout-coupon summary').click();
    await couponInput.fill('save10');
    await page.locator('[data-coupon-checkout-form] button').click();
    await page.getByText('Coupon applied.').waitFor();
    assert.match(await page.locator('[data-review-total]').textContent(), /87\.00/);
    await page.getByRole('button', { name: 'Remove coupon save10' }).click();
    await page.getByText('Coupon removed.').waitFor();
    assert.match(await page.locator('[data-review-total]').textContent(), /97\.00/);
    const reviewPanelBox = await page.locator('[data-checkout-panel="3"]').boundingBox();
    if (width > 760) {
      assert.equal(reviewPanelBox.x, cartPanelBox.x);
      assert.equal(reviewPanelBox.width, cartPanelBox.width);
    }
    assert.equal(new URL(page.url()).searchParams.get('step'), 'review');
    assert.equal(await page.locator('[data-review-shipping-row]').isVisible(), true);
    assert.equal(await page.locator('[data-review-shipping-row] dt').innerText(), 'Shipping');
    assert.match(await page.locator('[data-review-shipping]').innerText(), /^(?:US)?\$0\.00$/);
    const reviewAddressLines = (await page.locator('[data-review-address]').innerText()).split('\n');
    assert.deepEqual(reviewAddressLines.slice(-2), ['+1 555-0100', 'shopper@example.net']);
    await page.goBack();
    await page.locator('[data-checkout-panel="2"]').waitFor({ state: 'visible' });
    await page.goForward();
    await page.locator('[data-checkout-panel="3"]').waitFor({ state: 'visible' });
    await page.screenshot({ path: `.astro/checkout-${width}-review.png`, fullPage: true });
    assert.match(await page.locator('[data-review-payment]').innerText(), /Direct bank transfer/);
    await page.locator('[data-place-order]').click();
    await page.locator('[data-checkout-skeleton="3"]').waitFor({ state: 'visible' });
    await page.locator('[data-checkout-panel="4"]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-checkout-coupon]').isVisible(), false);
    assert.deepEqual(await page.locator('.checkout-success-mark').evaluate((mark) => {
      const style = getComputedStyle(mark);
      return [style.color, style.borderTopColor];
    }), ['rgb(22, 163, 74)', 'rgb(22, 163, 74)']);
    assert.equal(new URL(page.url()).searchParams.get('step'), 'complete');
    assert.match(await page.locator('[data-order-number]').innerText(), /1042/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `checkout must not overflow at ${width}px`);
    await page.screenshot({ path: `.astro/checkout-${width}.png`, fullPage: true });
    const trackingLink = page.getByRole('link', { name: 'Track your order' });
    assert.equal(await trackingLink.getAttribute('href'), '/order-tracking?order=1042');
    await trackingLink.click();
    await page.locator('#account-tracking-form').waitFor({ state: 'visible' });
    assert.equal(new URL(page.url()).pathname, '/order-tracking');
    assert.equal(await page.locator('#account-tracking-form [name="order"]').inputValue(), '1042');
    assert.equal(await page.locator('#account-tracking-form [name="email"]').isVisible(), !signedIn);
    if (!signedIn) {
      assert.equal(await page.locator('#account-tracking-form [name="email"]').inputValue(), 'shopper@example.net');
    }
    liveCart = { ...liveCart, items: [], items_count: 0 };
    await page.goto('/checkout?step=cart');
    await page.locator('[data-checkout-loading]').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('[data-checkout-status]').textContent(), '');
    assert.match(await page.locator('[data-checkout-items]').innerText(), /Your cart is empty\./);
    assert.equal(await page.locator('[data-next-step]').innerText(), 'Shop products');
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('Checkout UI passed at 1440px, 390px and 320px. Search dropdowns, manual states, address persistence, delivery, payment, confirmation and overflow checks passed.');
} finally {
  await browser.close();
}
