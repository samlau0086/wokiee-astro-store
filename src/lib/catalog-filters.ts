import type { Product } from './wordpress';

export const attributeKey = (name: string) => name.toLowerCase().replace(/^pa_/, '');

export function productPrices(price?: string) {
  return (price?.split(',') || []).filter((value) => value.trim()).map(Number).filter(Number.isFinite);
}

export function categoryFacets(products: Product[]) {
  const facets = new Map<string, { name: string; values: Map<string, number> }>();
  for (const product of products) {
    for (const attribute of product.attributes?.nodes || []) {
      const key = attributeKey(attribute.name);
      const facet = facets.get(key) || { name: key.charAt(0).toUpperCase() + key.slice(1), values: new Map<string, number>() };
      for (const value of new Set(attribute.options)) {
        facet.values.set(value, (facet.values.get(value) || 0) + 1);
      }
      facets.set(key, facet);
    }
  }
  return facets;
}

export function filterCategoryProducts(products: Product[], params: URLSearchParams) {
  const search = (params.get('search') || '').trim().toLowerCase();
  const stocks = params.getAll('stock').filter((value) => ['IN_STOCK', 'OUT_OF_STOCK', 'ON_BACKORDER'].includes(value));
  const minimum = params.get('min')?.trim() ? Number(params.get('min')) : NaN;
  const maximum = params.get('max')?.trim() ? Number(params.get('max')) : NaN;
  const attributes = [...new Set([...params.keys()].filter((name) => name.startsWith('attr:')))]
    .map((name) => ({ name: name.slice(5), values: params.getAll(name) }));
  const matchesPrice = (price?: string) => {
    if (!Number.isFinite(minimum) && !Number.isFinite(maximum)) return true;
    return productPrices(price).some((amount) => (!Number.isFinite(minimum) || amount >= minimum) && (!Number.isFinite(maximum) || amount <= maximum));
  };
  const matchesStock = (stock?: string) => !stocks.length || stocks.includes(stock || '');
  const filtered = products.filter((product) => {
    if (search && !product.name.toLowerCase().includes(search)) return false;
    if (product.variations?.nodes.length) {
      return product.variations.nodes.some((variation) =>
        matchesStock(variation.stockStatus) && matchesPrice(variation.price) &&
        attributes.every((filter) => {
          const attribute = variation.attributes.nodes.find((item) => attributeKey(item.name) === filter.name);
          if (attribute?.value) return filter.values.includes(attribute.value);
          return product.attributes?.nodes.some((item) => attributeKey(item.name) === filter.name && item.options.some((value) => filter.values.includes(value)));
        }));
    }
    return matchesStock(product.stockStatus) && matchesPrice(product.price) && attributes.every((filter) =>
      product.attributes?.nodes.some((attribute) => attributeKey(attribute.name) === filter.name && attribute.options.some((value) => filter.values.includes(value))));
  });
  const minimumPrice = (product: Product) => Math.min(...productPrices(product.price), Infinity);
  if (params.get('sort') === 'price-asc') filtered.sort((a, b) => minimumPrice(a) - minimumPrice(b));
  if (params.get('sort') === 'price-desc') filtered.sort((a, b) => minimumPrice(b) - minimumPrice(a));
  if (params.get('sort') === 'name') filtered.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  return filtered;
}

export function collectionPageRedirect(products: Product[], params: URLSearchParams) {
  if (!params.has('page')) return null;
  const pageCount = Math.max(1, Math.ceil(filterCategoryProducts(products, params).length / 24));
  const requested = Number(params.get('page'));
  const page = Math.min(pageCount, Number.isSafeInteger(requested) && requested > 0 ? requested : 1);
  if (page > 1 && params.getAll('page').length === 1 && params.get('page') === String(page)) return null;
  const normalized = new URLSearchParams(params);
  normalized.delete('page');
  if (page > 1) normalized.set('page', String(page));
  return normalized.size ? `?${normalized}` : '';
}
