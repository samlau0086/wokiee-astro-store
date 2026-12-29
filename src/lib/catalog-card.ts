import { money, type Product } from './wordpress';
import { getVariationGroups, type VariationChoice } from './variations';

export interface CardData {
  id: number;
  slug: string;
  name: string;
  price: string;
  stock: string;
  images: string[];
  attributes: { name: string; values: string }[];
  groups: { key: string; name: string; options: string[] }[];
  variations: VariationChoice[];
  canAdd: boolean;
}

export function catalogCardData(product: Product, currency: string): CardData {
  const { groups, variations } = getVariationGroups(product);
  const first = variations.find((variation) => variation.stockStatus !== 'OUT_OF_STOCK' && !!variation.price);
  const inline = product.__typename === 'VariableProduct' && groups.length > 0 && !product.variations?.pageInfo.hasNextPage;
  const soldOut = product.stockStatus === 'OUT_OF_STOCK' || (inline && !first);
  return {
    id: product.databaseId, slug: product.slug, name: product.name,
    price: money(inline && first ? first.price : product.price, currency),
    stock: soldOut ? 'Sold out' : product.stockStatus === 'ON_BACKORDER' ? 'Available on backorder' : 'Available',
    images: [...new Set([product.image?.sourceUrl, ...product.galleryImages.nodes.map((image) => image.sourceUrl)].filter((url): url is string => !!url))],
    attributes: product.attributes?.nodes.map((attribute) => ({
      name: attribute.name.replace(/^pa_/, ''), values: attribute.options.join(', '),
    })) || [],
    groups: inline ? groups.map(({ key, name, options }) => ({ key, name, options: options.map((option) => option.value) })) : [],
    variations: inline ? variations.filter((variation) => !!variation.price).map((variation) => ({ ...variation, images: [], price: money(variation.price, currency) })) : [],
    canAdd: product.__typename === 'SimpleProduct' || inline,
  };
}
