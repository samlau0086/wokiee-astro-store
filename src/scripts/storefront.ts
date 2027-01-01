import { matchesVariation, type VariationChoice } from '../lib/variations';
import { optimizedImageUrl, setResponsiveImage } from '../lib/images';

interface CartItem {
  key: string;
  quantity: number;
  total: string;
  product: {
    node: {
      name: string;
      slug: string;
      image?: { sourceUrl: string };
      price?: string;
      attributes?: { nodes: { name: string; options?: string[] }[] };
    };
  };
  variation?: { node?: { name: string; price?: string; attributes?: { nodes: { name: string; value: string }[] } } };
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
  shippingTotal: string;
  appliedCoupons: { code: string }[];
  contents: { itemCount: number; nodes: CartItem[] };
}

let busy = false;
let pendingItemUpdate: { key: string; quantity: number } | undefined;
let cart: Cart | undefined;
let shippingProgress: { threshold: number; amount: number; qualified: boolean } | null = null;
let noticeTimer: ReturnType<typeof setTimeout>;
const text = (value: string) => new DOMParser().parseFromString(value, 'text/html').body.textContent || '';
const mutationButtons = () => document.querySelectorAll<HTMLButtonElement>('[data-add-product], #product-form button[type="submit"], [data-product-sticky-add], [data-coupon-form] button');
mutationButtons().forEach((button) => { button.dataset.unavailable = String(button.disabled); });

function updateLowStockNotice(candidate?: { manageStock?: string | null; stockQuantity?: number | null }) {
  const notice = document.querySelector<HTMLElement>('[data-product-low-stock]');
  if (!notice) return;
  const quantity = candidate?.stockQuantity;
  const managed = candidate?.manageStock === 'TRUE' || candidate?.manageStock === 'true';
  const visible = managed && typeof quantity === 'number' && quantity >= 0 && quantity <= 50;
  notice.hidden = !visible;
  const label = notice.querySelector<HTMLElement>('[data-product-low-stock-label]');
  if (label) label.textContent = visible ? `Just ${quantity} left. Order soon!` : '';
}

function updateProductStock(stock?: string) {
  const container = document.querySelector<HTMLElement>('[data-product-stock]');
  const label = container?.querySelector<HTMLElement>('[data-product-stock-label]');
  if (!container || !label) return;
  label.textContent = stock === 'OUT_OF_STOCK' ? 'Sold out' : stock === 'ON_BACKORDER' ? 'Available on backorder' : 'In stock';
  container.classList.toggle('text-green-700', stock === 'IN_STOCK');
  container.classList.toggle('text-gray-500', stock !== 'IN_STOCK');
  const indicator = container.querySelector('span[aria-hidden]');
  if (indicator) indicator.textContent = stock === 'IN_STOCK' ? '●' : '○';
  const submit = document.querySelector<HTMLButtonElement>('#product-form button[type="submit"]');
  if (submit) submit.textContent = stock === 'OUT_OF_STOCK' ? 'Sold out' : 'Add to cart';
}

export function refreshCartButtons() {
  const formSubmit = document.querySelector<HTMLButtonElement>('#product-form button[type="submit"]');
  const stickySubmit = document.querySelector<HTMLButtonElement>('[data-product-sticky-add]');
  if (formSubmit && stickySubmit) {
    stickySubmit.dataset.unavailable = formSubmit.dataset.unavailable || String(formSubmit.disabled);
  }
  mutationButtons().forEach((button) => {
    button.disabled = busy || button.dataset.unavailable === 'true';
    button.setAttribute('aria-busy', String(busy));
  });
}

function updateBusyState() {
  refreshCartButtons();
  renderCart();
}

function setCartActionLoading(loading: boolean, trigger?: HTMLButtonElement) {
  document.querySelectorAll<HTMLElement>('[data-cart-action-loading]').forEach((node) => {
    node.hidden = !loading;
  });
  const purchase = trigger?.closest<HTMLElement>('.catalog-card-purchase');
  if (purchase) {
    if (loading) purchase.dataset.cardLoading = 'true';
    else delete purchase.dataset.cardLoading;
  }
  if (trigger?.matches('#product-form button[type="submit"]')) {
    document.querySelectorAll<HTMLButtonElement>('#product-form button[type="submit"], [data-product-sticky-add]').forEach((button) => {
      if (loading) button.dataset.productLoading = 'true';
      else delete button.dataset.productLoading;
    });
  }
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

function formatPriceLike(value: number, source: string) {
  const match = source.match(/-?\d[\d.,\s]*/);
  if (!match) return value.toFixed(2);
  const formatted = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
  return source.replace(match[0], formatted);
}

function updateShippingProgress(view: HTMLElement) {
  const scope = view.closest<HTMLElement>('.cart-page') || view;
  const container = scope.querySelector<HTMLElement>('[data-shipping-progress]');
  if (!container) return;
  const valid = shippingProgress && Number.isFinite(shippingProgress.threshold) && shippingProgress.threshold > 0 && Number.isFinite(shippingProgress.amount);
  container.hidden = !valid;
  if (!valid) return;
  const label = container.querySelector<HTMLElement>('[data-shipping-label]')!;
  const progress = container.querySelector<HTMLElement>('[data-shipping-bar]')!;
  const track = container.querySelector<HTMLElement>('[role="progressbar"]')!;
  const percent = shippingProgress.qualified ? 100 : Math.min(100, Math.max(0, shippingProgress.amount / shippingProgress.threshold * 100));
  const remaining = Math.max(0, shippingProgress.threshold - shippingProgress.amount);
  progress.style.width = `${percent}%`;
  track.setAttribute('aria-valuenow', String(Math.round(percent)));
  label.textContent = shippingProgress.qualified
    ? "You've unlocked free shipping"
    : `Spend ${formatPriceLike(remaining, text(cart!.subtotal))} more to get free shipping`;
}

function updateCheckoutAvailability(view: HTMLElement) {
  const checkoutButton = view.querySelector<HTMLButtonElement>('[data-checkout]');
  if (!checkoutButton) return;
  const termsAccepted = view.querySelector<HTMLInputElement>('[data-cart-terms]')?.checked ?? true;
  checkoutButton.disabled = busy || !cart?.contents.itemCount || !termsAccepted;
}

function renderCart() {
  if (!cart) return;
  document.querySelectorAll<HTMLElement>('[data-cart-count]').forEach((node) => {
    node.textContent = String(cart!.contents.itemCount);
    node.hidden = cart!.contents.itemCount <= 0;
  });
  document.querySelectorAll('[data-cart-trigger]').forEach((node) => {
    node.setAttribute('aria-label', `Cart, ${cart!.contents.itemCount} items`);
  });
  document.querySelectorAll<HTMLElement>('[data-cart-view]').forEach((view) => {
    const loading = view.querySelector<HTMLElement>('[data-cart-loading]')!;
    loading.hidden = true;
    loading.replaceChildren();
    loading.removeAttribute('aria-busy');
    view.querySelectorAll<HTMLElement>('[data-cart-content]').forEach((content) => {
      content.hidden = false;
    });
    const subtotal = view.querySelector<HTMLElement>('[data-cart-subtotal]');
    const discount = view.querySelector<HTMLElement>('[data-cart-discount]');
    const shipping = view.querySelector<HTMLElement>('[data-cart-shipping]');
    const totals = view.querySelectorAll<HTMLElement>('[data-cart-total]');
    if (subtotal) subtotal.textContent = text(cart!.subtotal);
    if (discount) discount.textContent = text(cart!.discountTotal);
    if (shipping) shipping.textContent = text(cart!.shippingTotal);
    totals.forEach((total) => { total.textContent = text(cart!.total); });
    updateCheckoutAvailability(view);
    updateShippingProgress(view);
    const items = view.querySelector('[data-cart-items]')!;
    items.replaceChildren();
    view.dataset.cartEmpty = String(!cart!.contents.nodes.length);
    if (!cart!.contents.nodes.length) items.append(element('p', 'Your cart is empty.', 'cart-empty-message'));
    const drawer = view.classList.contains('cart-view-drawer');
    const removeIcon = drawer ? document.querySelector<HTMLTemplateElement>('#mini-cart-remove-icon') : null;
    for (const item of cart!.contents.nodes) {
      const row = element('div', '', 'cart-item');
      if (item.key === pendingItemUpdate?.key) {
        row.setAttribute('aria-busy', 'true');
        const loading = element('div', '', 'cart-item-loading');
        loading.setAttribute('role', 'status');
        loading.setAttribute('aria-label', pendingItemUpdate.quantity === 0 ? 'Removing item' : 'Updating item');
        const spinner = element('span', '', 'cart-item-spinner');
        spinner.setAttribute('aria-hidden', 'true');
        loading.append(spinner);
        row.append(loading);
      }
      const product = item.product.node;
      const productCell = element('div', '', 'cart-item-product');
      if (product.image?.sourceUrl) {
        const image = element('img', '', 'cart-item-image');
        image.src = optimizedImageUrl(product.image.sourceUrl, 240, 308);
        image.dataset.imageComponent = 'true';
        image.width = 240;
        image.height = 308;
        image.alt = product.name;
        productCell.append(image);
      } else if (drawer) {
        productCell.append(element('div', '', 'cart-item-image'));
      }
      const detail = element('div', '', 'cart-item-details');
      if (drawer) {
        const brand = product.attributes?.nodes
          .find((attribute) => /^(pa_)?(brand|manufacturer)$/i.test(attribute.name))?.options?.join(', ');
        if (brand) detail.append(element('p', brand, 'cart-drawer-item-brand'));
      }
      const link = element('a', product.name, 'cart-item-name');
      link.href = `/product/${encodeURIComponent(product.slug)}`;
      detail.append(link);
      if (drawer) {
        const unitPrice = item.variation?.node?.price || product.price;
        if (unitPrice) detail.append(element('p', unitPrice, 'cart-drawer-item-unit'));
      }
      for (const attribute of item.variation?.node?.attributes?.nodes || []) {
        if (attribute.value) detail.append(element('p', `${attribute.name}: ${attribute.value}`, 'cart-item-variation'));
      }
      productCell.append(detail);
      const controls = element('div', '', 'cart-item-quantity');
      const minus = element('button', '−');
      minus.ariaLabel = 'Decrease quantity';
      minus.type = 'button';
      minus.disabled = busy;
      minus.onclick = () => void act({ action: 'update', key: item.key, quantity: item.quantity - 1 });
      const plus = element('button', '+');
      plus.ariaLabel = 'Increase quantity';
      plus.type = 'button';
      plus.disabled = busy;
      plus.onclick = () => void act({ action: 'update', key: item.key, quantity: item.quantity + 1 });
      const remove = element('button', '×', 'cart-item-remove');
      remove.disabled = busy;
      remove.type = 'button';
      remove.ariaLabel = 'Remove';
      remove.onclick = () => void act({ action: 'update', key: item.key, quantity: 0 });
      controls.append(minus, element('span', String(item.quantity)), plus);
      const lineTotal = element('strong', item.total, 'cart-item-price');
      lineTotal.setAttribute('aria-label', `Item total ${text(item.total)}`);
      if (drawer) {
        if (removeIcon) remove.replaceChildren(removeIcon.content.cloneNode(true));
        remove.title = 'Remove';
        const actions = element('div', '', 'cart-drawer-item-actions');
        actions.append(controls, remove);
        detail.append(actions, lineTotal);
        row.append(productCell);
      } else {
        row.append(productCell, controls, lineTotal, remove);
      }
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
    const note = view.querySelector<HTMLTextAreaElement>('[data-cart-note]');
    if (note && note.value !== sessionStorage.getItem('cart-order-note')) {
      note.value = sessionStorage.getItem('cart-order-note') || '';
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

async function act(input: Record<string, unknown>, trigger?: HTMLButtonElement) {
  if (busy) return;
  busy = true;
  pendingItemUpdate = input.action === 'update' && typeof input.quantity === 'number' && typeof input.key === 'string'
    ? { key: input.key, quantity: input.quantity }
    : undefined;
  setCartActionLoading(true, trigger);
  updateBusyState();
  try {
    const data = await request(input);
    if (data.checkoutUrl) {
      window.location.assign(data.checkoutUrl);
      return;
    }
    cart = data.cart;
    shippingProgress = data.storefrontShippingProgress || null;
    if (input.action === 'add') {
      document.dispatchEvent(new CustomEvent('cart:added'));
      window.openDrawer('mini-cart');
      notice('Added to cart');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Something went wrong. Please try again.';
    notice(message);
    document.dispatchEvent(new CustomEvent('cart:failed', { detail: message }));
  } finally {
    busy = false;
    pendingItemUpdate = undefined;
    setCartActionLoading(false, trigger);
    updateBusyState();
  }
}

// 初始化与后续修改共用串行状态，避免首次会话与加购请求竞争。
busy = true;
updateBusyState();
request().then((data) => {
  cart = data.cart;
  shippingProgress = data.storefrontShippingProgress || null;
}).catch(() => {
  document.querySelectorAll('[data-cart-loading]').forEach((node) => {
    node.removeAttribute('aria-busy');
    node.removeAttribute('aria-label');
    node.replaceChildren(element('span', 'Could not load your cart. '));
    const retry = element('button', 'Try again', 'underline');
    retry.onclick = () => window.location.reload();
    node.append(retry);
  });
}).finally(() => { busy = false; updateBusyState(); });

document.addEventListener('click', (event) => {
  const summaryToggle = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-cart-summary-toggle]');
  if (summaryToggle) {
    const summary = summaryToggle.closest<HTMLElement>('.cart-drawer-summary');
    if (summary) {
      const expanded = summary.dataset.summaryExpanded === 'true';
      summary.dataset.summaryExpanded = String(!expanded);
      summaryToggle.setAttribute('aria-expanded', String(!expanded));
    }
    return;
  }
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-add-product]');
  if (!button || button.disabled) return;
  void act({
    action: 'add', productId: Number(button.dataset.addProduct), quantity: 1,
    variationId: button.dataset.cardVariationId ? Number(button.dataset.cardVariationId) : undefined,
    variation: JSON.parse(button.dataset.cardAttributes || '[]'),
  }, button);
});

const productForm = document.querySelector<HTMLFormElement>('#product-form');
const stickyProductAdd = document.querySelector<HTMLElement>('[data-product-sticky]');
const productAddButton = productForm?.querySelector<HTMLButtonElement>('.product-add-button');
if (stickyProductAdd && productAddButton) {
  const mobileViewport = window.matchMedia('(max-width: 767px)');
  const updateStickyProductAdd = () => {
    const bounds = productAddButton.getBoundingClientRect();
    const passedAbove = mobileViewport.matches && bounds.bottom <= 0;
    stickyProductAdd.hidden = !passedAbove;
    document.body.classList.toggle('has-product-sticky', passedAbove);
  };
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(updateStickyProductAdd).observe(productAddButton);
  }
  window.addEventListener('scroll', updateStickyProductAdd, { passive: true });
  window.addEventListener('resize', updateStickyProductAdd);
  mobileViewport.addEventListener('change', updateStickyProductAdd);
  updateStickyProductAdd();
}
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
  if (sourceUrl) {
    setResponsiveImage(main, sourceUrl, 1200, 1500);
  }
  else {
    main.removeAttribute('src');
    main.removeAttribute('srcset');
  }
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
    thumbnail.src = optimizedImageUrl(image.thumbnailUrl || image.sourceUrl, 160, 200);
    thumbnail.dataset.imageComponent = 'true';
    thumbnail.width = 160;
    thumbnail.height = 200;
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
  }, productForm.querySelector<HTMLButtonElement>('button[type="submit"]') || undefined);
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
    const selected = Object.keys(values).length === groups.length ? variations.find((variation) => matchesVariation(variation, values)) : undefined;
    resolved.value = selected ? String(selected.id) : '';
    document.getElementById('product-price')!.textContent = selected?.price || variationMatrix!.dataset.basePrice || '';
    updateLowStockNotice(selected);
    updateProductStock(selected?.stockStatus);
    submit.dataset.unavailable = String(!selected || selected.stockStatus === 'OUT_OF_STOCK');
    updateBusyState();

    if (changed?.name === `attribute:${variationMatrix!.dataset.imageAttribute}`) {
      const images: ProductImage[] = JSON.parse(changed.dataset.gallery || '[]');
      renderProductGallery(images.length ? images : parentImages);
    }
  }
  variationMatrix.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.hasAttribute('data-attribute-choice')) updateGroupedOptions(event.target);
  });
  const firstAvailable = variations.find((variation) => String(variation.id) === variationMatrix.dataset.initialVariation) || available[0];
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
  updateGroupedOptions();
  const selectedImage = imageGroup?.querySelector<HTMLInputElement>('[data-attribute-choice]:checked');
  if (selectedImage) {
    const images: ProductImage[] = JSON.parse(selectedImage.dataset.gallery || '[]');
    renderProductGallery(images.length ? images : parentImages);
  } else if (selectedAtStart) renderProductGallery(selectedAtStart.images.length ? selectedAtStart.images : parentImages);
}
productForm?.addEventListener('change', (event) => {
  const selected = event.target;
  if (!(selected instanceof HTMLInputElement) || selected.name !== 'variationId') return;
  const selectedLabel = productForm.querySelector('[data-selected-variation]');
  if (selectedLabel) selectedLabel.textContent = `: ${selected.dataset.label || ''}`;
  const price = selected.dataset.price;
  if (price) document.getElementById('product-price')!.textContent = price;
  updateProductStock(selected.dataset.stock);
  const submit = productForm.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  submit.dataset.unavailable = String(selected.dataset.stock === 'OUT_OF_STOCK');
  updateBusyState();
  updateLowStockNotice({
    manageStock: selected.dataset.manageStock,
    stockQuantity: selected.dataset.stockQuantity === '' ? null : Number(selected.dataset.stockQuantity),
  });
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
    fieldset.append(element('legend', name, 'text-base mb-3'));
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
document.querySelectorAll<HTMLInputElement>('[data-cart-terms]').forEach((input) => {
  input.addEventListener('change', () => {
    const view = input.closest<HTMLElement>('[data-cart-view]');
    if (view) updateCheckoutAvailability(view);
  });
});
document.querySelectorAll<HTMLTextAreaElement>('[data-cart-note]').forEach((note) => {
  note.addEventListener('input', () => sessionStorage.setItem('cart-order-note', note.value));
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    const close = window.closeDrawer;
    ['mini-cart', 'search-popup', 'mobile-menu'].forEach(close);
  }
});
