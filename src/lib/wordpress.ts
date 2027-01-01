import type { AstroCookies } from 'astro';
import { requestGraphql } from './graphql-request';
import { cachedContent, type ContentCacheKind } from './content-cache';
import { languages, type RequestLocale } from './i18n';

const endpoint = process.env.WORDPRESS_GRAPHQL_URL || import.meta.env.WORDPRESS_GRAPHQL_URL;
const sessionCookie = 'wokiee_session';
const publicCacheKinds = {
  BlogList: 'blogList',
  BlogArticle: 'blogArticle',
  CategoryInfo: 'category',
  Catalog: 'catalog',
  Recommendations: 'recommendations',
  Product: 'product',
  MoreVariations: 'variations',
  ProductStock: 'stock',
} satisfies Record<string, ContentCacheKind>;

export async function graphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  cookies?: AstroCookies,
  retryPublicRead = false,
  cachePublicContent = false,
  locale?: RequestLocale,
): Promise<T> {
  if (!endpoint) throw new Error('Configure WORDPRESS_GRAPHQL_URL.');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const session = cookies?.get(sessionCookie)?.value;
  if (session) headers['woocommerce-session'] = `Session ${session}`;
  const auth = cookies?.get('wokiee_auth')?.value;
  if (auth) headers['x-wokiee-auth'] = auth;
  const currency = cookies?.get('wcml_client_currency')?.value || locale?.currency;
  const language = cookies?.get('wp-wpml_current_language')?.value
    || (locale && languages.find((item) => item.code === locale.language)?.wpmlCode);
  const cookieParts = [
    currency ? `wcml_client_currency=${encodeURIComponent(currency)}` : '',
    language ? `wp-wpml_current_language=${encodeURIComponent(language)}` : '',
  ].filter(Boolean);
  if (cookieParts.length) headers.Cookie = cookieParts.join('; ');
  const publicOperation = query.match(/^\s*query\s+(BlogList|BlogArticle|CategoryInfo|Catalog|Recommendations|Product|MoreVariations|ProductStock)\b/)?.[1] as keyof typeof publicCacheKinds | undefined;
  const publicQuery = cachePublicContent && !cookies && publicOperation !== undefined;
  const stockQuery = /^\s*query\s+ProductStock\b/.test(query);
  if (publicQuery && /^\s*query\s+(CategoryInfo|Catalog|Recommendations|Product|MoreVariations|ProductStock)\b/.test(query)) {
    headers['x-wokiee-public-cache'] = '1';
  }
  const body = JSON.stringify({ query, variables });
  const load = async () => {
    const { response, result } = await requestGraphql(
      endpoint, headers, body,
      retryPublicRead && !cookies && /^\s*query\b/.test(query),
    );
    const token = response.headers.get('woocommerce-session');
    if (token && cookies) {
      cookies.set(sessionCookie, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: import.meta.env.PROD,
        path: '/',
        maxAge: 60 * 60 * 48,
      });
    }
    if (result.errors?.length) throw new Error(result.errors.map((error: { message: string }) => error.message).join('\n'));
    if (!result.data) throw new Error('WordPress returned no data.');
    if (stockQuery && !Object.entries(variables).every(([name, id]) => {
      const field = `stock${name.slice(2)}`;
      if (!Object.hasOwn(result.data, field)) return false;
      const node = result.data[field];
      if (node === null) return true;
      if (!node || Buffer.from(`post:${node.databaseId}`).toString('base64') !== id) return false;
      return ['ExternalProduct', 'GroupProduct'].includes(node.__typename)
        || ['IN_STOCK', 'OUT_OF_STOCK', 'ON_BACKORDER'].includes(node.stockStatus);
    })) {
      throw new Error('WordPress returned incomplete stock data.');
    }
    return result.data as T;
  };
  if (publicQuery && publicOperation) {
    return cachedContent(JSON.stringify({ endpoint, body, context: cookieParts }), load, publicCacheKinds[publicOperation]);
  }
  return load();
}

export interface Product {
  databaseId: number;
  slug: string;
  name: string;
  description: string;
  sku?: string;
  __typename: string;
  price?: string;
  regularPrice?: string;
  stockStatus?: string;
  stockQuantity?: number | null;
  manageStock?: string | null;
  externalUrl?: string;
  image?: { sourceUrl: string; altText?: string };
  galleryImages: { nodes: { sourceUrl: string }[] };
  attributes?: { nodes: { name: string; options: string[]; variation: boolean }[] };
  variations?: { nodes: Variation[]; pageInfo: { hasNextPage: boolean; endCursor: string } };
  productSizeGuide?: { sizeGuide?: { node?: { databaseId: number; title: string; content: string; status: string } | null } | null } | null;
  productInformation?: { informationSections?: { icon?: string[] | null; title?: string | null; description?: string | null }[] | null } | null;
}

export interface Variation {
  databaseId: number;
  price: string;
  stockStatus: string;
  stockQuantity?: number | null;
  manageStock?: string | null;
  attributes: { nodes: { name: string; value: string }[] };
  images?: { sourceUrl: string; thumbnailUrl?: string; altText?: string }[];
}

const variationFields = `databaseId price(format: RAW) attributes { nodes { name value } }`;
const variationImageFields = `images: storefrontGallery { sourceUrl thumbnailUrl altText }`;
const stockFields = 'stockStatus stockQuantity manageStock';
const productFields = (variationImages = '', description = true, includeStock = false) => `
  __typename databaseId slug name ${description ? 'description' : ''}
  image { sourceUrl altText }
  galleryImages { nodes { sourceUrl } }
  ... on SimpleProduct { sku${includeStock ? ` ${stockFields}` : ''} price(format: RAW) regularPrice(format: RAW) attributes { nodes { name options variation } } }
  ... on VariableProduct {
    sku${includeStock ? ` ${stockFields}` : ''}
    price(format: RAW) regularPrice(format: RAW)
    attributes { nodes { name options variation } }
    variations(first: 100) { nodes { ${variationFields}${includeStock ? ` ${stockFields}` : ''} ${variationImages} } pageInfo { hasNextPage endCursor } }
  }
  ... on ExternalProduct { price(format: RAW) regularPrice(format: RAW) externalUrl }
`;

type StockNode = Pick<Product, 'databaseId' | 'stockStatus' | 'stockQuantity' | 'manageStock'>;
const stockFragments = `
  __typename
  ... on SimpleProduct { databaseId stockStatus stockQuantity manageStock }
  ... on VariableProduct { databaseId stockStatus stockQuantity manageStock }
  ... on ProductVariation { databaseId stockStatus stockQuantity manageStock }
  ... on ExternalProduct { databaseId }
  ... on GroupProduct { databaseId }
`;

async function applyProductStock(products: Product[], locale?: RequestLocale) {
  const ids = [...new Set(products.flatMap((product) => [
    product.databaseId, ...(product.variations?.nodes.map((variation) => variation.databaseId) || []),
  ]))].sort((a, b) => a - b);
  const stock = new Map<number, StockNode>();
  // 分批读取独立节点，覆盖商品和超过首批分页的变体。
  for (let offset = 0; offset < ids.length; offset += 50) {
    const batch = ids.slice(offset, offset + 50);
    const variables = Object.fromEntries(batch.map((id, index) => [
      `id${index}`, Buffer.from(`post:${id}`).toString('base64'),
    ]));
    const parameters = batch.map((_, index) => `$id${index}: ID!`).join(', ');
    const fields = batch.map((_, index) => `stock${index}: node(id: $id${index}) { ${stockFragments} }`).join('\n');
    const result = await graphql<Record<string, StockNode | null>>(
      `query ProductStock(${parameters}) { ${fields} }`, variables, undefined, true, true, locale,
    );
    for (const node of Object.values(result)) {
      if (node) stock.set(node.databaseId, node);
    }
  }
  return products.filter((product) => stock.has(product.databaseId)).map((product) => {
    Object.assign(product, stock.get(product.databaseId));
    if (product.variations) {
      product.variations.nodes = product.variations.nodes
        .filter((variation) => stock.has(variation.databaseId))
        .map((variation) => Object.assign(variation, stock.get(variation.databaseId)));
    }
    return product;
  });
}

export interface Category {
  databaseId: number;
  name: string;
  slug: string;
  count: number;
  description?: string;
  image?: { sourceUrl: string; altText?: string };
  categoryFaq?: { items?: { question?: string | null; answer?: string | null }[] | null } | null;
}

export async function getFooterCategories(locale?: RequestLocale) {
  const result = await graphql<{ productCategories: { nodes: { slug: string; name: string }[] } }>(`query CategoryInfo {
    productCategories(first: 6, where: { hideEmpty: true }) { nodes { slug name } }
  }`, {}, undefined, true, true, locale);
  return result.productCategories.nodes;
}

export async function getRecommendations(exclude: number, locale?: RequestLocale) {
  // 推荐卡片的资料与库存使用同一份快照及有效期。
  const result = await graphql<{ products: { nodes: Product[] }; storefrontCurrency: string }>(
    `query Recommendations($exclude: [Int]) {
      products(first: 4, where: { exclude: $exclude }) { nodes { ${productFields('', false, true)} } }
      storefrontCurrency
    }`, { exclude: [exclude] }, undefined, true, true, locale,
  );
  result.products.nodes = result.products.nodes.filter((product) => product.databaseId !== exclude).slice(0, 4);
  return result;
}

export async function getCategoryCatalog(slug?: string, locale?: RequestLocale) {
  const result = slug ? await graphql<{
    productCategory: Category | null;
    productCategories: { nodes: Category[] };
  }>(`query CategoryInfo($slug: ID!) {
    productCategory(id: $slug, idType: SLUG) {
      databaseId name slug count description image { sourceUrl altText }
      categoryFaq { items { question answer } }
    }
    productCategories(first: 100, where: { hideEmpty: false }) { nodes { databaseId name slug count image { sourceUrl altText } } }
  }`, { slug }, undefined, true, true, locale) : null;
  if (result && !result.productCategory) return null;
  let catalog = await getCatalog('', result?.productCategory?.databaseId, undefined, locale);
  const categories = result?.productCategories.nodes || catalog.productCategories.nodes;
  const products = [...catalog.products.nodes];
  while (catalog.products.pageInfo.hasNextPage) {
    catalog = await getCatalog('', result?.productCategory?.databaseId, catalog.products.pageInfo.endCursor, locale);
    products.push(...catalog.products.nodes);
  }
  for (const product of products) {
    if (product.variations?.pageInfo.hasNextPage) {
      product.variations = (await getProduct(product.slug, locale)).product?.variations;
    }
  }
  return { category: result?.productCategory || null, categories, products, currency: catalog.storefrontCurrency };
}

export async function getCatalog(search = '', category?: number, after?: string, locale?: RequestLocale) {
  const result = await graphql<{
    products: { nodes: Product[]; pageInfo: { hasNextPage: boolean; endCursor: string } };
    productCategories: { nodes: Category[] };
    storefrontCurrency: string;
  }>(`query Catalog($search: String, $category: Int, $after: String) {
    products(first: 24, after: $after, where: { search: $search, categoryId: $category }) {
      nodes { ${productFields()} } pageInfo { hasNextPage endCursor }
    }
    productCategories(first: 100, where: { hideEmpty: true }) {
      nodes { databaseId name slug count image { sourceUrl } }
    }
    storefrontCurrency
  }`, { search, category, after }, undefined, true, true, locale);
  result.products.nodes = await applyProductStock(result.products.nodes, locale);
  return result;
}

export async function getProduct(slug: string, locale?: RequestLocale) {
  const result = await graphql<{ products: { nodes: Product[] }; storefrontCurrency: string }>(
    `query Product($slugs: [String]) {
      products(first: 1, where: { slugIn: $slugs }) { nodes {
        ${productFields(variationImageFields)}
        ... on WithAcfProductSizeGuide {
          productSizeGuide { sizeGuide { node { ... on SizeGuide { databaseId title content status } } } }
        }
        ... on WithAcfProductInformation {
          productInformation { informationSections { icon title description } }
        }
      } }
      storefrontCurrency
    }`,
    { slugs: [slug] },
    undefined, true, true, locale,
  );
  const data = { product: result.products.nodes[0] || null, storefrontCurrency: result.storefrontCurrency };
  // 变体必须完整加载，避免超过首批数量的规格无法购买。
  while (data.product?.variations?.pageInfo.hasNextPage) {
    const next = await graphql<{ product: Product }>(`query MoreVariations($slug: ID!, $after: String) {
      product(id: $slug, idType: SLUG) {
        ... on VariableProduct {
          variations(first: 100, after: $after) { nodes { ${variationFields} ${variationImageFields} } pageInfo { hasNextPage endCursor } }
        }
      }
      }`, { slug, after: data.product.variations.pageInfo.endCursor }, undefined, true, true, locale);
    if (!next.product?.variations) {
      data.product = null;
      break;
    }
    data.product.variations.nodes.push(...next.product.variations!.nodes);
    data.product.variations.pageInfo = next.product.variations!.pageInfo;
  }
  if (data.product) data.product = (await applyProductStock([data.product], locale))[0] || null;
  return data;
}

export function money(value: string | undefined, currency: string) {
  if (!value?.trim()) return 'See price';
  // WooGraphQL 的可变商品 RAW 价格是以逗号分隔的数值列表。
  const amounts = value.split(',').map(Number);
  if (amounts.some((amount) => !Number.isFinite(amount))) return 'See price';
  const formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency });
  const minimum = Math.min(...amounts);
  const maximum = Math.max(...amounts);
  return minimum === maximum
    ? formatter.format(minimum)
    : `${formatter.format(minimum)} - ${formatter.format(maximum)}`;
}

export const cartFields = `
  total subtotal discountTotal shippingTotal totalTax
  appliedCoupons { code }
  contents(first: 100) {
    itemCount
    nodes {
      key quantity total
      product {
        node {
          databaseId name slug image { sourceUrl }
          ... on SimpleProduct { price attributes { nodes { name options } } }
          ... on VariableProduct { attributes { nodes { name options } } }
        }
      }
      variation { node { name price attributes { nodes { name value } } } }
    }
  }
`;
