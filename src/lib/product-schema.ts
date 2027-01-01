import type { Product } from './wordpress';
import { descriptionText } from './seo';

const availability: Record<string, string> = {
  IN_STOCK: 'https://schema.org/InStock',
  OUT_OF_STOCK: 'https://schema.org/OutOfStock',
  ON_BACKORDER: 'https://schema.org/BackOrder',
};
const variantProperties: Record<string, string> = {
  color: 'color', colour: 'color', size: 'size', material: 'material', pattern: 'pattern',
};

export function productSchema(product: Product, currency: string, url: string) {
  const image = [...new Set([product.image?.sourceUrl, ...product.galleryImages.nodes.map((item) => item.sourceUrl)].filter(Boolean))];
  const base = {
    name: product.name, description: descriptionText(product.description),
    ...(image.length && { image }), ...(product.sku && { sku: product.sku }),
  };
  const offer = (price: string | undefined, stock?: string, target = url) => {
    if (!price?.trim() || !Number.isFinite(Number(price)) || Number(price) < 0 || !/^[A-Z]{3}$/.test(currency)) return undefined;
    return {
      '@type': 'Offer', url: target, price: Number(price), priceCurrency: currency,
      ...(availability[stock || ''] && { availability: availability[stock!] }),
    };
  };
  const variants = product.variations?.nodes || [];
  if (product.__typename === 'VariableProduct' && variants.length) {
    const variesBy = (product.attributes?.nodes || []).filter((attribute) => attribute.variation).flatMap((attribute) => {
      const property = variantProperties[attribute.name.toLowerCase().replace(/^pa_/, '')];
      return property ? [`https://schema.org/${property}`] : [];
    });
    return {
      '@context': 'https://schema.org', '@type': 'ProductGroup', ...base,
      url, productGroupID: product.sku || String(product.databaseId), variesBy: [...new Set(variesBy)],
      hasVariant: variants.map((variant) => {
        const properties = Object.fromEntries(variant.attributes.nodes.flatMap((attribute) => {
          const property = variantProperties[attribute.name.toLowerCase().replace(/^pa_/, '')];
          return property && attribute.value ? [[property, attribute.value]] : [];
        }));
        const variantUrl = new URL(url);
        variantUrl.searchParams.set('variation', String(variant.databaseId));
        return {
          '@type': 'Product', ...base, ...properties, '@id': `${url}#variant-${variant.databaseId}`,
          name: `${product.name} - ${variant.attributes.nodes.map((attribute) => attribute.value).filter(Boolean).join(' / ')}`,
          ...(variant.images?.length && { image: variant.images.map((item) => item.sourceUrl) }),
          // 后台未提供变体 SKU，使用 productID 保留真实 ID。
          sku: undefined, productID: String(variant.databaseId), url: variantUrl.href,
          offers: offer(variant.price, variant.stockStatus, variantUrl.href),
        };
      }),
    };
  }
  return {
    '@context': 'https://schema.org', '@type': 'Product', ...base, url,
    offers: offer(product.price, product.stockStatus),
  };
}
