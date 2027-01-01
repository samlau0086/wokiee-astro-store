import { parseArgs } from 'node:util';
import { parse } from 'parse5';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: process.env.STOREFRONT_URL || 'http://localhost:4324' },
    slug: { type: 'string', multiple: true, default: ['sample-color-size-sneakers'] },
    language: { type: 'string', multiple: true, default: ['en'] },
    currency: { type: 'string', multiple: true, default: ['USD'] },
    watch: { type: 'boolean', default: false },
    interval: { type: 'string', default: '60' },
  },
});
const origin = new URL(values.url);
if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password
  || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('--url 必须是店面 origin');
const interval = Number(values.interval);
if (!Number.isFinite(interval) || interval < 1) throw new Error('--interval 至少为 1 秒');
if (values.slug.some((slug) => !slug.trim() || /[/?#\\]/.test(slug) || ['.', '..'].includes(slug))) {
  throw new Error('--slug 必须是商品 slug');
}
if (values.language.some((language) => !['en', 'it', 'fr', 'de', 'ar'].includes(language))) {
  throw new Error('--language 必须是店面支持的语言代码');
}
if (values.currency.some((currency) => !/^[A-Z]{3}$/.test(currency))) throw new Error('--currency 必须是三位大写币种代码');

function recommendationSource(node) {
  const source = node.attrs?.find((attribute) => attribute.name === 'data-product-recommendations')?.value;
  if (source) return source;
  for (const child of node.childNodes || []) {
    const result = recommendationSource(child);
    if (result) return result;
  }
}

async function read(url, currency) {
  const response = await fetch(url, {
    headers: { Cookie: `wcml_client_currency=${currency}` },
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

async function warm() {
  let failed = false;
  // 按顺序预热，避免多个热门商品同时回源压满 WordPress。
  for (const language of values.language) {
    for (const currency of values.currency) {
      for (const slug of values.slug) {
        const path = `${language === 'en' ? '' : `/${language}`}/product/${encodeURIComponent(slug)}`;
        const start = performance.now();
        try {
          const html = await read(new URL(path, origin), currency);
          const source = recommendationSource(parse(html));
          if (!source) throw new Error('商品页缺少推荐区入口');
          const fragment = new URL(source, origin);
          if (fragment.origin !== origin.origin || fragment.pathname !== '/api/product-recommendations') {
            throw new Error('推荐区入口地址不匹配');
          }
          await read(fragment, currency);
          console.log(`预热成功 ${language}/${currency} ${slug} ${Math.round(performance.now() - start)}ms`);
        } catch (error) {
          failed = true;
          console.error(`预热失败 ${language}/${currency} ${slug}`, error.message);
        }
      }
    }
  }
  return !failed;
}

do {
  const success = await warm();
  if (!values.watch) {
    if (!success) process.exitCode = 1;
    break;
  }
  // 普通读取遵守原有 TTL，到期后下一轮才刷新，故障后继续下一轮。
  await new Promise((resolve) => setTimeout(resolve, interval * 1000));
} while (values.watch);
