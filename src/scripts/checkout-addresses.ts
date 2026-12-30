export interface Address {
  first_name?: string;
  last_name?: string;
  company?: string;
  address_1?: string;
  address_2?: string;
  city?: string;
  state?: string;
  postcode?: string;
  country?: string;
  email?: string;
  phone?: string;
}

interface SavedAddress extends Address { id: string; label: string }
interface AddressBook { version: number; addresses: SavedAddress[]; shipping: string; billing: string }
export interface CheckoutAddresses { shipping: Address; billing: Address; billingSame: boolean }
export interface AddressSession {
  user: { id: number; email: string } | null;
  addresses?: CheckoutAddresses;
}

const storageKey = 'wokiee-guest-checkout-addresses';
const addressFields = [
  'first_name', 'last_name', 'company', 'address_1', 'address_2',
  'city', 'state', 'postcode', 'country', 'phone',
] as const;

async function accountRequest<T>(action: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`/api/account/${action}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Could not save your addresses. Please try again.');
  return result;
}

function cleanStoredAddress(value: unknown): Address {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const address: Address = {};
  for (const field of [...addressFields, 'email'] as const) {
    const entry = (value as Record<string, unknown>)[field];
    if (typeof entry === 'string') address[field] = entry.slice(0, 200);
  }
  return address;
}

export function sameAddress(first: Address, second: Address) {
  return addressFields.every((field) => (first[field] || '') === (second[field] || ''));
}

export function readGuestCheckoutAddresses(): CheckoutAddresses | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (saved?.version === 1 && typeof saved.billingSame === 'boolean') {
      return {
        shipping: cleanStoredAddress(saved.shipping),
        billing: cleanStoredAddress(saved.billing),
        billingSame: saved.billingSame,
      };
    }
  } catch {
    // 浏览器存储不可用或旧数据损坏时，继续使用服务端地址。
  }
}

export async function loadCheckoutAddresses(): Promise<AddressSession> {
  const { user } = await accountRequest<AddressSession>('session');
  if (user) {
    const book = await accountRequest<AddressBook>('addresses');
    const billing = book.addresses.find((address) => address.id === book.billing);
    const shipping = book.addresses.find((address) => address.id === book.shipping);
    if (!billing && !shipping) return { user };
    const delivery = { ...(shipping || billing), email: billing?.email || user.email };
    delivery.phone ||= billing?.phone || '';
    const invoice = { ...(billing || shipping), email: delivery.email, phone: delivery.phone };
    return { user, addresses: { shipping: delivery, billing: invoice, billingSame: sameAddress(delivery, invoice) } };
  }
  const addresses = readGuestCheckoutAddresses();
  return addresses ? { user: null, addresses } : { user: null };
}

export function saveGuestAddresses(addresses: CheckoutAddresses): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ version: 1, ...addresses }));
    return true;
  } catch {
    return false;
  }
}

export async function saveAccountAddresses(session: AddressSession, addresses: CheckoutAddresses) {
  // 每次保存前重新确认身份，避免另一标签页切换账户后写入其他人的地址簿。
  const current = await accountRequest<AddressSession>('session');
  if (!current.user || current.user.id !== session.user?.id) {
    throw new Error('Your account has changed. Reload checkout before saving your addresses.');
  }
  let book = await accountRequest<AddressBook>('addresses');
  const types = addresses.billingSame ? ['shipping'] as const : ['shipping', 'billing'] as const;
  for (const type of types) {
    const address = addresses[type];
    const existing = book.addresses.find((saved) => sameAddress(saved, address));
    const defaultBilling = type === 'billing' || addresses.billingSame;
    const defaultShipping = type === 'shipping';
    if (existing && (!defaultBilling || book.billing === existing.id) && (!defaultShipping || book.shipping === existing.id)) continue;
    book = await accountRequest<AddressBook>('address', {
      ...address,
      id: existing?.id || '',
      label: existing?.label || (type === 'shipping' ? 'Delivery address' : 'Billing address'),
      operation: 'save',
      version: book.version,
      default_billing: defaultBilling,
      default_shipping: defaultShipping,
    });
  }
}
