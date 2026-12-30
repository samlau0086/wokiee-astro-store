import assert from 'node:assert/strict';
import {
  loadCheckoutAddresses, saveGuestAddresses, saveAccountAddresses,
} from '../src/scripts/checkout-addresses.ts';

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};
const key = 'wokiee-guest-checkout-addresses';
const shipping = { first_name: 'Taylor', last_name: 'Customer', address_1: '12 Market Street', country: 'US', state: 'CA', city: 'Oakland', postcode: '94612', phone: '555-0100', email: 'shopper@example.net' };
const billing = { ...shipping, address_1: '99 Invoice Street' };
const addresses = { shipping, billing, billingSame: false };
let user = null;
let book = { version: 0, addresses: [], shipping: '', billing: '' };
let writes = 0;
let conflict = false;
globalThis.fetch = async (url, options) => {
  if (url.endsWith('/session')) return Response.json({ user });
  assert.ok(user, 'Guests must not access account addresses');
  if (url.endsWith('/addresses')) return Response.json(book);
  assert.ok(url.endsWith('/address'));
  const input = JSON.parse(options.body);
  assert.equal(input.version, book.version);
  if (conflict) return Response.json({ message: 'Address book changed. Try again.' }, { status: 409 });
  const address = { ...input, id: input.id || `address-${++writes}` };
  book = {
    version: book.version + 1,
    addresses: [...book.addresses.filter((item) => item.id !== address.id), address],
    shipping: input.default_shipping ? address.id : book.shipping,
    billing: input.default_billing ? address.id : book.billing,
  };
  return Response.json(book);
};

assert.equal(saveGuestAddresses(addresses), true);
assert.deepEqual((await loadCheckoutAddresses()).addresses, addresses);
storage.set(key, '{invalid');
assert.deepEqual(await loadCheckoutAddresses(), { user: null });
storage.set(key, JSON.stringify({ version: 1, billingSame: false, shipping: { city: 12, country: 'US', address_1: 'x'.repeat(500) } }));
const cleaned = (await loadCheckoutAddresses()).addresses;
assert.equal(cleaned.shipping.city, undefined);
assert.equal(cleaned.shipping.address_1.length, 200);
const setItem = localStorage.setItem;
localStorage.setItem = () => { throw new Error('Storage blocked'); };
assert.equal(saveGuestAddresses(addresses), false);
localStorage.setItem = setItem;
saveGuestAddresses(addresses);

user = { id: 42, email: 'account@example.net' };
const session = await loadCheckoutAddresses();
assert.equal(session.addresses, undefined, 'Account must not inherit the guest draft');
await saveAccountAddresses(session, addresses);
assert.equal(writes, 2);
assert.notEqual(book.shipping, book.billing);
assert.equal(book.addresses.find((item) => item.id === book.shipping).address_1, shipping.address_1);
assert.equal(book.addresses.find((item) => item.id === book.billing).address_1, billing.address_1);
await saveAccountAddresses(session, addresses);
assert.equal(writes, 2, 'Repeated saves must reuse existing addresses');
const restored = await loadCheckoutAddresses();
assert.equal(restored.addresses.billingSame, false);
assert.equal(restored.addresses.billing.address_1, billing.address_1);
assert.equal(restored.addresses.shipping.state, 'CA');
assert.equal(storage.get(key), JSON.stringify({ version: 1, ...addresses }));

const previous = structuredClone(book);
conflict = true;
await assert.rejects(saveAccountAddresses(session, { ...addresses, shipping: { ...shipping, city: 'Changed' } }), /Address book changed/);
assert.deepEqual(book, previous);
conflict = false;
user = { id: 84, email: 'other@example.net' };
await assert.rejects(saveAccountAddresses(session, addresses), /account has changed/);
assert.deepEqual(book, previous);
user = null;
assert.deepEqual((await loadCheckoutAddresses()).addresses, addresses);
console.log('地址保存验证通过，覆盖游客草稿、损坏与禁用存储、账户隔离、双地址、去重、版本冲突和身份变更。');
