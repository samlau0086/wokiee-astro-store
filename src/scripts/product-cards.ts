import { matchesVariation } from '../lib/variations';
import type { CardData } from '../lib/catalog-card';
import { refreshCartButtons } from './storefront';
import { optimizedImageUrl, setResponsiveImage } from '../lib/images';

type SavedProduct = Omit<CardData, 'groups' | 'variations'>;
const dialog = document.querySelector<HTMLDialogElement>('[data-catalog-dialog]');
const content = dialog?.querySelector<HTMLElement>('[data-catalog-content]');
const title = dialog?.querySelector<HTMLElement>('h2');
const template = document.querySelector<HTMLTemplateElement>('[data-catalog-saved-item]');
const wishlistTemplate = document.querySelector<HTMLTemplateElement>('[data-wishlist-item]');
const wishlistKey = 'wokiee-wishlist';
const compareKey = 'wokiee-comparison';
const saved = new Map<string, SavedProduct[]>();
let dialogKind = '';
let trigger: HTMLElement | null = null;
let previousOverflow = '';
let restoreFocus = true;
let wishlistRequests: AbortController | undefined;

function readSaved(key: string) {
  if (saved.has(key)) return saved.get(key)!;
  let products: SavedProduct[] = [];
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(data)) products = data.filter((item) =>
      Number.isSafeInteger(item?.id) && typeof item.slug === 'string' && typeof item.name === 'string'
      && typeof item.price === 'string' && typeof item.stock === 'string'
      && Array.isArray(item.images) && item.images.every((url: unknown) => typeof url === 'string' && /^https?:\/\//i.test(url))
      && Array.isArray(item.attributes) && item.attributes.every((attribute: SavedProduct['attributes'][number]) =>
        attribute && typeof attribute.name === 'string' && typeof attribute.values === 'string'),
    ).slice(0, 100);
  } catch { /* 存储不可用时仍支持当前页面内的收藏和对比。 */ }
  saved.set(key, products);
  return products;
}

function writeSaved(key: string, products: SavedProduct[]) {
  saved.set(key, products);
  try { localStorage.setItem(key, JSON.stringify(products)); } catch { /* 保留当前页面内的选择。 */ }
  syncSavedButtons();
}

function syncSavedButtons() {
  for (const [selector, key, description] of [
    ['[data-wishlist-count]', wishlistKey, 'products in wishlist'],
    ['[data-compare-count]', compareKey, 'products to compare'],
  ]) {
    const count = readSaved(key).length;
    document.querySelectorAll<HTMLElement>(selector).forEach((badge) => {
      badge.textContent = String(count);
      badge.setAttribute('aria-label', `${count} ${description}`);
    });
  }
  document.querySelectorAll<HTMLElement>('[data-catalog-card]').forEach((card) => {
    const product: CardData = JSON.parse(card.dataset.catalogCard!);
    const selected = readSaved(wishlistKey).some((item) => item.id === product.id);
    const button = card.querySelector<HTMLButtonElement>('[data-card-save]');
    if (!button) return;
    button.setAttribute('aria-pressed', String(selected));
    button.setAttribute('aria-label', `${selected ? 'Unsave' : 'Save'} ${product.name}`);
    button.title = selected ? 'Remove from wishlist' : 'Save to wishlist';
  });
}

function showDialog(kind: string, heading: string, source: HTMLElement) {
  if (!dialog || !content || !title) return;
  dialogKind = kind;
  restoreFocus = true;
  title.textContent = heading;
  trigger = source;
  dialog.dataset.kind = kind;
  if (!dialog.open) {
    previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
  }
  dialog.querySelector<HTMLButtonElement>('[data-catalog-close]')!.focus();
}

function renderWishlist() {
  if (!content || !wishlistTemplate) return;
  wishlistRequests?.abort();
  const controller = new AbortController();
  wishlistRequests = controller;
  content.replaceChildren();
  const products = readSaved(wishlistKey);
  if (!products.length) {
    const empty = document.createElement('p');
    empty.className = 'catalog-saved-empty';
    empty.textContent = 'Your wishlist is empty.';
    content.append(empty);
    return;
  }
  const list = document.createElement('div');
  list.className = 'wishlist-list';
  const feedback = document.createElement('p');
  feedback.dataset.wishlistFeedback = '';
  feedback.className = 'wishlist-feedback';
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  content.append(feedback);
  for (const product of products) {
    const item = wishlistTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const href = `/product/${encodeURIComponent(product.slug)}`;
    item.querySelectorAll<HTMLAnchorElement>('a').forEach((link) => { link.href = href; });
    item.querySelector('[data-saved-name]')!.textContent = product.name;
    item.querySelector('[data-card-price]')!.textContent = product.price;
    const stock = item.querySelector<HTMLElement>('[data-saved-stock]')!;
    stock.textContent = product.stock;
    const image = item.querySelector<HTMLImageElement>('img')!;
    if (product.images[0]) {
      image.src = optimizedImageUrl(product.images[0], 160, 200);
      image.dataset.imageComponent = 'true';
      image.alt = product.name;
    }
    else image.remove();
    const remove = item.querySelector<HTMLButtonElement>('[data-saved-remove]')!;
    remove.setAttribute('aria-label', `Remove ${product.name} from wishlist`);
    remove.addEventListener('click', () => {
      const index = [...list.children].indexOf(item);
      writeSaved(wishlistKey, readSaved(wishlistKey).filter((entry) => entry.id !== product.id));
      renderWishlist();
      const buttons = content!.querySelectorAll<HTMLButtonElement>('[data-saved-remove]');
      (buttons[Math.min(index, buttons.length - 1)] || dialog?.querySelector<HTMLButtonElement>('[data-catalog-close]'))?.focus();
    });
    const add = item.querySelector<HTMLButtonElement>('[data-card-add]')!;
    const retry = item.querySelector<HTMLButtonElement>('[data-wishlist-retry]')!;
    async function refresh() {
      add.disabled = true;
      add.dataset.unavailable = 'true';
      add.setAttribute('aria-busy', 'true');
      retry.hidden = true;
      try {
        // 打开收藏时刷新后台价格、库存与规格，同时兼容旧版收藏快照。
        const response = await fetch(`/api/wishlist?slug=${encodeURIComponent(product.slug)}`, { signal: controller.signal, cache: 'no-store' });
        if (response.status === 404) {
          stock.textContent = 'Product no longer available';
          add.hidden = true;
          return;
        }
        if (!response.ok) throw new Error('Could not refresh this product.');
        const current: CardData = await response.json();
        if (controller.signal.aborted || !item.isConnected) return;
        if (current.id !== product.id) throw new Error('Product has changed.');
        item.dataset.catalogCard = JSON.stringify(current);
        item.querySelector('[data-saved-name]')!.textContent = current.name;
        item.querySelector('[data-card-price]')!.textContent = current.price;
        const media = item.querySelector('[data-saved-link]')!;
        const photo = media.querySelector('img') || document.createElement('img');
        if (current.images[0]) {
          photo.src = optimizedImageUrl(current.images[0], 160, 200);
          photo.dataset.imageComponent = 'true';
          photo.alt = current.name;
          photo.width = 80;
          photo.height = 100;
          photo.loading = 'lazy';
          media.replaceChildren(photo);
        } else media.replaceChildren();
        stock.textContent = current.stock;
        const options = item.querySelector('[data-wishlist-options]')!;
        options.replaceChildren();
        const first = current.variations.find((variation) => variation.stockStatus !== 'OUT_OF_STOCK');
        for (const group of current.groups) {
          const field = document.createElement('fieldset');
          field.dataset.cardGroup = group.key;
          const legend = document.createElement('legend');
          legend.textContent = group.name;
          const choices = document.createElement('div');
          choices.className = 'catalog-card-choices';
          for (const value of group.options) {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.cardChoice = value;
            button.textContent = value;
            button.setAttribute('aria-pressed', String(value === (first?.attributes[group.key] || group.options[0])));
            choices.append(button);
          }
          field.append(legend, choices);
          options.append(field);
        }
        add.hidden = !current.canAdd;
        add.dataset.unavailable = String(!current.canAdd || current.stock === 'Sold out');
        if (current.canAdd) add.dataset.addProduct = String(current.id);
        add.setAttribute('aria-label', `Add ${current.name} to cart`);
        add.title = current.stock === 'Sold out' ? 'Sold out' : 'Add to cart';
        add.setAttribute('aria-busy', 'false');
        initializeCard(item);
        refreshCartButtons();
      } catch (error) {
        if (controller.signal.aborted) return;
        stock.textContent = 'Could not refresh this product. Please try again.';
        retry.hidden = false;
      } finally {
        add.setAttribute('aria-busy', 'false');
      }
    }
    retry.addEventListener('click', () => void refresh());
    list.append(item);
    void refresh();
  }
  content.append(list);
}

function renderSaved(key: string) {
  if (key === wishlistKey) { renderWishlist(); return; }
  if (!content || !template) return;
  content.replaceChildren();
  const products = readSaved(key);
  if (!products.length) {
    const empty = document.createElement('p');
    empty.className = 'catalog-saved-empty';
    empty.textContent = key === wishlistKey ? 'Your wishlist is empty.' : 'No products selected for comparison.';
    content.append(empty);
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'catalog-saved-grid';
  for (const product of products) {
    const item = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const href = `/product/${encodeURIComponent(product.slug)}`;
    item.querySelectorAll<HTMLAnchorElement>('a').forEach((link) => { link.href = href; });
    item.querySelector('[data-saved-name]')!.textContent = product.name;
    item.querySelector('[data-saved-price]')!.textContent = product.price;
    item.querySelector('[data-saved-stock]')!.textContent = product.stock;
    const image = item.querySelector<HTMLImageElement>('img')!;
    if (product.images[0]) {
      image.src = optimizedImageUrl(product.images[0], 600, 800);
      image.dataset.imageComponent = 'true';
      image.alt = product.name;
    }
    else image.remove();
    const attributes = item.querySelector('dl')!;
    if (key === compareKey) {
      for (const attribute of product.attributes) {
        const name = document.createElement('dt');
        const values = document.createElement('dd');
        name.textContent = attribute.name;
        values.textContent = attribute.values;
        attributes.append(name, values);
      }
    }
    const remove = item.querySelector<HTMLButtonElement>('[data-saved-remove]')!;
    remove.setAttribute('aria-label', `Remove ${product.name}`);
    remove.addEventListener('click', () => {
      writeSaved(key, products.filter((entry) => entry.id !== product.id));
      renderSaved(key);
      dialog?.querySelector<HTMLButtonElement>('[data-catalog-close]')?.focus();
    });
    grid.append(item);
  }
  content.append(grid);
}

function initializeCard(card: HTMLElement) {
  const product: CardData = JSON.parse(card.dataset.catalogCard!);
  const picture = card.querySelector<HTMLImageElement>('[data-card-image]');
  const groups = [...card.querySelectorAll<HTMLFieldSetElement>('[data-card-group]')];
  const add = card.querySelector<HTMLButtonElement>('[data-card-add]');
  const price = card.querySelector<HTMLElement>('[data-card-price]')!;
  const available = product.stock === 'Sold out' ? [] : product.variations.filter((variation) => variation.stockStatus !== 'OUT_OF_STOCK');
  let imageIndex = Math.max(0, product.images.indexOf(picture?.getAttribute('src') || ''));
  const values = () => Object.fromEntries(groups.flatMap((group) => {
    const selected = group.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    return selected ? [[group.dataset.cardGroup!, selected.dataset.cardChoice!]] : [];
  }));
  function updateOptions() {
    if (!groups.length || !add) return;
    const selectedValues = values();
    for (const group of groups) {
      const key = group.dataset.cardGroup!;
      const others = group === groups[0] ? {} : { ...selectedValues };
      delete others[key];
      group.querySelectorAll<HTMLButtonElement>('[data-card-choice]').forEach((button) => {
        button.disabled = !available.some((variation) => matchesVariation(variation, { ...others, [key]: button.dataset.cardChoice! }));
        button.title = `${product.groups.find((entry) => entry.key === key)?.name}: ${button.dataset.cardChoice}${button.disabled ? ' (unavailable)' : ''}`;
      });
    }
    const variation = Object.keys(selectedValues).length === groups.length
      ? available.find((entry) => matchesVariation(entry, selectedValues)) : undefined;
    add.dataset.cardVariationId = variation ? String(variation.id) : '';
    add.dataset.cardAttributes = JSON.stringify(Object.entries(selectedValues).map(([attributeName, attributeValue]) => ({ attributeName, attributeValue })));
    add.dataset.unavailable = String(!variation);
    add.disabled = add.getAttribute('aria-busy') === 'true' || !variation;
    price.textContent = variation?.price || product.price;
  }
  groups.forEach((group) => {
    group.querySelectorAll<HTMLButtonElement>('[data-card-choice]').forEach((button) => {
      button.addEventListener('click', () => {
        group.querySelectorAll('[data-card-choice]').forEach((option) => option.setAttribute('aria-pressed', String(option === button)));
        if (group === groups[0] && !available.some((variation) => matchesVariation(variation, values()))) {
          const fallback = available.find((variation) => matchesVariation(variation, { [group.dataset.cardGroup!]: button.dataset.cardChoice! }));
          for (const other of groups.slice(1)) {
            const key = other.dataset.cardGroup!;
            const choice = fallback?.attributes[key] || values()[key];
            other.querySelectorAll<HTMLButtonElement>('[data-card-choice]').forEach((option) => {
              option.setAttribute('aria-pressed', String(option.dataset.cardChoice === choice));
            });
          }
        }
        updateOptions();
      });
    });
  });
  card.querySelectorAll<HTMLButtonElement>('[data-card-step]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!picture || !product.images.length) return;
      imageIndex = (imageIndex + Number(button.dataset.cardStep) + product.images.length) % product.images.length;
      setResponsiveImage(picture, product.images[imageIndex], 600, 800);
    });
  });
  card.querySelector('[data-card-save]')?.addEventListener('click', () => {
    const products = readSaved(wishlistKey);
    const { groups: _, variations: __, ...entry } = product;
    writeSaved(wishlistKey, products.some((item) => item.id === product.id)
      ? products.filter((item) => item.id !== product.id) : [...products, entry].slice(-100));
  });
  card.querySelector('[data-card-compare]')?.addEventListener('click', (event) => {
    const products = readSaved(compareKey);
    const { groups: _, variations: __, ...entry } = product;
    if (!products.some((item) => item.id === product.id)) writeSaved(compareKey, [...products, entry].slice(-4));
    renderSaved(compareKey);
    showDialog('compare', 'Compare products', event.currentTarget as HTMLElement);
  });
  const preview = card.querySelector<HTMLButtonElement>('[data-card-preview]');
  preview?.addEventListener('click', () => {
    if (!content) return;
    // 复用列表已加载的规格，打开快速查看时无需再次查询后端。
    const clone = card.cloneNode(true) as HTMLElement;
    clone.querySelector('.catalog-card-tools')!.remove();
    content.replaceChildren(clone);
    const details = document.createElement('a');
    details.className = 'catalog-preview-link';
    details.href = card.querySelector<HTMLAnchorElement>('.catalog-card-name')?.getAttribute('href')
      || `/product/${encodeURIComponent(product.slug)}`;
    details.textContent = 'View full details';
    clone.querySelector('.catalog-card-content')!.append(details);
    initializeCard(clone);
    showDialog('preview', product.name, preview);
  });
  updateOptions();
}

const initializedCards = new WeakSet<HTMLElement>();
export function initializeProductCards(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-catalog-card]').forEach((card) => {
    if (initializedCards.has(card)) return;
    card.querySelectorAll<HTMLButtonElement>('[data-add-product]').forEach((button) => {
      button.dataset.unavailable = String(button.disabled);
    });
    initializeCard(card);
    initializedCards.add(card);
  });
  syncSavedButtons();
  refreshCartButtons();
}
initializeProductCards();
document.querySelectorAll<HTMLElement>('[data-open-wishlist], [data-open-compare]').forEach((button) => button.addEventListener('click', (event) => {
  event.preventDefault();
  const comparing = button.hasAttribute('data-open-compare');
  renderSaved(comparing ? compareKey : wishlistKey);
  showDialog(comparing ? 'compare' : 'wishlist', comparing ? 'Compare products' : 'Wishlist', event.currentTarget as HTMLElement);
}));
dialog?.querySelector('[data-catalog-close]')!.addEventListener('click', () => dialog.close());
dialog?.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close();
  if (dialogKind !== 'wishlist' && (event.target as HTMLElement).closest('[data-card-add]:not(:disabled)')) dialog.close();
});
dialog?.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const focusable = [...dialog.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)')].filter((item) => item.getClientRects().length > 0);
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
});
dialog?.addEventListener('close', () => {
  wishlistRequests?.abort();
  document.body.style.overflow = previousOverflow;
  if (!trigger || !document.body.contains(trigger)) trigger = document.querySelector('[data-open-wishlist]');
  if (restoreFocus) trigger?.focus({ preventScroll: true });
  content?.replaceChildren();
  dialogKind = '';
});
document.addEventListener('cart:added', () => {
  if (!dialog?.open || dialogKind !== 'wishlist') return;
  restoreFocus = false;
  dialog.close();
  requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('#mini-cart button')?.focus({ preventScroll: true }));
});
document.addEventListener('cart:failed', (event) => {
  if (!dialog?.open || dialogKind !== 'wishlist') return;
  const feedback = content?.querySelector<HTMLElement>('[data-wishlist-feedback]');
  if (!feedback) return;
  feedback.textContent = (event as CustomEvent<string>).detail;
  feedback.hidden = false;
  feedback.scrollIntoView({ block: 'nearest' });
});
window.addEventListener('storage', (event) => {
  if (event.key && ![wishlistKey, compareKey].includes(event.key)) return;
  saved.clear();
  syncSavedButtons();
  if (dialog?.open && dialogKind === 'wishlist') renderSaved(wishlistKey);
  if (dialog?.open && dialogKind === 'compare') renderSaved(compareKey);
});
