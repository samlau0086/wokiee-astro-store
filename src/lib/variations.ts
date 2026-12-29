import type { Product, Variation } from './wordpress';

export interface VariationChoice {
  id: number;
  price: string;
  stockStatus: string;
  stockQuantity?: number | null;
  manageStock?: string | null;
  attributes: Record<string, string>;
  images: NonNullable<Variation['images']>;
}

export const normalizeAttributeName = (name: string) => name.toLowerCase().replace(/^pa_/, '');

export function matchesVariation(variation: VariationChoice, values: Record<string, string>) {
  return Object.entries(values).every(([name, value]) => !variation.attributes[name] || variation.attributes[name] === value);
}

export function getVariationGroups(product: Product) {
  const attributes = product.attributes?.nodes.filter((attribute) => attribute.variation) || [];
  const variations: VariationChoice[] = (product.variations?.nodes || []).map((variation) => ({
    id: variation.databaseId,
    price: variation.price,
    stockStatus: variation.stockStatus,
    stockQuantity: variation.stockQuantity,
    manageStock: variation.manageStock,
    attributes: Object.fromEntries(variation.attributes.nodes.map((attribute) => [normalizeAttributeName(attribute.name), attribute.value || ''])),
    images: variation.images || [],
  }));
  // 同一属性值的图库一致、不同值的图库不同，才将该属性识别为图片选项。
  const imageAttribute = attributes.find((attribute) => {
    const key = normalizeAttributeName(attribute.name);
    const galleries = new Map<string, Set<string>>();
    for (const variation of variations) {
      const value = variation.attributes[key];
      if (!value || !variation.images.length) continue;
      const signatures = galleries.get(value) || new Set<string>();
      signatures.add(JSON.stringify(variation.images.map((image) => image.sourceUrl)));
      galleries.set(value, signatures);
    }
    return galleries.size > 1
      && [...galleries.values()].every((signatures) => signatures.size === 1)
      && new Set([...galleries.values()].flatMap((signatures) => [...signatures])).size > 1;
  });
  const imageKey = imageAttribute ? normalizeAttributeName(imageAttribute.name) : '';
  const groups = attributes.map((attribute) => {
    const key = normalizeAttributeName(attribute.name);
    return {
      key,
      name: attribute.name.replace(/^pa_/, '').replace(/^./, (letter) => letter.toUpperCase()),
      imageOptions: key === imageKey,
      options: attribute.options.map((value) => ({
        value,
        images: key === imageKey ? variations.find((variation) => variation.attributes[key] === value && variation.images.length)?.images || [] : [],
        available: variations.some((variation) => variation.stockStatus !== 'OUT_OF_STOCK' && matchesVariation(variation, { [key]: value })),
      })),
    };
  });
  return { groups, variations, imageKey };
}
