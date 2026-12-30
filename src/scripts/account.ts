import { readGuestCheckoutAddresses } from './checkout-addresses';

interface Customer { id: number; email: string; first_name: string; last_name: string; display_name: string; }
interface Address {
  id: string; label: string; first_name: string; last_name: string; company: string;
  address_1: string; address_2: string; city: string; state: string; postcode: string; country: string; phone: string; email?: string;
}
interface AddressBook { version: number; addresses: Address[]; billing: string; shipping: string; }
interface Tracking { carrier: string; number: string; url: string; }
interface Order {
  id: number; number: string; date: string; status: string; statusKey: string; total: string; currency: string; tracking: Tracking[];
  items?: { name: string; quantity: number; total: string; image: string; options: string }[];
  totals?: { label: string; value: string }[]; billing?: Address; shipping?: Address; payment?: string;
}
interface Session { user: Customer | null; registration?: boolean; }

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const money = (value: string, currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency }).format(Number(value));
const safeUrl = (value: string) => {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? escape(url.href) : ''; } catch { return ''; }
};

async function api<T>(action: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`/api/account/${action}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin', cache: 'no-store',
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && action === 'tracking' && customer) {
      customer = null;
      renderTracking(String(body?.order || ''));
      throw new Error('Your session has expired. Enter the billing email used at checkout to track your order.');
    }
    if (response.status === 401 && !['login', 'tracking'].includes(action) && !location.pathname.includes('/account/login') && location.pathname !== '/order-tracking') {
      location.assign(`/account/login?redirect=${encodeURIComponent(location.pathname)}`);
    }
    throw new Error(result.message || 'The request failed. Please try again.');
  }
  return result;
}

const sessionRequest = api<Session>('session');
document.querySelectorAll<HTMLElement>('[data-account-menu]').forEach((menu) => {
  const trigger = menu.querySelector<HTMLButtonElement>('[data-account-trigger]')!;
  const popup = menu.querySelector<HTMLElement>('.account-popup')!;
  let timer: ReturnType<typeof setTimeout>;
  let openedByHover = false;
  const show = (open: boolean) => {
    popup.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (!open) openedByHover = false;
  };
  trigger.addEventListener('click', () => {
    show(openedByHover || popup.hidden);
    openedByHover = false;
  });
  menu.querySelector<HTMLButtonElement>('[data-account-close]')?.addEventListener('click', () => {
    show(false);
    trigger.focus();
  });
  menu.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse') {
      clearTimeout(timer);
      openedByHover = popup.hidden;
      show(true);
    }
  });
  menu.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') timer = setTimeout(() => show(false), 180);
  });
  menu.addEventListener('focusout', (event) => {
    if (!menu.contains(event.relatedTarget as Node)) show(false);
  });
  document.addEventListener('click', (event) => { if (!menu.contains(event.target as Node)) show(false); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !popup.hidden) { show(false); trigger.focus(); }
  });
  sessionRequest.then(({ user, registration }) => {
    menu.querySelector<HTMLElement>('[data-account-guest]')!.hidden = !!user;
    menu.querySelector<HTMLElement>('[data-account-member]')!.hidden = !user;
    menu.querySelector<HTMLElement>('[data-account-logout]')!.hidden = !user;
    if (registration === false) menu.querySelector<HTMLAnchorElement>('a[href="/account/register"]')!.hidden = true;
    if (user) menu.querySelector<HTMLElement>('[data-account-greeting]')!.textContent = user.first_name || user.display_name || 'Account';
  }).catch(() => {
    menu.querySelector<HTMLElement>('[data-account-menu-status]')!.textContent = 'Account is temporarily unavailable. Please try again.';
  });
});

const mobileAccount = document.querySelector<HTMLElement>('[data-mobile-account]');
if (mobileAccount) {
  sessionRequest.then(({ user, registration }) => {
    mobileAccount.querySelector<HTMLElement>('[data-mobile-register]')!.hidden = !!user || registration === false;
    mobileAccount.querySelector<HTMLElement>('[data-account-logout]')!.hidden = !user;
    const primary = mobileAccount.querySelector<HTMLAnchorElement>('[data-mobile-account-primary]')!;
    primary.href = user ? '/account' : '/account/login';
    primary.textContent = user ? 'My account' : 'Sign in to Wokiee';
  }).catch(() => {
    mobileAccount.querySelector<HTMLElement>('[data-account-menu-status]')!.textContent = 'Account is temporarily unavailable. Please try again.';
  });
}

document.querySelectorAll<HTMLButtonElement>('[data-account-logout]').forEach((button) => {
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await api('logout', {}); location.assign('/account/login'); }
    catch (error) {
      const status = button.closest('[data-mobile-account], [data-account-menu]')?.querySelector<HTMLElement>('[data-account-menu-status]')
        || document.querySelector<HTMLElement>('#account-status');
      if (status) status.textContent = (error as Error).message;
      button.disabled = false;
    }
  });
});

const page = document.querySelector<HTMLElement>('[data-account-page]');
const content = document.querySelector<HTMLElement>('#account-content');
const status = document.querySelector<HTMLElement>('#account-status');
let customer: Customer | null = null;
let addressBook: AddressBook;
let countries: Record<string, string> = {};
let states: Record<string, Record<string, string> | []> = {};

function notify(message: string, error = false, target = status) {
  if (!target) return;
  target.textContent = message;
  target.toggleAttribute('data-error', error);
  if (message && error) target.focus();
}

function field(name: string, label: string, value = '', type = 'text', required = true, autocomplete = name.replaceAll('_', '-')) {
  return `<label class="account-field"><span>${escape(label)}</span><input name="${name}" type="${type}" value="${escape(value)}" ${required ? 'required' : ''} ${type === 'password' ? 'minlength="12" maxlength="256"' : 'maxlength="200"'} autocomplete="${autocomplete}"></label>`;
}

function passwordField(name: string, label: string, current = false) {
  return field(name, label, '', 'password', true, current ? 'current-password' : 'new-password').replace(current ? 'minlength="12" ' : '__unused__', '');
}

function bindForm(id: string, submit: (data: Record<string, unknown>, form: HTMLFormElement) => Promise<void>, target = status) {
  const form = document.getElementById(id) as HTMLFormElement;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    notify('', false, target);
    try { await submit(Object.fromEntries(new FormData(form)), form); }
    catch (error) { notify((error as Error).message, true, target); }
    finally { button.disabled = false; form.removeAttribute('aria-busy'); }
  });
}

function redirectAfterLogin() {
  const candidate = new URLSearchParams(location.search).get('redirect') || '/account';
  try {
    const url = new URL(candidate, location.origin);
    location.assign(url.origin === location.origin && !/^\/account\/(login|register|reset-password)/.test(url.pathname) ? url.pathname + url.search : '/account');
  } catch { location.assign('/account'); }
}

async function renderAuth(section: string, registration = true) {
  if (!content) return;
  if (section === 'register' && !registration) {
    content.innerHTML = '<p>Account registration is currently closed.</p><a class="account-text-link" href="/account/login">Sign in</a>';
    return;
  }
  let fields = '';
  let footer = '';
  let button = '';
  if (section === 'login') {
    const tabs = registration
      ? `<div class="account-auth-tabs" role="tablist" aria-label="Account access"><a role="tab" data-account-auth-tab aria-selected="true" href="/account/login${location.search}">Sign in</a><a role="tab" data-account-auth-tab aria-selected="false" href="/account/register${location.search}">Create account</a></div>`
      : '';
    fields = field('email', 'Email', '', 'email', true, 'username') + passwordField('password', 'Password', true)
      + '<div class="account-form-row"><label class="account-checkbox"><input type="checkbox" name="remember">Remember me</label><a href="/account/forgot-password">Forgot password?</a></div>';
    button = 'Sign in';
    footer = '';
    fields = tabs + fields;
  } else if (section === 'register') {
    const tabs = `<div class="account-auth-tabs" role="tablist" aria-label="Account access"><a role="tab" data-account-auth-tab aria-selected="false" href="/account/login${location.search}">Sign in</a><a role="tab" data-account-auth-tab aria-selected="true" href="/account/register${location.search}">Create account</a></div>`;
    fields = `<div class="account-fields">${field('first_name', 'First name', '', 'text', true, 'given-name')}${field('last_name', 'Last name', '', 'text', true, 'family-name')}</div>`
      + field('email', 'Email', '', 'email', true, 'email') + passwordField('password', 'Password (12 characters minimum)') + passwordField('confirm_password', 'Confirm password');
    button = 'Create account';
    footer = '';
    fields = tabs + fields;
  } else if (section === 'forgot-password') {
    fields = '<p class="account-muted" style="margin-bottom:20px">Enter your account email to receive a password reset link.</p>' + field('email', 'Email', '', 'email', true, 'email');
    button = 'Send reset link';
    footer = '<a href="/account/login">Back to sign in</a>';
  } else if (section === 'reset-password') {
    fields = passwordField('password', 'New password (12 characters minimum)') + passwordField('confirm_password', 'Confirm new password');
    button = 'Reset password';
    footer = '<a href="/account/login">Back to sign in</a>';
  } else {
    content.innerHTML = '<p class="account-muted">We are verifying your email address.</p>';
    try {
      const query = new URLSearchParams(location.search);
      const result = await api<{ message?: string }>('verify-email', { key: query.get('key'), login: query.get('login') });
      history.replaceState(null, '', location.pathname);
      content.innerHTML = `<div class="account-empty"><h2>Email verified</h2><p class="account-muted">${escape(result.message || 'Your email address has been verified.')}</p><a class="account-button" href="/account">Continue to account</a></div>`;
    } catch (error) {
      history.replaceState(null, '', location.pathname);
      content.innerHTML = `<div class="account-empty"><h2>Verification failed</h2><p class="account-muted">${escape((error as Error).message)}</p><a class="account-text-link" href="/account/login">Back to sign in</a></div>`;
    }
    return;
  }
  content.innerHTML = `<form id="account-auth-form" class="account-form">${fields}<button class="account-button" type="submit">${button}</button><p class="account-form-footer">${footer}</p></form>`;
  content.querySelectorAll<HTMLAnchorElement>('[data-account-auth-tab]').forEach((tab) => {
    tab.addEventListener('click', (event) => {
      event.preventDefault();
      const target = tab.pathname.endsWith('/register') ? 'register' : 'login';
      if (target === section) return;
      switchAuthTab(target, registration, tab.href);
    });
  });
  bindForm('account-auth-form', async (data, form) => {
    data.remember = !!data.remember;
    if (section === 'register' && data.password !== data.confirm_password) throw new Error('The passwords do not match.');
    if (section === 'reset-password') {
      if (data.password !== data.confirm_password) throw new Error('The passwords do not match.');
      const query = new URLSearchParams(location.search);
      data.key = query.get('key');
      data.login = query.get('login');
    }
    const result = await api<{ message?: string; cartWarning?: string }>(section, data);
    if (section === 'login' || section === 'register') {
      if (result.cartWarning) sessionStorage.setItem('account-cart-warning', result.cartWarning);
      if (section === 'register' && result.message) sessionStorage.setItem('account-verification-notice', result.message);
      redirectAfterLogin();
    } else {
      notify(result.message || 'Your request has been received.');
      form.reset();
      if (section === 'reset-password') {
        history.replaceState(null, '', '/account/reset-password');
        form.querySelector<HTMLButtonElement>('button')!.hidden = true;
      }
    }
  });
}

function switchAuthTab(section: 'login' | 'register', registration: boolean, href?: string) {
  if (!page || !content || (section === 'register' && !registration)) return;
  if (href) history.pushState(null, '', href);
  page.dataset.section = section;
  const title = section === 'login' ? 'Sign in' : 'Create account';
  page.querySelector('h1')!.textContent = title;
  const breadcrumb = page.querySelector<HTMLElement>('.site-breadcrumb [aria-current="page"]');
  if (breadcrumb) breadcrumb.textContent = title;
  document.title = `${title} | Wokiee`;
  void renderAuth(section, registration);
}

window.addEventListener('popstate', () => {
  const section = location.pathname.endsWith('/register') ? 'register' : location.pathname.endsWith('/login') ? 'login' : null;
  if (section && page?.dataset.section !== section) {
    void switchAuthTab(section, true);
  }
});

function orderBadge(order: Order) {
  return `<span class="account-badge" data-state="${escape(order.statusKey)}">${escape(order.status)}</span>`;
}

function trackingMarkup(order: Order) {
  return `<div class="account-tracking"><h3>Shipment tracking</h3>${order.tracking.length ? order.tracking.map((item) => `<div class="account-tracking-item"><p>${escape(item.carrier || 'Shipment')}</p><p>${escape(item.number)}</p>${safeUrl(item.url) ? `<a class="account-text-link" href="${safeUrl(item.url)}" target="_blank" rel="noopener noreferrer">Track shipment</a>` : ''}</div>`).join('') : '<p class="account-muted">Tracking information has not been added to this order yet.</p>'}</div>`;
}

async function renderOrders(currentPage = 1) {
  const result = await api<{ orders: Order[]; pages: number; page: number; total: number }>(`orders?page=${currentPage}`);
  if (!content) return;
  if (!result.orders.length) {
    content.innerHTML = '<div class="account-empty"><h2>Your orders</h2><p>You have no orders yet.</p><a class="account-button" href="/shop">Start shopping</a></div>';
    return;
  }
  content.innerHTML = `<div class="account-section-head"><h2>Your orders</h2><span class="account-muted">${result.total} order${result.total === 1 ? '' : 's'}</span></div>
    <div class="account-table-wrap"><table class="account-table"><thead><tr><th>Order</th><th class="account-order-date">Date</th><th>Status</th><th>Total</th><th><span class="sr-only">Details</span></th></tr></thead><tbody>
    ${result.orders.map((order) => `<tr><td><a class="account-text-link" href="/account/orders/${order.id}">#${escape(order.number)}</a></td><td class="account-order-date">${escape(order.date)}</td><td>${orderBadge(order)}</td><td>${escape(money(order.total, order.currency))}</td><td><a class="account-text-link" href="/account/orders/${order.id}">View</a></td></tr>`).join('')}
    </tbody></table></div>
    <div class="account-pagination"><button type="button" data-page="${currentPage - 1}" ${currentPage <= 1 ? 'hidden' : ''}>Previous</button><span>Page ${currentPage} of ${result.pages}</span><button type="button" data-page="${currentPage + 1}" ${currentPage >= result.pages ? 'hidden' : ''}>Next</button></div>`;
  content.querySelectorAll<HTMLButtonElement>('[data-page]').forEach((button) => button.addEventListener('click', async () => {
    button.disabled = true;
    try { await renderOrders(Number(button.dataset.page)); } catch (error) { notify((error as Error).message, true); button.disabled = false; }
  }));
}

function addressLines(address?: Address) {
  if (!address?.address_1) return '<p class="account-muted">No address provided.</p>';
  const lines = [
    `${address.first_name || ''} ${address.last_name || ''}`.trim(), address.company, address.address_1, address.address_2,
    [address.city, address.state, address.postcode].filter(Boolean).join(', '),
    countries[address.country] || address.country, address.phone,
  ];
  return lines.filter(Boolean).map(escape).join('<br>');
}

async function renderOrder(id: string) {
  const { order } = await api<{ order: Order }>(`orders?id=${id}`);
  if (!content) return;
  content.innerHTML = `<a class="account-text-link" href="/account/orders">Back to orders</a>
    <div class="account-section-head" style="margin-top:24px"><div><h2>Order #${escape(order.number)}</h2><p class="account-muted">Placed on ${escape(order.date)}</p></div>${orderBadge(order)}</div>
    <div class="account-order-items">${order.items!.map((item) => `<div class="account-order-item">${safeUrl(item.image) ? `<img src="${safeUrl(item.image)}" alt="" loading="lazy">` : '<span></span>'}<div><p>${escape(item.name)}</p><p class="account-muted">${escape(item.options)}</p><p class="account-muted">Quantity ${item.quantity}</p></div><span>${escape(money(item.total, order.currency))}</span></div>`).join('')}</div>
    <dl class="account-order-summary">${order.totals!.map((total) => `<div><dt>${escape(total.label.replace(/:$/, ''))}</dt><dd>${escape(total.value)}</dd></div>`).join('')}</dl>
    ${trackingMarkup(order)}
    <div class="account-order-addresses"><section><h3>Shipping address</h3><address>${addressLines(order.shipping)}</address></section><section><h3>Billing address</h3><address>${addressLines(order.billing)}</address></section></div>`;
}

function renderProfile() {
  if (!content || !customer) return;
  content.innerHTML = `<h2>Account details</h2><form id="account-profile-form" class="account-form">
    <div class="account-fields">${field('first_name', 'First name', customer.first_name, 'text', false, 'given-name')}${field('last_name', 'Last name', customer.last_name, 'text', false, 'family-name')}</div>
    ${field('display_name', 'Display name', customer.display_name, 'text', true, 'nickname')}${field('email', 'Email', customer.email, 'email', true, 'email')}
    <div class="account-divider"><h3>Password & security</h3><p class="account-muted" style="margin-bottom:20px">Enter your current password to change your email or password. Leave the new password fields empty to keep your current password.</p>
    ${passwordField('current_password', 'Current password', true).replace(' required', '')}
    ${passwordField('password', 'New password (12 characters minimum)').replace(' required', '')}
    ${passwordField('confirm_password', 'Confirm new password').replace(' required', '')}</div>
    <button type="submit" class="account-button">Save changes</button></form>`;
  bindForm('account-profile-form', async (data, form) => {
    if (data.password !== data.confirm_password) throw new Error('The new passwords do not match.');
    const result = await api<{ user: Customer }>('profile', data);
    customer = result.user;
    form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => { input.value = ''; });
    notify('Your profile has been updated.');
  });
}

function renderTracking(orderNumber = new URLSearchParams(location.search).get('order') || '') {
  if (!content) return;
  const addresses = customer ? undefined : readGuestCheckoutAddresses();
  const billingEmail = addresses?.billing.email || addresses?.shipping.email || '';
  content.innerHTML = `<form id="account-tracking-form" class="account-form"><p class="account-muted" style="margin-bottom:24px">${customer ? 'Enter your order number.' : 'Enter your order number and the billing email used at checkout.'}</p>
    ${field('order', 'Order number', orderNumber, 'text', true, 'off')}${customer ? '' : field('email', 'Billing email', billingEmail, 'email', true, 'email')}
    <button type="submit" class="account-button">Track order</button></form><div id="account-tracking-result" aria-live="polite"></div>`;
  bindForm('account-tracking-form', async (data) => {
    const output = document.getElementById('account-tracking-result')!;
    output.innerHTML = '';
    const { order } = await api<{ order: Order }>('tracking', data);
    output.innerHTML = `<div class="account-section-head account-divider"><div><h2>Order #${escape(order.number)}</h2><p class="account-muted">Placed on ${escape(order.date)}</p></div>${orderBadge(order)}</div>${trackingMarkup(order)}`;
  });
}

async function renderAddresses() {
  const [book, options] = await Promise.all([
    api<AddressBook>('addresses'), api<{ countries: Record<string, string>; states: typeof states }>('countries'),
  ]);
  addressBook = book;
  countries = options.countries;
  states = options.states;
  drawAddresses();
}

function drawAddresses() {
  if (!content) return;
  content.innerHTML = `<div class="account-section-head"><h2>Saved addresses</h2><button type="button" class="account-button" data-address-add>Add address</button></div>
    ${addressBook.addresses.length ? `<div class="account-addresses">${addressBook.addresses.map((address) => `<article class="account-address">
    <h3>${escape(address.label || 'Address')}</h3><div class="account-address-defaults">${addressBook.shipping === address.id ? '<span class="account-badge">Default shipping</span>' : ''}${addressBook.billing === address.id ? '<span class="account-badge">Default billing</span>' : ''}</div>
    <address>${addressLines(address)}</address><div class="account-actions"><button type="button" data-address-edit="${escape(address.id)}">Edit</button><button type="button" class="account-delete" data-address-delete="${escape(address.id)}">Delete</button></div>
    <div class="account-actions">${addressBook.shipping !== address.id ? `<button type="button" data-address-default="${escape(address.id)}" data-type="shipping">Set default shipping</button>` : ''}${addressBook.billing !== address.id ? `<button type="button" data-address-default="${escape(address.id)}" data-type="billing">Set default billing</button>` : ''}</div></article>`).join('')}</div>` : '<div class="account-empty"><p>You have no saved addresses yet.</p></div>'}
    <dialog id="account-address-dialog" class="account-modal" aria-labelledby="account-address-title"><div class="account-section-head"><h2 id="account-address-title">Add address</h2><button type="button" class="account-modal-close" aria-label="Close address form">×</button></div><p id="account-address-status" class="account-form-status" role="status" tabindex="-1"></p><div id="account-address-fields"></div></dialog>`;
  content.querySelector('[data-address-add]')!.addEventListener('click', () => editAddress());
  content.querySelectorAll<HTMLButtonElement>('[data-address-edit]').forEach((button) => button.addEventListener('click', () => editAddress(addressBook.addresses.find((address) => address.id === button.dataset.addressEdit))));
  content.querySelectorAll<HTMLButtonElement>('[data-address-delete], [data-address-default]').forEach((button) => button.addEventListener('click', async () => {
    const deleting = !!button.dataset.addressDelete;
    if (deleting && !confirm('Delete this address? If it is a default address, another saved address will become the default.')) return;
    button.disabled = true;
    try {
      addressBook = await api<AddressBook>('address', { operation: deleting ? 'delete' : 'default', id: button.dataset.addressDelete || button.dataset.addressDefault, type: button.dataset.type, version: addressBook.version });
      drawAddresses();
      notify(deleting ? 'Address deleted.' : 'Default address updated.');
    } catch (error) { notify((error as Error).message, true); button.disabled = false; }
  }));
}

async function editAddress(address?: Address) {
  const { enhanceAddressSelect, sortCountries } = await import('./address-select');
  const dialog = document.getElementById('account-address-dialog') as HTMLDialogElement;
  const title = document.getElementById('account-address-title')!;
  title.textContent = address ? 'Edit address' : 'Add address';
  const values = address || {} as Address;
  const country = values.country || '';
  const countryOptions = sortCountries(countries).map(([code, label]) => `<option value="${escape(code)}" ${code === country ? 'selected' : ''}>${escape(label)}</option>`).join('');
  document.getElementById('account-address-fields')!.innerHTML = `<form id="account-address-form" class="account-form">
    ${field('label', 'Address label', values.label || '', 'text', true, 'off')}
    <div class="account-fields">${field('first_name', 'First name', values.first_name, 'text', true, 'given-name')}${field('last_name', 'Last name', values.last_name, 'text', true, 'family-name')}</div>
    ${field('company', 'Company (optional)', values.company, 'text', false, 'organization')}
    <label class="account-field"><span>Country / region</span><select name="country" required autocomplete="country"><option value="">Select country / region</option>${countryOptions}</select></label>
    ${field('address_1', 'Street address', values.address_1, 'text', true, 'address-line1')}${field('address_2', 'Apartment, suite, etc. (optional)', values.address_2, 'text', false, 'address-line2')}
    <div class="account-fields">${field('city', 'City', values.city, 'text', false, 'address-level2')}<div id="account-state-field"></div></div>
    <div class="account-fields">${field('postcode', 'Postal / ZIP code', values.postcode, 'text', false, 'postal-code')}${field('phone', 'Phone', values.phone, 'tel', false, 'tel')}</div>
    <label class="account-checkbox"><input type="checkbox" name="default_shipping" ${!addressBook.shipping || addressBook.shipping === address?.id ? 'checked' : ''}>Use as default shipping address</label>
    <label class="account-checkbox"><input type="checkbox" name="default_billing" ${!addressBook.billing || addressBook.billing === address?.id ? 'checked' : ''}>Use as default billing address</label>
    <div class="account-actions" style="margin-top:16px"><button type="submit" class="account-button">Save address</button><button type="button" class="account-button account-button-secondary" data-address-cancel>Cancel</button></div></form>`;
  const form = document.getElementById('account-address-form') as HTMLFormElement;
  const countryInput = form.elements.namedItem('country') as HTMLSelectElement;
  const stateField = document.getElementById('account-state-field')!;
  let cleanupState: (() => void) | undefined;
  const updateStates = (selected = '') => {
    cleanupState?.();
    const options = states[countryInput.value];
    stateField.innerHTML = options && Object.keys(options).length
      ? `<label class="account-field"><span>State / province</span><select name="state" required autocomplete="address-level1"><option value="">Select state / province</option>${Object.entries(options).map(([code, label]) => `<option value="${escape(code)}" ${code === selected ? 'selected' : ''}>${escape(label)}</option>`).join('')}</select></label>`
      : field('state', 'State / province', selected, 'text', false, 'address-level1');
    const stateSelect = stateField.querySelector<HTMLSelectElement>('select');
    cleanupState = stateSelect ? enhanceAddressSelect(stateSelect) : undefined;
  };
  updateStates(values.state);
  countryInput.addEventListener('change', () => updateStates());
  const cleanupCountry = enhanceAddressSelect(countryInput, true);
  dialog.addEventListener('close', () => { cleanupCountry(); cleanupState?.(); }, { once: true });
  const close = () => dialog.close();
  dialog.querySelector('.account-modal-close')!.addEventListener('click', close, { once: true });
  form.querySelector('[data-address-cancel]')!.addEventListener('click', close);
  const dialogStatus = document.getElementById('account-address-status')!;
  notify('', false, dialogStatus);
  bindForm('account-address-form', async (data) => {
    addressBook = await api<AddressBook>('address', { ...data, operation: 'save', id: address?.id || '', version: addressBook.version, default_shipping: !!data.default_shipping, default_billing: !!data.default_billing });
    dialog.close();
    drawAddresses();
    notify('Address saved.');
    content?.querySelector<HTMLButtonElement>('[data-address-add]')?.focus();
  }, dialogStatus);
  dialog.showModal();
}

async function startAccount() {
  if (!page || !content) return;
  const section = page.dataset.section!;
  try {
    const session = await sessionRequest.catch((error) => {
      if (section === 'tracking') return { user: null } as Session;
      throw error;
    });
    customer = session.user;
    const authPage = ['login', 'register', 'forgot-password', 'reset-password', 'verify-email'].includes(section);
    if (!customer && !authPage && section !== 'tracking') {
      location.replace(`/account/login?redirect=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    if (customer && ['login', 'register'].includes(section)) { redirectAfterLogin(); return; }
    if (authPage) await renderAuth(section, session.registration);
    else if (section === 'tracking') renderTracking();
    else if (section === 'orders') await renderOrders();
    else if (section.startsWith('orders/')) await renderOrder(section.split('/')[1]);
    else if (section === 'profile') renderProfile();
    else if (section === 'addresses') await renderAddresses();
    else {
      content.innerHTML = `<h2>Hello, ${escape(customer!.first_name || customer!.display_name)}</h2><p class="account-muted">${escape(customer!.email)}</p>
        <div class="account-overview-links"><a href="/account/orders"><strong>Orders</strong><span class="account-muted">View orders and shipment details</span></a><a href="/account/addresses"><strong>Addresses</strong><span class="account-muted">Manage shipping and billing addresses</span></a><a href="/account/profile"><strong>Profile</strong><span class="account-muted">Update account details and password</span></a></div>`;
    }
    const warning = sessionStorage.getItem('account-cart-warning');
    if (warning) { notify(warning, true); sessionStorage.removeItem('account-cart-warning'); }
    const verificationNotice = sessionStorage.getItem('account-verification-notice');
    if (verificationNotice) { notify(verificationNotice); sessionStorage.removeItem('account-verification-notice'); }
  } catch (error) {
    content.innerHTML = '<p>We could not load this page.</p><button class="account-button" type="button" id="account-retry">Try again</button>';
    document.getElementById('account-retry')?.addEventListener('click', () => location.reload());
    notify((error as Error).message, true);
  } finally { content.removeAttribute('aria-busy'); }
}
void startAccount();
export {};
