import {
  loadCheckoutAddresses, saveGuestAddresses, saveAccountAddresses, sameAddress, updateCheckoutAddress,
  type Address, type AddressSession, type CheckoutAddresses, type SavedAddress,
} from './checkout-addresses';
import { enhanceAddressSelect, sortCountries } from './address-select';
import { preparePayPal, type PayPalConfig } from './checkout-paypal';

interface StoreImage { src: string; alt?: string }
interface StoreItem {
  key: string;
  name: string;
  quantity: number;
  images?: StoreImage[];
  prices?: { price?: string };
  variation?: { attributes?: { name: string; value: string }[] };
}
interface ShippingRate {
  rate_id: string;
  name: string;
  description?: string;
  price?: string;
  selected?: boolean;
}
interface ShippingPackage {
  package_id: number | string;
  name?: string;
  shipping_rates: ShippingRate[];
}
interface StoreCart {
  coupons?: { code: string }[];
  extensions?: {
    wokiee_paypal?: PayPalConfig;
    wokiee_shipping_progress?: { threshold?: number; amount?: number; qualified?: boolean };
  };
  items?: StoreItem[];
  items_count?: number;
  needs_shipping?: boolean;
  needs_payment?: boolean;
  has_calculated_shipping?: boolean;
  billing_address?: Address;
  shipping_address?: Address;
  shipping_rates?: ShippingPackage[];
  payment_methods?: string[];
  totals?: {
    currency_code?: string;
    currency_minor_unit?: number;
    total_items?: string;
    total_discount?: string;
    total_shipping?: string | null;
    total_tax?: string;
    total_price?: string;
  };
}
interface CheckoutData {
  billing_address?: Address;
  shipping_address?: Address;
  payment_method?: string;
  __experimentalCart?: StoreCart;
}
interface CountriesData {
  countries: Record<string, string>;
  states: Record<string, Record<string, string>>;
  callingCodes?: Record<string, string>;
}

const app = document.querySelector<HTMLElement>('[data-checkout-app]');
if (app) {
  const content = app.querySelector<HTMLElement>('[data-checkout-content]')!;
  const loading = app.querySelector<HTMLElement>('[data-checkout-loading]')!;
  const status = app.querySelector<HTMLElement>('[data-checkout-status]')!;
  const panels = [...app.querySelectorAll<HTMLElement>('[data-checkout-panel]')];
  const steps = [...app.querySelectorAll<HTMLElement>('[data-step-indicator]')];
  const deliveryForm = app.querySelector<HTMLFormElement>('[data-delivery-form]')!;
  const paymentForm = app.querySelector<HTMLFormElement>('[data-payment-form]')!;
  const couponSection = app.querySelector<HTMLElement>('[data-checkout-coupon]')!;
  const couponForm = app.querySelector<HTMLFormElement>('[data-coupon-checkout-form]')!;
  const couponList = app.querySelector<HTMLElement>('[data-checkout-coupons]')!;
  const couponFeedback = app.querySelector<HTMLElement>('[data-coupon-feedback]')!;
  const couponFeedbackText = app.querySelector<HTMLElement>('[data-coupon-feedback-text]')!;
  const billingSame = deliveryForm.elements.namedItem('billing_same') as HTMLInputElement;
  const customerNoteField = paymentForm.elements.namedItem('customer_note') as HTMLTextAreaElement;
  const emailInput = deliveryForm.elements.namedItem('email') as HTMLInputElement;
  const emailDisplay = app.querySelector<HTMLElement>('[data-email-display]')!;
  const emailValue = app.querySelector<HTMLElement>('[data-email-value]')!;
  const emailEditor = app.querySelector<HTMLElement>('[data-email-editor]')!;
  const emailEditButton = app.querySelector<HTMLButtonElement>('[data-email-edit]')!;
  const emailSaveButton = app.querySelector<HTMLButtonElement>('[data-email-save]')!;
  const emailCancelButton = app.querySelector<HTMLButtonElement>('[data-email-cancel]')!;
  const billingFields = app.querySelector<HTMLElement>('[data-billing-fields]')!;
  const phoneInput = deliveryForm.elements.namedItem('phone') as HTMLInputElement;
  const phoneCountry = deliveryForm.elements.namedItem('phone_country') as HTMLSelectElement;
  let phoneCodes = new Map<string, string>();
  let phoneEdited = false;
  let cart: StoreCart;
  let checkout: CheckoutData;
  let countryData: CountriesData = { countries: {}, states: {} };
  const stepNames = ['cart', 'delivery', 'payment', 'review', 'complete'];
  const requestedStep = () => Math.max(0, stepNames.indexOf(new URL(window.location.href).searchParams.get('step') || 'cart'));
  let step = Math.min(requestedStep(), 1);
  let furthestStep = 1;
  let deliveryPrepared = false;
  let requestBusy = false;
  let selectedPayment = '';
  let customerNote = '';
  let savedEmail = '';
  let reviewedTotal = '';
  let addressSession: AddressSession | undefined;
  const addressStatus = app.querySelector<HTMLElement>('[data-address-save-status]')!;
  const addressCards = app.querySelector<HTMLElement>('[data-address-cards]')!;
  const addressList = app.querySelector<HTMLElement>('[data-address-list]')!;
  const deliveryFields = app.querySelector<HTMLElement>('[data-delivery-fields]')!;
  const addressEditActions = app.querySelector<HTMLElement>('[data-address-edit-actions]')!;
  let selectedAddressId = '';
  let editingAddressId: string | null = null;
  let editingAddress = false;
  let addressEditorSnapshot: {
    address: Address;
    addressCardsHidden: boolean;
    deliveryFieldsHidden: boolean;
    addressEditActionsHidden: boolean;
    deliveryOptionsHidden: boolean;
    deliveryPrepared: boolean;
  } | null = null;
  const addressSelectCleanups = new Map<string, () => void>();
  let paypal: Awaited<ReturnType<typeof preparePayPal>> | undefined;
  let paypalConfigKey = '';
  let paymentMount = 0;
  const providerContainer = app.querySelector<HTMLElement>('[data-provider-payment]')!;

  function setStatus(message = '', isError = false) {
    status.textContent = message;
    status.dataset.error = String(isError);
  }

  function renderEmailValue() {
    savedEmail = emailInput.value.trim();
    emailValue.textContent = savedEmail;
    setEmailEditing(false);
  }

  function setEmailEditing(editing: boolean) {
    const showEditor = editing || !savedEmail;
    emailDisplay.hidden = showEditor;
    emailEditor.hidden = !showEditor;
    emailCancelButton.hidden = !savedEmail;
    if (editing) emailInput.focus();
  }

  function deliveryFormIsValid(report = false) {
    if (!emailInput.checkValidity()) {
      if (report) {
        setEmailEditing(true);
        emailInput.reportValidity();
      }
      return false;
    }
    return report ? deliveryForm.reportValidity() : deliveryForm.checkValidity();
  }

  emailEditButton.addEventListener('click', () => {
    savedEmail = emailInput.value;
    setEmailEditing(true);
  });
  emailSaveButton.addEventListener('click', () => {
    if (!emailInput.reportValidity()) return;
    savedEmail = emailInput.value.trim();
    emailInput.value = savedEmail;
    renderEmailValue();
    deliveryPrepared = false;
    furthestStep = 1;
    saveGuestDraft();
  });
  emailCancelButton.addEventListener('click', () => {
    emailInput.value = savedEmail;
    renderEmailValue();
  });

  function setLoading(value: boolean, panel = step) {
    loading.hidden = !value;
    content.hidden = value;
    status.toggleAttribute('data-loading', value);
    loading.querySelectorAll<HTMLElement>('[data-checkout-skeleton]').forEach((skeleton) => {
      skeleton.hidden = Number(skeleton.dataset.checkoutSkeleton) !== Math.min(panel, 3);
    });
  }

  function formattedPrice(value?: string | null) {
    const totals = cart?.totals;
    const amount = Number(value || 0) / (10 ** (totals?.currency_minor_unit ?? 2));
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: totals?.currency_code || 'USD',
      }).format(amount);
    } catch {
      return `${amount.toFixed(totals?.currency_minor_unit ?? 2)} ${totals?.currency_code || ''}`.trim();
    }
  }

  async function api<T>(body?: Record<string, unknown>): Promise<T> {
    const response = await fetch('/api/checkout', body ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    } : { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Checkout is temporarily unavailable.');
    return result as T;
  }

  function setBusy(value: boolean) {
    requestBusy = value;
    app!.setAttribute('aria-busy', String(value));
    setLoading(value);
    app!.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      button.disabled = value;
    });
  }

  function renderSteps() {
    couponSection.hidden = step === 4 || !cart?.items_count;
    steps.forEach((item, index) => {
      item.classList.toggle('is-complete', step > index || step === 4);
      if (step === index) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
      const unavailable = step === 4 || index > step;
      item.setAttribute('aria-disabled', String(unavailable));
      item.tabIndex = unavailable ? -1 : 0;
    });
    panels.forEach((panel) => {
      panel.hidden = Number(panel.dataset.checkoutPanel) !== step;
    });
  }

  function renderCoupons() {
    couponList.replaceChildren();
    for (const coupon of cart.coupons || []) {
      const item = document.createElement('span');
      item.className = 'checkout-coupon-item';
      const code = document.createElement('span');
      code.textContent = coupon.code;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove coupon ${coupon.code}`);
      remove.addEventListener('click', () => void changeCoupon('removeCoupon', coupon.code));
      item.append(code, remove);
      couponList.append(item);
    }
  }

  async function changeCoupon(action: 'applyCoupon' | 'removeCoupon', code: string) {
    if (requestBusy) return;
    const previousPayment = selectedPayment;
    let refreshReview = false;
    let message = '';
    let isError = false;
    let needsAttention = false;
    couponFeedback.hidden = true;
    if (step === 3) paymentMount++;
    setBusy(true);
    setStatus('Updating coupon…');
    try {
      cart = await api<StoreCart>({ action, code });
      if (action === 'applyCoupon') couponForm.reset();
      const shippingValid = !cart.needs_shipping || !!cart.shipping_rates?.length &&
        cart.shipping_rates.every((shippingPackage) => shippingPackage.shipping_rates.some((rate) => rate.selected));
      if (!shippingValid) {
        deliveryPrepared = false;
        furthestStep = 1;
        if (step > 1) {
          navigateStep(1);
          message = 'Choose an available delivery method to continue.';
          needsAttention = true;
        }
      }
      renderAll();
      if (step === 3 && previousPayment !== selectedPayment) {
        navigateStep(2);
        message = 'Choose a payment method to continue.';
        needsAttention = true;
      } else if (step === 3) {
        refreshReview = true;
      }
      if (!message) message = action === 'applyCoupon' ? 'Coupon applied.' : 'Coupon removed.';
    } catch (error) {
      message = error instanceof Error ? error.message : 'Could not update coupon.';
      isError = true;
      refreshReview = step === 3;
    } finally {
      setBusy(false);
    }
    setStatus('');
    if (refreshReview) await showReview();
    if (needsAttention) {
      setStatus(message, true);
    } else {
      const decoder = document.createElement('textarea');
      decoder.innerHTML = message;
      couponFeedbackText.textContent = decoder.value;
      couponFeedback.dataset.error = String(isError);
      couponFeedback.hidden = false;
    }
  }

  couponForm.addEventListener('input', () => { couponFeedback.hidden = true; });
  couponForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = couponForm.elements.namedItem('code') as HTMLInputElement;
    if (!input.value.trim()) {
      input.setCustomValidity('Enter a coupon code.');
      input.reportValidity();
      input.setCustomValidity('');
      return;
    }
    void changeCoupon('applyCoupon', input.value.trim());
  });

  function navigateStep(next: number, replace = false) {
    paymentMount++;
    step = next;
    furthestStep = Math.max(furthestStep, next);
    const url = new URL(window.location.href);
    url.searchParams.set('step', stepNames[step]);
    if (replace) window.history.replaceState(null, '', url);
    else if (url.href !== window.location.href) window.history.pushState(null, '', url);
    renderSteps();
    setStatus('');
  }

  window.addEventListener('popstate', () => {
    if (!cart) return;
    if (requestBusy) {
      navigateStep(step, true);
      return;
    }
    const next = step === 4 ? 4 : Math.min(requestedStep(), furthestStep, deliveryPrepared ? 3 : 1);
    navigateStep(next, true);
    if (next === 3) void showReview();
  });

  function renderSummary(prefix = 'checkout') {
    const totals = cart.totals;
    const fields: [string, string | null | undefined][] = [
      ['subtotal', totals?.total_items],
      ['discount', totals?.total_discount],
      ['shipping', totals?.total_shipping],
      ['tax', totals?.total_tax],
      ['total', totals?.total_price],
    ];
    fields.forEach(([name, value]) => {
      const node = app!.querySelector<HTMLElement>(`[data-${prefix}-${name}]`);
      if (node) node.textContent = formattedPrice(value);
    });
    const taxRow = app!.querySelector<HTMLElement>(`[data-${prefix}-tax-row]`);
    if (taxRow) taxRow.hidden = Number(totals?.total_tax || 0) === 0;
  }

  function renderItems(container: HTMLElement, review = false) {
    container.replaceChildren();
    if (!cart.items?.length) {
      const empty = document.createElement('p');
      empty.className = 'checkout-empty';
      empty.textContent = 'Your cart is empty.';
      const link = document.createElement('a');
      link.href = '/shop';
      link.textContent = 'Shop products';
      empty.append(' ', link);
      container.append(empty);
      return;
    }
    for (const item of cart.items) {
      const row = document.createElement('div');
      row.className = review ? 'checkout-review-item' : 'checkout-item';
      const imageData = item.images?.[0];
      if (imageData?.src) {
        const image = document.createElement('img');
        image.src = imageData.src;
        image.alt = imageData.alt || item.name;
        image.loading = 'lazy';
        row.append(image);
      }
      if (review) {
        const name = document.createElement('span');
        name.textContent = `${item.name} · ${item.quantity}`;
        const price = document.createElement('b');
        price.textContent = formattedPrice(item.prices?.price ? String(Number(item.prices.price) * item.quantity) : '0');
        row.append(name, price);
      } else {
        const detail = document.createElement('div');
        const name = document.createElement('a');
        name.className = 'checkout-item-name';
        name.href = '/cart';
        name.textContent = item.name;
        detail.append(name);
        if (item.variation?.attributes?.length) {
          const variation = document.createElement('p');
          variation.className = 'checkout-item-variation';
          variation.textContent = item.variation.attributes.map((attribute) => `${attribute.name}: ${attribute.value}`).join(' · ');
          detail.append(variation);
        }
        row.append(detail);
        const price = document.createElement('span');
        price.className = 'checkout-item-price';
        price.textContent = formattedPrice(item.prices?.price ? String(Number(item.prices.price) * item.quantity) : '0');
        row.append(price);
        const quantity = document.createElement('div');
        quantity.className = 'checkout-quantity';
        const decrease = document.createElement('button');
        decrease.type = 'button';
        decrease.textContent = '−';
        decrease.setAttribute('aria-label', `Decrease ${item.name} quantity`);
        decrease.onclick = () => void updateQuantity(item, item.quantity - 1);
        const count = document.createElement('span');
        count.textContent = String(item.quantity);
        const increase = document.createElement('button');
        increase.type = 'button';
        increase.textContent = '+';
        increase.setAttribute('aria-label', `Increase ${item.name} quantity`);
        increase.onclick = () => void updateQuantity(item, item.quantity + 1);
        quantity.append(decrease, count, increase);
        row.append(quantity);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'checkout-item-remove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Remove ${item.name}`);
        remove.onclick = () => void updateQuantity(item, 0);
        row.append(remove);
      }
      container.append(row);
    }
  }

  async function updateQuantity(item: StoreItem, quantity: number) {
    setBusy(true);
    setStatus('Updating your cart…');
    try {
      const response = await fetch('/api/cart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update', key: item.key, quantity }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update your cart.');
      checkout = await api<CheckoutData>();
      cart = checkout.__experimentalCart || {};
      deliveryPrepared = false;
      renderAll();
      setStatus('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not update your cart.', true);
    } finally {
      setBusy(false);
    }
  }

  function renderRates(calculated = false) {
    const options = app!.querySelector<HTMLElement>('[data-delivery-options]')!;
    const list = app!.querySelector<HTMLElement>('[data-shipping-rates]')!;
    list.replaceChildren();
    const packages = cart.shipping_rates || [];
    if (!cart.needs_shipping || (!packages.length && !calculated && !cart.has_calculated_shipping)) {
      options.hidden = true;
      return;
    }
    options.hidden = false;
    const progress = cart.extensions?.wokiee_shipping_progress;
    const rates = packages.length === 1 ? packages[0].shipping_rates : [];
    if (rates.length && rates.every((rate) => rate.price != null && Number.isFinite(Number(rate.price)) && Number(rate.price) > 0) &&
        typeof progress?.threshold === 'number' && Number.isFinite(progress.threshold) &&
        typeof progress.amount === 'number' && Number.isFinite(progress.amount) &&
        !progress.qualified && progress.threshold > progress.amount) {
      const message = document.createElement('p');
      message.className = 'checkout-free-shipping-hint';
      const remaining = Math.round((progress.threshold - progress.amount) * 10 ** (cart.totals?.currency_minor_unit ?? 2));
      message.textContent = `Spend ${formattedPrice(String(remaining))} more to get free shipping`;
      list.append(message);
    }
    if (!packages.length || packages.some((shippingPackage) => !shippingPackage.shipping_rates.length)) {
      const message = document.createElement('p');
      message.className = 'checkout-rate-unavailable';
      message.setAttribute('role', 'status');
      message.textContent = 'No delivery methods are available for this address. Check the address or contact the store.';
      list.append(message);
    }
    packages.forEach((shippingPackage) => {
      const rates = document.createElement('div');
      rates.className = 'checkout-rate-list';
      shippingPackage.shipping_rates.forEach((rate) => {
        const label = document.createElement('label');
        label.className = 'checkout-rate';
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = `shipping-${shippingPackage.package_id}`;
        input.value = rate.rate_id;
        input.checked = Boolean(rate.selected);
        input.onchange = () => void selectShippingRate(shippingPackage.package_id, rate.rate_id);
        const title = document.createElement('span');
        title.textContent = rate.name;
        const amount = document.createElement('b');
        amount.textContent = formattedPrice(rate.price || '0');
        label.append(input, title, amount);
        rates.append(label);
      });
      list.append(rates);
    });
  }

  async function selectShippingRate(packageId: number | string, rateId: string) {
    setBusy(true);
    try {
      cart = await api<StoreCart>({ action: 'selectShippingRate', package_id: packageId, rate_id: rateId });
      renderRates(true);
      renderSummary();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not update delivery.', true);
    } finally {
      setBusy(false);
    }
  }

  function fillCountries(select: HTMLSelectElement, selected = '') {
    addressSelectCleanups.get(select.name)?.();
    select.replaceChildren();
    const prompt = document.createElement('option');
    prompt.value = '';
    prompt.textContent = 'Choose a country';
    select.append(prompt);
    sortCountries(countryData.countries)
      .forEach(([code, name]) => {
        const option = document.createElement('option');
        option.value = code;
        option.textContent = name;
        option.selected = code === selected;
        select.append(option);
      });
    addressSelectCleanups.set(select.name, enhanceAddressSelect(select, true));
  }

  function installStates(countrySelect: HTMLSelectElement, stateInput: HTMLInputElement | HTMLSelectElement, selected = '') {
    addressSelectCleanups.get(stateInput.name)?.();
    addressSelectCleanups.delete(stateInput.name);
    const states = countryData.states[countrySelect.value] || {};
    let nextField: HTMLInputElement | HTMLSelectElement;
    if (Object.keys(states).length) {
      const select = document.createElement('select');
      nextField = select;
      const prompt = document.createElement('option');
      prompt.value = '';
      prompt.textContent = 'Choose a state or province';
      select.append(prompt);
      Object.entries(states).forEach(([code, name]) => {
        const option = document.createElement('option');
        option.value = code;
        option.textContent = name;
        option.selected = code === selected;
        select.append(option);
      });
    } else {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = selected;
      nextField = input;
    }
    nextField.name = stateInput.name;
    nextField.autocomplete = stateInput.autocomplete;
    nextField.required = stateInput.name === 'state' && Object.keys(states).length > 0;
    stateInput.replaceWith(nextField);
    if (nextField instanceof HTMLSelectElement) {
      addressSelectCleanups.set(nextField.name, enhanceAddressSelect(nextField));
    }
  }

  function setPhoneCountry(country: string) {
    phoneCountry.value = phoneCodes.has(country) ? country : '';
    phoneCountry.dispatchEvent(new Event('change'));
  }

  function setPhone(value: string, country: string) {
    let selectedCountry = country;
    let number = value;
    if (value.startsWith('+')) {
      const digits = value.slice(1).replace(/[\s().-]/g, '');
      const matches = [...phoneCodes].filter(([, code]) => digits.startsWith(code))
        .sort((left, right) => right[1].length - left[1].length);
      const match = matches.find(([code, callingCode]) => code === country && callingCode.length === matches[0]?.[1].length) || matches[0];
      if (match) {
        selectedCountry = match[0];
        const prefix = new RegExp(`^\\+${match[1]}[\\s().-]*`);
        number = value.replace(prefix, '');
      }
    }
    phoneInput.value = number;
    setPhoneCountry(selectedCountry);
    phoneEdited = value.startsWith('+');
  }

  function readPhone() {
    const number = phoneInput.value.trim();
    if (!number || !phoneEdited || number.startsWith('+')) return number;
    const callingCode = phoneCodes.get(phoneCountry.value);
    return callingCode ? `+${callingCode} ${number}` : number;
  }

  function setupPhoneCountries() {
    phoneCodes = new Map(Object.entries(countryData.callingCodes || {}));
    const prompt = document.createElement('option');
    prompt.value = '';
    prompt.textContent = 'Country code';
    phoneCountry.append(prompt);
    const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
    const phoneCountries = Object.fromEntries([...phoneCodes.keys()].map((code) => [
      code, countryData.countries[code] || regionNames.of(code) || code,
    ]));
    sortCountries(phoneCountries).forEach(([code, name]) => {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = `+${phoneCodes.get(code)}`;
      option.dataset.search = name;
      phoneCountry.append(option);
    });
    enhanceAddressSelect(phoneCountry, true);
  }

  function setAddress(prefix: string, address: Address) {
    const fields = prefix ? [
      'first_name', 'last_name', 'address_1', 'address_2', 'city', 'postcode', 'state', 'country',
    ] : [
      'first_name', 'last_name', 'company', 'address_1', 'address_2', 'city', 'postcode', 'state', 'country', 'email',
    ];
    fields.forEach((key) => {
      const input = deliveryForm.elements.namedItem(prefix ? `${prefix}${key}` : key) as HTMLInputElement | HTMLSelectElement | null;
      if (!input) return;
      const value = String(address[key as keyof Address] || '');
      if (input instanceof HTMLSelectElement && key === 'country') {
        fillCountries(input, value);
      } else {
        input.value = value;
      }
    });
    const country = deliveryForm.elements.namedItem(prefix ? `${prefix}country` : 'country') as HTMLSelectElement;
    const state = deliveryForm.elements.namedItem(prefix ? `${prefix}state` : 'state') as HTMLInputElement | HTMLSelectElement;
    installStates(country, state, address.state || '');
    if (!prefix) {
      renderEmailValue();
      setPhone(address.phone || '', address.country || '');
    }
  }

  function readAddress(prefix = ''): Address {
    const fields = ['first_name', 'last_name', 'company', 'address_1', 'address_2', 'city', 'state', 'postcode', 'country'];
    const result: Address = {};
    fields.forEach((key) => {
      const input = deliveryForm.elements.namedItem(prefix ? `${prefix}${key}` : key) as HTMLInputElement | HTMLSelectElement | null;
      if (input) result[key as keyof Address] = input.value.trim();
    });
    if (!prefix) {
      result.email = (deliveryForm.elements.namedItem('email') as HTMLInputElement).value.trim();
      result.phone = readPhone();
    } else {
      result.email = (deliveryForm.elements.namedItem('email') as HTMLInputElement).value.trim();
      result.phone = readPhone();
    }
    return result;
  }

  function fillDeliveryForm() {
    const billing = checkout.billing_address || {};
    const shipping = checkout.shipping_address?.address_1 ? checkout.shipping_address : billing;
    const addresses = addressSession?.addresses || {
      shipping: { ...shipping, email: billing.email || addressSession?.user?.email || '', phone: shipping.phone || billing.phone || '' },
      billing,
      billingSame: !billing.address_1 || sameAddress(shipping, billing),
    };
    setAddress('', addresses.shipping);
    setAddress('billing_', addresses.billing);
    billingSame.checked = addresses.billingSame;
    billingFields.hidden = addresses.billingSame;
  }

  function currentAddresses(): CheckoutAddresses {
    const shipping = readAddress();
    const billing = billingSame.checked ? { ...shipping } : readAddress('billing_');
    return { shipping, billing, billingSame: billingSame.checked };
  }

  function saveGuestDraft() {
    if (!addressSession || addressSession.user || editingAddress) return;
    const saved = saveGuestAddresses(currentAddresses());
    addressStatus.textContent = saved ? '' : 'Your browser could not save this address for your next visit.';
  }

  function showAddressEditor(address?: SavedAddress) {
    addressEditorSnapshot = {
      address: readAddress(),
      addressCardsHidden: addressCards.hidden,
      deliveryFieldsHidden: deliveryFields.hidden,
      addressEditActionsHidden: addressEditActions.hidden,
      deliveryOptionsHidden: app!.querySelector<HTMLElement>('[data-delivery-options]')!.hidden,
      deliveryPrepared,
    };
    editingAddress = true;
    editingAddressId = address?.id || null;
    setAddress('', { ...address, email: readAddress().email });
    addressCards.hidden = true;
    deliveryFields.hidden = false;
    addressEditActions.hidden = false;
    app!.querySelector<HTMLElement>('[data-delivery-options]')!.hidden = true;
    deliveryPrepared = false;
    (deliveryForm.elements.namedItem('first_name') as HTMLInputElement).focus();
  }

  function renderAddressCards() {
    const addresses = addressSession?.book?.addresses || [];
    addressList.replaceChildren();
    addresses.forEach((address) => {
      const card = document.createElement('article');
      card.className = 'checkout-address-card';
      const choice = document.createElement('label');
      choice.className = 'checkout-address-choice';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'saved_delivery_address';
      radio.value = address.id;
      radio.checked = address.id === selectedAddressId;
      const details = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = [address.first_name, address.last_name].filter(Boolean).join(' ');
      const lines = document.createElement('span');
      lines.textContent = [address.company, address.address_1, address.address_2, [address.city, address.state, address.postcode].filter(Boolean).join(' '), countryData.countries[address.country || ''] || address.country].filter(Boolean).join(', ');
      details.append(name, lines);
      const phone = address.phone;
      if (phone) {
        const phoneLine = document.createElement('span');
        phoneLine.textContent = phone;
        details.append(phoneLine);
      }
      choice.append(radio, details);
      radio.addEventListener('change', async () => {
        selectedAddressId = address.id;
        setAddress('', { ...address, email: readAddress().email });
        deliveryPrepared = false;
        if (addressSession && !addressSession.user) {
          try {
            addressSession.book = await updateCheckoutAddress(addressSession, 'save', address);
          } catch {
            setStatus('Could not save your selected address in this browser.', true);
          }
        }
        saveGuestDraft();
        renderAddressCards();
        void prepareDelivery(true);
      });
      const actions = document.createElement('div');
      actions.className = 'checkout-address-card-actions';
      const template = document.querySelector<HTMLTemplateElement>('#checkout-address-actions')!;
      actions.append(template.content.cloneNode(true));
      actions.querySelector<HTMLButtonElement>('[data-address-edit]')!.addEventListener('click', () => showAddressEditor(address));
      actions.querySelector<HTMLButtonElement>('[data-address-delete]')!.addEventListener('click', async () => {
        if (!confirm('Delete this address?')) return;
        try {
          setBusy(true);
          addressSession!.book = await updateCheckoutAddress(addressSession!, 'delete', address);
          if (selectedAddressId === address.id) {
            const next = addressSession!.book.addresses.find((item) => item.id === addressSession!.book!.shipping) || addressSession!.book.addresses[0];
            selectedAddressId = next?.id || '';
            setAddress('', { ...next, email: readAddress().email });
            deliveryPrepared = false;
            app!.querySelector<HTMLElement>('[data-delivery-options]')!.hidden = true;
            saveGuestDraft();
          }
          renderAddressCards();
          setStatus('');
        } catch (error) {
          setStatus(error instanceof Error ? error.message : 'Could not delete the address.', true);
        } finally {
          setBusy(false);
        }
        if (selectedAddressId && !deliveryPrepared) void prepareDelivery(true);
      });
      card.append(choice, actions);
      addressList.append(card);
    });
    addressCards.hidden = !addresses.length;
    deliveryFields.hidden = !!addresses.length;
    addressEditActions.hidden = true;
    editingAddress = false;
    addressEditorSnapshot = null;
  }

  app.querySelector<HTMLButtonElement>('[data-address-add]')!.addEventListener('click', () => showAddressEditor());
  app.querySelector<HTMLButtonElement>('[data-address-cancel]')!.addEventListener('click', () => {
    if (!addressEditorSnapshot) return;
    const snapshot = addressEditorSnapshot;
    setAddress('', snapshot.address);
    addressCards.hidden = snapshot.addressCardsHidden;
    deliveryFields.hidden = snapshot.deliveryFieldsHidden;
    addressEditActions.hidden = snapshot.addressEditActionsHidden;
    app!.querySelector<HTMLElement>('[data-delivery-options]')!.hidden = snapshot.deliveryOptionsHidden;
    deliveryPrepared = snapshot.deliveryPrepared;
    editingAddressId = null;
    editingAddress = false;
    addressEditorSnapshot = null;
  });
  app.querySelector<HTMLButtonElement>('[data-address-save]')!.addEventListener('click', async () => {
    if (!deliveryForm.reportValidity() || !addressSession || requestBusy) return;
    const address: SavedAddress = { ...readAddress(), id: editingAddressId || (addressSession.user ? '' : crypto.randomUUID()), label: 'Delivery address' };
    try {
      setBusy(true);
      addressSession.book = await updateCheckoutAddress(addressSession, 'save', address);
      selectedAddressId = addressSession.book.shipping;
      editingAddress = false;
      saveGuestDraft();
      renderAddressCards();
      setStatus('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not save the address.', true);
      return;
    } finally {
      setBusy(false);
    }
    await prepareDelivery(true);
  });

  function renderPaymentMethods() {
    const container = app!.querySelector<HTMLElement>('[data-payment-options]')!;
    container.replaceChildren();
    const methods = (cart.payment_methods || []).filter((method) =>
      !method.startsWith('ppcp') || !!paypal?.available.has(method));
    if (!methods.includes(selectedPayment)) selectedPayment = '';
    if (!methods.length && cart.needs_payment !== false) {
      setStatus('No payment methods are available for this order.', true);
      return;
    }
    if (step === 2 && cart.payment_methods?.some((method) => method.startsWith('ppcp')) &&
        !methods.some((method) => method.startsWith('ppcp'))) {
      setStatus('PayPal is temporarily unavailable. Go back and try again, or choose another payment method.', true);
    }
    methods.forEach((method, index) => {
      const label = document.createElement('label');
      label.className = 'checkout-payment-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'payment_method';
      input.value = method;
      input.checked = selectedPayment ? selectedPayment === method : index === 0;
      input.required = true;
      input.onchange = () => { selectedPayment = method; };
      const text = document.createElement('span');
      const title = document.createElement('b');
      title.textContent = ({
        bacs: 'Direct bank transfer',
        cheque: 'Check payments',
        cod: 'Cash on delivery',
        paypal: 'PayPal',
        stripe: 'Credit or debit card',
        ppcp: 'PayPal',
        ppcp_card: 'Credit or debit card',
        ppcp_googlepay: 'Google Pay',
        ppcp_applepay: 'Apple Pay',
      } as Record<string, string>)[method] || method.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
      const settings = cart.extensions?.wokiee_paypal?.methods[method];
      if (settings?.title) title.textContent = settings.title;
      const icon = document.createElement('span');
      icon.className = 'checkout-payment-icon';
      icon.setAttribute('aria-hidden', 'true');
      const paymentIcon = method.includes('googlepay') ? '/images/payment-methods/google-pay.svg' :
        method.includes('applepay') ? '/images/payment-methods/apple-pay.svg' :
        method === 'paypal' || method === 'ppcp' ? '/images/payment-methods/paypal.svg' : '';
      if (paymentIcon) {
        const image = document.createElement('img');
        image.src = paymentIcon;
        image.alt = '';
        icon.append(image);
      } else {
        icon.innerHTML = method === 'bacs'
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m3 9 9-6 9 6M4 10h16M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18"/></svg>'
          : method === 'cod'
            ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7h12v11H3zM15 11h4l3 3v4h-7zM7 18a2 2 0 1 0 4 0m6 0a2 2 0 1 0 4 0"/></svg>'
            : method === 'cheque'
              ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h5m-5 4h3m6-4h2v4h-2z"/></svg>'
              : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M3 10h18m-14 5h4"/></svg>';
      }
      const description = document.createElement('small');
      description.textContent = method === 'cod' ? 'Pay when your order is delivered.' :
        method === 'bacs' ? 'Bank details are provided after the order is placed.' :
        method === 'cheque' ? 'Payment instructions are provided after the order is placed.' :
        method.startsWith('ppcp') ? 'Complete your secure payment after reviewing your order.' :
        'Continue with this payment method.';
      if (settings?.description) description.textContent = settings.description;
      text.append(title, description);
      label.append(input, icon, text);
      container.append(label);
      if (input.checked) selectedPayment = method;
    });
    if (cart.needs_payment === false) {
      selectedPayment = '';
      const label = document.createElement('p');
      label.className = 'checkout-empty';
      label.textContent = 'No payment is due for this order.';
      container.append(label);
    }
  }

  function selectedShippingName() {
    return (cart.shipping_rates || [])
      .flatMap((shippingPackage) => shippingPackage.shipping_rates.map((rate) => rate.selected ? rate.name : ''))
      .filter(Boolean)
      .join(', ');
  }

  function renderReview() {
    renderItems(app!.querySelector<HTMLElement>('[data-review-items]')!, true);
    renderSummary('review');
    reviewedTotal = cart.totals?.total_price || '';
    app!.querySelector<HTMLElement>('[data-review-delivery]')!.textContent = selectedShippingName() || 'Delivery details';
    const shipping = readAddress();
    app!.querySelector<HTMLElement>('[data-review-address]')!.textContent = [
      `${shipping.first_name || ''} ${shipping.last_name || ''}`.trim(),
      shipping.address_1,
      shipping.address_2,
      [shipping.city, shipping.state, shipping.postcode].filter(Boolean).join(', '),
      countryData.countries[shipping.country || ''] || shipping.country,
      shipping.phone,
      (deliveryForm.elements.namedItem('email') as HTMLInputElement).value,
    ].filter(Boolean).join('\n');
    const selected = cart.payment_methods?.find((method) => method === selectedPayment);
    app!.querySelector<HTMLElement>('[data-review-payment]')!.textContent = selected
      ? (app!.querySelector<HTMLInputElement>(`[name="payment_method"][value="${CSS.escape(selected)}"]`)?.closest('label')?.querySelector('b')?.textContent || selected)
      : 'No payment required';
  }

  function renderAll() {
    renderCoupons();
    renderItems(app!.querySelector<HTMLElement>('[data-checkout-items]')!);
    renderSummary();
    renderRates();
    renderPaymentMethods();
    renderSteps();
    content.hidden = false;
  }

  async function prepareDelivery(automatic = false) {
    if (!deliveryFormIsValid(!automatic)) return false;
    const shipping = readAddress();
    const billing = billingSame.checked ? { ...shipping } : readAddress('billing_');
    if (!billingSame.checked) {
      billing.email = shipping.email;
      billing.phone = shipping.phone;
    }
    setBusy(true);
    setStatus('Checking delivery options…');
    try {
      cart = await api<StoreCart>({
        action: 'updateCustomer',
        billing_address: billing,
        shipping_address: shipping,
      });
      if (!automatic) {
        if (addressSession?.user) await saveAccountAddresses(addressSession, currentAddresses());
        else saveGuestDraft();
      }
      deliveryPrepared = true;
      renderRates(true);
      renderSummary();
      if (cart.needs_shipping && (!cart.shipping_rates?.length || cart.shipping_rates.some((shippingPackage) => !shippingPackage.shipping_rates.length))) {
        deliveryPrepared = false;
        setStatus('No delivery methods are available for this address. Check the address or contact the store.', true);
        return false;
      }
      if (cart.needs_shipping && cart.shipping_rates?.some((shippingPackage) => !shippingPackage.shipping_rates.some((rate) => rate.selected))) {
        setStatus('Choose a delivery method to continue.');
        return false;
      }
      setStatus('');
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not check delivery options.', true);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function preparePaymentMethods(replace = false) {
    if (cart.needs_shipping && (!cart.shipping_rates?.length ||
        cart.shipping_rates.some((shippingPackage) => !shippingPackage.shipping_rates.some((rate) => rate.selected)))) {
      setStatus('Choose an available delivery method to continue.', true);
      return;
    }
    const config = cart.extensions?.wokiee_paypal;
    const key = JSON.stringify(config && { ...config, order_id: '' });
    if (config && key !== paypalConfigKey) {
      setBusy(true);
      setStatus('Checking available payment methods…');
      try {
        paypal = await preparePayPal(config);
        paypalConfigKey = paypal.available.size ? key : '';
      } finally { setBusy(false); }
    }
    navigateStep(2, replace);
    renderPaymentMethods();
  }

  deliveryForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (requestBusy) return;
    if (editingAddress) {
      setStatus('Save the address before continuing.', true);
      return;
    }
    if (!deliveryPrepared) {
      if (!await prepareDelivery()) return;
      await preparePaymentMethods();
      return;
    }
    try {
      if (addressSession?.user) {
        setBusy(true);
        await saveAccountAddresses(addressSession, currentAddresses());
      } else {
        saveGuestDraft();
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not save your addresses.', true);
      return;
    } finally {
      if (requestBusy) setBusy(false);
    }
    await preparePaymentMethods();
  });

  billingSame.addEventListener('change', () => {
    billingFields.hidden = billingSame.checked;
    if (!billingSame.checked) setAddress('billing_', readAddress());
    deliveryPrepared = false;
    furthestStep = 1;
  });

  phoneInput.addEventListener('input', () => { phoneEdited = true; });
  phoneCountry.addEventListener('change', () => { phoneEdited = true; });
  deliveryForm.querySelectorAll<HTMLSelectElement>('select[name$="country"]').forEach((country) => {
    if (country === phoneCountry) return;
    country.addEventListener('change', () => {
      const fieldName = country.name === 'country' ? 'state' : 'billing_state';
      const state = deliveryForm.elements.namedItem(fieldName) as HTMLInputElement | HTMLSelectElement;
      installStates(country, state);
      if (country.name === 'country' && !phoneInput.value.trim()) setPhoneCountry(country.value);
      deliveryPrepared = false;
    });
  });
  deliveryForm.addEventListener('input', (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('[data-shipping-rates]')) return;
    if (target === emailInput) {
      deliveryPrepared = false;
      furthestStep = 1;
      return;
    }
    app!.querySelector('.checkout-free-shipping-hint')?.remove();
    deliveryPrepared = false;
    furthestStep = 1;
    saveGuestDraft();
  });
  deliveryForm.addEventListener('change', (event) => {
    if ((event.target as HTMLElement).closest('[data-shipping-rates]')) return;
    app!.querySelector('.checkout-free-shipping-hint')?.remove();
    saveGuestDraft();
  });

  paymentForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const selected = paymentForm.querySelector<HTMLInputElement>('[name="payment_method"]:checked');
    if (cart.needs_payment && !selected) {
      setStatus('Choose a payment method to continue.', true);
      return;
    }
    selectedPayment = selected?.value || '';
    customerNote = (paymentForm.elements.namedItem('customer_note') as HTMLTextAreaElement).value.trim();
    await showReview();
  });

  async function showReview() {
    customerNote = customerNoteField.value.trim();
    renderReview();
    navigateStep(3);
    const mount = ++paymentMount;
    const method = selectedPayment;
    const isPayPal = method.startsWith('ppcp');
    const reviewDetails = providerContainer.closest<HTMLElement>('.checkout-review-details');
    reviewDetails?.classList.toggle('has-card-payment', method === 'ppcp_card');
    reviewDetails?.classList.toggle('has-paypal-button', method === 'ppcp');
    app!.querySelector<HTMLButtonElement>('[data-place-order]')!.hidden = isPayPal;
    providerContainer.hidden = !isPayPal;
    providerContainer.replaceChildren();
    if (!isPayPal || !paypal) return;
    const message = document.createElement('p');
    message.role = 'status';
    message.textContent = 'Loading secure payment…';
    providerContainer.append(message);
    const billing = currentAddresses().billing;
    try {
      const host = document.createElement('div');
      providerContainer.replaceChildren(host);
      await paypal.mount(
        method, host,
        (Number(reviewedTotal) / 10 ** (cart.totals?.currency_minor_unit ?? 2)).toFixed(cart.totals?.currency_minor_unit ?? 2),
        async () => {
          if (mount !== paymentMount || step !== 3) throw new Error('Review your order again.');
          const result = await api<StoreCart>({
            action: 'paypalCreateOrder', payment_method: method, expected_total: reviewedTotal,
          });
          const id = result.extensions?.wokiee_paypal?.order_id;
          if (!id) throw new Error('Could not initialize payment. Please try again.');
          return id;
        },
        async (id) => {
          if (mount !== paymentMount || step !== 3) throw new Error('Review your order again.');
          await placeOrder([{ key: `${method}_paypal_order_id`, value: id }]);
        },
        (message) => { if (mount === paymentMount) setStatus(message, true); },
        {
          addressLine1: billing.address_1 || '', addressLine2: billing.address_2 || '',
          adminArea1: billing.state || '', adminArea2: billing.city || '',
          postalCode: billing.postcode || '', countryCode: billing.country || '',
        },
      );
    } catch (error) {
      if (mount === paymentMount) setStatus(error instanceof Error ? error.message : 'Could not load secure payment.', true);
    }
  }

  app.querySelectorAll<HTMLButtonElement>('[data-next-step]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!cart.items?.length) {
        window.location.assign('/shop');
        return;
      }
      navigateStep(1);
      if (!deliveryPrepared && deliveryFormIsValid()) void prepareDelivery(true);
    });
  });
  app.querySelectorAll<HTMLButtonElement>('[data-previous-step]').forEach((button) => {
    button.addEventListener('click', () => {
      navigateStep(Math.max(0, step - 1));
    });
  });
  steps.forEach((item) => {
    const target = Number(item.dataset.stepTarget);
    const activate = () => {
      if (step === 4 || target > step || target === step) return;
      navigateStep(target);
      if (target === 3) void showReview();
    };
    item.addEventListener('click', activate);
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activate();
      }
    });
  });
  async function placeOrder(paymentData: { key: string; value: string }[] = []) {
    if (requestBusy) return;
    setBusy(true);
    setStatus('Placing your order…');
    try {
      const shipping = readAddress();
      const billing = billingSame.checked ? { ...shipping } : readAddress('billing_');
      if (!billingSame.checked) {
        billing.email = shipping.email;
        billing.phone = shipping.phone;
      }
      const result = await api<{
        order_number?: string;
        status?: string;
        payment_result?: { redirect_url?: string; payment_status?: string } | null;
      }>({
        action: 'placeOrder',
        billing_address: billing,
        shipping_address: shipping,
        payment_method: selectedPayment,
        payment_data: paymentData,
        expected_total: reviewedTotal,
        customer_note: customerNote,
      });
      if (result.payment_result?.payment_status === 'failure' ||
          (selectedPayment.startsWith('ppcp') && !['success', 'pending'].includes(result.payment_result?.payment_status || ''))) {
        throw new Error('Payment was not completed. Please try again.');
      }
      const redirect = result.payment_result?.redirect_url;
      if (redirect) {
        const target = new URL(redirect, window.location.href);
        if (target.protocol !== 'https:' && target.origin !== window.location.origin) {
          throw new Error('The payment provider returned an invalid address.');
        }
        window.location.assign(target.href);
        return;
      }
      app!.querySelector<HTMLElement>('[data-order-number]')!.textContent = result.order_number ? `#${result.order_number}` : '';
      const trackingLink = app!.querySelector<HTMLAnchorElement>('[data-order-tracking]')!;
      const trackingUrl = new URL('/order-tracking', window.location.origin);
      if (result.order_number) trackingUrl.searchParams.set('order', result.order_number);
      trackingLink.href = trackingUrl.pathname + trackingUrl.search;
      const message = app!.querySelector<HTMLElement>('[data-order-message]')!;
      message.textContent = result.status === 'pending'
        ? 'Your order has been received. Payment instructions will follow from the store.'
        : 'Your order has been received. Order details have been sent to your email.';
      sessionStorage.removeItem('cart-order-note');
      navigateStep(4, true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Your order could not be placed. Please try again.', true);
      throw error;
    } finally {
      setBusy(false);
    }
  }
  app.querySelector<HTMLButtonElement>('[data-place-order]')!.addEventListener('click', () => {
    void placeOrder().catch(() => {});
  });

  async function initialize() {
    try {
      const [checkoutData, countries, savedAddresses] = await Promise.all([
        api<CheckoutData>(),
        fetch('/api/account/countries', { cache: 'no-store' }).then(async (response) => {
          const result = await response.json();
          if (!response.ok) throw new Error(result.message || 'Could not load country options.');
          return result as CountriesData;
        }),
        loadCheckoutAddresses(),
      ]);
      checkout = checkoutData;
      cart = checkout.__experimentalCart || {};
      customerNoteField.value = sessionStorage.getItem('cart-order-note') || '';
      countryData = countries;
      addressSession = savedAddresses;
      setupPhoneCountries();
      fillDeliveryForm();
      selectedAddressId = addressSession.book?.shipping || addressSession.book?.billing || '';
      const selectedAddress = addressSession.book?.addresses.find((address) => address.id === selectedAddressId);
      if (selectedAddress && !selectedAddress.phone) selectedAddress.phone = readAddress().phone;
      if (addressSession.book?.addresses.length && deliveryFormIsValid()) renderAddressCards();
      savedEmail = emailInput.value;
      renderEmailValue();
      const initialStep = requestedStep();
      if (!cart.items_count) {
        navigateStep(0, true);
        setLoading(false);
        content.hidden = false;
        setStatus('');
        renderAll();
        const next = app!.querySelector<HTMLButtonElement>('[data-next-step]')!;
        next.textContent = 'Shop products';
        return;
      }
      selectedPayment = checkout.payment_method || '';
      renderAll();
      setLoading(false);
      setStatus('');
      app!.removeAttribute('aria-busy');
      navigateStep(Math.min(initialStep, 1), true);
      if (initialStep >= 1 && deliveryFormIsValid()) {
        const ready = await prepareDelivery(true);
        if (initialStep >= 2 && ready) await preparePaymentMethods(true);
      }
    } catch (error) {
      setLoading(false);
      setStatus(error instanceof Error ? error.message : 'Could not load checkout. Please try again.', true);
      const retry = document.createElement('button');
      retry.className = 'checkout-button checkout-button-secondary';
      retry.type = 'button';
      retry.textContent = 'Reload checkout';
      retry.onclick = () => window.location.reload();
      status.append(' ', retry);
      app!.removeAttribute('aria-busy');
    }
  }
  renderSteps();
  setLoading(true);
  void initialize();
}
