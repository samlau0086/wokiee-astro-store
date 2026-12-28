import { matchesVariation, type VariationChoice } from '../lib/variations';

interface CartItem {
  key: string;
  quantity: number;
  total: string;
  product: { node: { name: string; slug: string; image?: { sourceUrl: string } } };
  variation?: { node?: { name: string } };
}
declare global {
  interface Window {
    openDrawer: (id: string) => void;
    closeDrawer: (id: string) => void;
  }
}
interface Cart {
  total: string;
  subtotal: string;
  discountTotal: string;
  appliedCoupons: { code: string }[];
  contents: { itemCount: number; nodes: CartItem[] };
}

let busy = false;
let cart: Cart | undefined;
let noticeTimer: ReturnType<typeof setTimeout>;
const text = (value: string) => new DOMParser().parseFromString(value, 'text/html').body.textContent || '';
const mutationButtons = document.querySelectorAll<HTMLButtonElement>('[data-add-product], #product-form button[type="submit"], [data-coupon-form] button');
mutationButtons.forEach((button) => { button.dataset.unavailable = String(button.disabled); });

function updateBusyState() {
  mutationButtons.forEach((button) => {
    button.disabled = busy || button.dataset.unavailable === 'true';
  });
  renderCart();
}

function notice(message: string) {
  const element = document.getElementById('store-status')!;
  element.textContent = text(message);
  element.classList.remove('hidden');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => element.classList.add('hidden'), 6000);
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, content = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text(content);
  node.className = className;
  return node;
}

function renderCart() {
  if (!cart) return;
  document.querySelectorAll('[data-cart-count]').forEach((node) => {
    node.textContent = String(cart!.contents.itemCount);
  });
  document.querySelectorAll<HTMLElement>('[data-cart-view]').forEach((view) => {
    view.querySelector('[data-cart-loading]')!.textContent = '';
    view.querySelector('[data-cart-subtotal]')!.textContent = text(cart!.subtotal);
    view.querySelector('[data-cart-discount]')!.textContent = text(cart!.discountTotal);
    view.querySelector('[data-cart-total]')!.textContent = text(cart!.total);
    view.querySelector<HTMLButtonElement>('[data-checkout]')!.disabled = busy || !cart!.contents.itemCount;
    const items = view.querySelector('[data-cart-items]')!;
    items.replaceChildren();
    if (!cart!.contents.nodes.length) items.append(element('p', 'Your cart is empty.', 'text-sm text-gray-500'));
    for (const item of cart!.contents.nodes) {
      const row = element('div', '', 'flex gap-4 border-b pb-4');
      const product = item.product.node;
      if (product.image) {
        const image = element('img', '', 'w-16 h-20 object-cover rounded');
        image.src = product.image.sourceUrl;
        image.alt = product.name;
        row.append(image);
      }
      const detail = element('div', '', 'flex-1 min-w-0 space-y-2 text-sm');
      const link = element('a', item.variation?.node?.name || product.name, 'font-semibold');
      link.href = `/product/${encodeURIComponent(product.slug)}`;
      detail.append(link, element('p', item.total));
      const controls = element('div', '', 'flex items-center gap-3');
      const minus = element('button', '−', 'border rounded px-3 py-1');
      minus.ariaLabel = 'Decrease quantity';
      minus.disabled = busy;
      minus.onclick = () => void act({ action: 'update', key: item.key, quantity: item.quantity - 1 });
      const plus = element('button', '+', 'border rounded px-3 py-1');
      plus.ariaLabel = 'Increase quantity';
      plus.disabled = busy;
      plus.onclick = () => void act({ action: 'update', key: item.key, quantity: item.quantity + 1 });
      const remove = element('button', 'Remove', 'text-gray-500 underline');
      remove.disabled = busy;
      remove.onclick = () => void act({ action: 'update', key: item.key, quantity: 0 });
      controls.append(minus, element('span', String(item.quantity)), plus, remove);
      detail.append(controls);
      row.append(detail);
      items.append(row);
    }
    const coupons = view.querySelector('[data-cart-coupons]')!;
    coupons.replaceChildren();
    for (const coupon of cart!.appliedCoupons || []) {
      const remove = element('button', `Remove coupon ${coupon.code}`, 'underline');
      remove.disabled = busy;
      remove.onclick = () => void act({ action: 'removeCoupon', code: coupon.code });
      coupons.append(remove);
    }
  });
}

async function request(input?: Record<string, unknown>) {
  const response = await fetch('/api/cart', input ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  } : { cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed. Please try again.');
  return data;
}

async function act(input: Record<string, unknown>) {
  if (busy) return;
  busy = true;
  updateBusyState();
  try {
    const data = await request(input);
    if (data.checkoutUrl) {
      window.location.assign(data.checkoutUrl);
      return;
    }
    cart = data.cart;
    if (input.action === 'add') {
      window.openDrawer('mini-cart');
      notice('Added to cart');
    }
  } catch (error) {
    notice(error instanceof Error ? error.message : 'Something went wrong. Please try again.');
  } finally {
    busy = false;
    updateBusyState();
  }
}

// 初始化与后续修改共用串行状态，避免首次会话与加购请求竞争。
busy = true;
updateBusyState();
request().then((data) => { cart = data.cart; }).catch(() => {
  document.querySelectorAll('[data-cart-loading]').forEach((node) => {
    node.replaceChildren(element('span', 'Could not load your cart. '));
    const retry = element('button', 'Try again', 'underline');
    retry.onclick = () => window.location.reload();
    node.append(retry);
  });
}).finally(() => { busy = false; updateBusyState(); });

document.querySelectorAll<HTMLButtonElement>('[data-add-product]').forEach((button) => {
  button.addEventListener('click', () => void act({
    action: 'add', productId: Number(button.dataset.addProduct), quantity: 1,
  }));
});

const productForm = document.querySelector<HTMLFormElement>('#product-form');
interface ProductImage {
  sourceUrl: string;
  thumbnailUrl?: string;
  altText?: string;
}
const productGallery = document.querySelector<HTMLElement>('.product-gallery');
const parentImages: ProductImage[] = JSON.parse(productGallery?.dataset.images || '[]');
const galleryControls = productGallery?.querySelector<HTMLElement>('[data-gallery-controls]');
const galleryMain = productGallery?.querySelector<HTMLElement>('.product-main-image');

function selectProductImage(sourceUrl?: string, altText?: string) {
  const main = document.querySelector<HTMLImageElement>('#product-image');
  if (!main) return;
  main.classList.toggle('hidden', !sourceUrl);
  productGallery?.querySelector('[data-product-image-empty]')?.classList.toggle('hidden', !!sourceUrl);
  if (sourceUrl) main.src = sourceUrl;
  else main.removeAttribute('src');
  main.alt = altText || productGallery?.dataset.productName || '';
  productGallery?.querySelectorAll<HTMLButtonElement>('[data-product-image]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.productImage === sourceUrl));
  });
}

function renderProductGallery(images: ProductImage[]) {
  const thumbnails = productGallery?.querySelector('.product-thumbnails');
  if (!thumbnails) return;
  thumbnails.replaceChildren();
  for (const [index, image] of images.entries()) {
    const button = element('button', '', 'product-thumbnail');
    button.type = 'button';
    button.dataset.productImage = image.sourceUrl;
    button.dataset.imageAlt = image.altText || productGallery?.dataset.productName || '';
    button.ariaLabel = `View image ${index + 1}`;
    const thumbnail = element('img');
    thumbnail.src = image.thumbnailUrl || image.sourceUrl;
    thumbnail.alt = '';
    button.append(thumbnail);
    thumbnails.append(button);
  }
  if (galleryControls) galleryControls.hidden = images.length < 2;
  selectProductImage(images[0]?.sourceUrl, images[0]?.altText);
}

function stepProductImage(step: number) {
  const buttons = [...(productGallery?.querySelectorAll<HTMLButtonElement>('[data-product-image]') || [])];
  if (buttons.length < 2) return;
  const current = buttons.findIndex((button) => button.getAttribute('aria-pressed') === 'true');
  const next = buttons[(Math.max(current, 0) + step + buttons.length) % buttons.length];
  selectProductImage(next.dataset.productImage, next.dataset.imageAlt);
}

productGallery?.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-product-image]');
  if (button) selectProductImage(button.dataset.productImage, button.dataset.imageAlt);
  const step = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-gallery-step]');
  if (step) stepProductImage(Number(step.dataset.galleryStep));
});
let touchStart: { x: number; y: number; id: number } | null = null;
galleryMain?.addEventListener('touchstart', (event) => {
  if (event.touches.length !== 1) { touchStart = null; return; }
  const touch = event.touches[0];
  touchStart = { x: touch.clientX, y: touch.clientY, id: touch.identifier };
}, { passive: true });
galleryMain?.addEventListener('touchend', (event) => {
  if (!touchStart || event.touches.length) { touchStart = null; return; }
  const touch = [...event.changedTouches].find((item) => item.identifier === touchStart?.id);
  if (touch) {
    const dx = touch.clientX - touchStart.x;
    const dy = touch.clientY - touchStart.y;
    if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.3) stepProductImage(dx < 0 ? 1 : -1);
  }
  touchStart = null;
}, { passive: true });
galleryMain?.addEventListener('touchcancel', () => { touchStart = null; }, { passive: true });
productForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  const values = new FormData(productForm);
  if (productForm.querySelector('[data-variation-matrix]') && !values.get('variationId')) {
    notice('Choose all product options.');
    return;
  }
  void act({
    action: 'add',
    productId: Number(productForm.dataset.productId),
    quantity: Number(values.get('quantity')),
    variationId: values.get('variationId') ? Number(values.get('variationId')) : undefined,
    variation: Array.from(values.entries())
      .filter(([name]) => name.startsWith('attribute:'))
      .map(([name, value]) => ({ attributeName: name.slice(10), attributeValue: String(value) })),
  });
});
const variationMatrix = productForm?.querySelector<HTMLElement>('[data-variation-matrix]');
if (variationMatrix) {
  const variations: VariationChoice[] = JSON.parse(variationMatrix.dataset.variationMatrix || '[]');
  const groups = [...variationMatrix.querySelectorAll<HTMLFieldSetElement>('[data-attribute-group]')];
  const available = variations.filter((variation) => variation.stockStatus !== 'OUT_OF_STOCK');
  const resolved = variationMatrix.querySelector<HTMLInputElement>('[data-resolved-variation]')!;
  const submit = productForm!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const selectedValues = () => Object.fromEntries(groups.flatMap((group) => {
    const selected = group.querySelector<HTMLInputElement>('input:checked');
    return selected ? [[group.dataset.attributeGroup!, selected.value]] : [];
  }));

  function updateGroupedOptions(changed?: HTMLInputElement) {
    // 更换图片属性时，保留可购买的尺码，并清除新颜色中缺货的已选尺码。
    if (changed?.name === `attribute:${variationMatrix!.dataset.imageAttribute}`) {
      for (const group of groups) {
        if (group.dataset.attributeGroup === variationMatrix!.dataset.imageAttribute) continue;
        const selected = group.querySelector<HTMLInputElement>('input:checked');
        if (selected && !available.some((variation) => matchesVariation(variation, selectedValues()))) selected.checked = false;
      }
    }
    const values = selectedValues();
    for (const group of groups) {
      const key = group.dataset.attributeGroup!;
      for (const option of group.querySelectorAll<HTMLInputElement>('[data-attribute-choice]')) {
        const otherValues = key === variationMatrix!.dataset.imageAttribute ? {} : { ...values };
        delete otherValues[key];
        option.disabled = !available.some((variation) => matchesVariation(variation, { ...otherValues, [key]: option.value }));
      }
      group.querySelector('[data-selected-attribute]')!.textContent = values[key] ? `: ${values[key]}` : '';
    }
    const selected = Object.keys(values).length === groups.length ? available.find((variation) => matchesVariation(variation, values)) : undefined;
    resolved.value = selected ? String(selected.id) : '';
    document.getElementById('product-price')!.textContent = selected?.price || variationMatrix!.dataset.basePrice || '';
    submit.dataset.unavailable = String(!selected);
    updateBusyState();

    if (changed?.name === `attribute:${variationMatrix!.dataset.imageAttribute}`) {
      const images: ProductImage[] = JSON.parse(changed.dataset.gallery || '[]');
      renderProductGallery(images.length ? images : parentImages);
    }
  }
  variationMatrix.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.hasAttribute('data-attribute-choice')) updateGroupedOptions(event.target);
  });
  const firstAvailable = available[0];
  if (firstAvailable) {
    for (const group of groups) {
      const key = group.dataset.attributeGroup!;
      const value = firstAvailable.attributes[key];
      const options = [...group.querySelectorAll<HTMLInputElement>('[data-attribute-choice]')];
      const initialOption = options.find((option) => value ? option.value === value : matchesVariation(firstAvailable, { [key]: option.value }));
      if (initialOption) initialOption.checked = true;
    }
  }
  const imageGroup = groups.find((group) => group.dataset.attributeGroup === variationMatrix.dataset.imageAttribute);
  const selectedValuesAtStart = selectedValues();
  const selectedAtStart = available.find((variation) => matchesVariation(variation, selectedValuesAtStart));
  updateGroupedOptions(imageGroup?.querySelector<HTMLInputElement>('[data-attribute-choice]:checked'));
  if (!imageGroup && selectedAtStart) renderProductGallery(selectedAtStart.images.length ? selectedAtStart.images : parentImages);
}
productForm?.addEventListener('change', (event) => {
  const selected = event.target;
  if (!(selected instanceof HTMLInputElement) || selected.name !== 'variationId') return;
  const selectedLabel = productForm.querySelector('[data-selected-variation]');
  if (selectedLabel) selectedLabel.textContent = `: ${selected.dataset.label || ''}`;
  const price = selected.dataset.price;
  if (price) document.getElementById('product-price')!.textContent = price;
  const images: ProductImage[] = JSON.parse(selected.dataset.images || '[]');
  renderProductGallery(images.length ? images : parentImages);
  const container = document.getElementById('variation-attributes')!;
  container.replaceChildren();
  const attributes = JSON.parse(productForm.dataset.attributes || '[]') as { name: string; options: string[] }[];
  const normalize = (name: string) => name.toLowerCase().replace(/^pa_/, '');
  const wildcards: string[] = JSON.parse(selected.dataset.wildcards || '[]');
  for (const name of wildcards) {
    const attribute = attributes.find((item) => normalize(item.name) === normalize(name));
    const fieldset = element('fieldset', '', 'min-w-0');
    fieldset.append(element('legend', name, 'text-sm mb-3'));
    const choices = element('div', '', 'flex flex-wrap gap-2');
    for (const value of attribute?.options || []) {
      const label = element('label', '', 'variation-option');
      const option = element('input', '', 'sr-only');
      option.type = 'radio';
      option.name = `attribute:${name}`;
      option.required = true;
      option.value = value;
      label.append(option, element('span', value, 'variation-tile'));
      choices.append(label);
    }
    fieldset.append(choices);
    container.append(fieldset);
  }
});
productForm?.querySelector<HTMLInputElement>('input[name="variationId"]:checked')?.dispatchEvent(new Event('change', { bubbles: true }));
document.querySelectorAll<HTMLButtonElement>('[data-quantity-step]').forEach((button) => {
  button.onclick = () => {
    const quantity = productForm!.elements.namedItem('quantity') as HTMLInputElement;
    const current = Number(quantity.value);
    quantity.value = String(Math.max(1, (Number.isSafeInteger(current) ? current : 1) + Number(button.dataset.quantityStep)));
    quantity.dispatchEvent(new Event('change', { bubbles: true }));
  };
});
document.querySelectorAll<HTMLFormElement>('[data-coupon-form]').forEach((form) => {
  form.onsubmit = (event) => {
    event.preventDefault();
    void act({ action: 'coupon', code: new FormData(form).get('code') });
  };
});
document.querySelectorAll<HTMLButtonElement>('[data-checkout]').forEach((button) => {
  button.onclick = () => void act({ action: 'checkout' });
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    const close = window.closeDrawer;
    ['mini-cart', 'search-popup', 'mobile-menu'].forEach(close);
  }
});
