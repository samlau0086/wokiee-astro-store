import { blogText } from './blog';
import { languages, type LanguageCode } from './i18n';

export function siteOrigin(requestUrl: URL) {
  const configured = (process.env.SITE_URL ?? import.meta.env.SITE_URL ?? '').trim();
  if (!configured) return requestUrl.origin;
  const url = new URL(configured);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SITE_URL 必须为不含路径、凭据及查询参数的 HTTP(S) 站点地址。');
  }
  return url.origin;
}

export function localizedPath(path: string, language: LanguageCode) {
  const url = new URL(path, 'https://storefront.invalid');
  const clean = url.pathname.replace(/^\/(en|it|fr|de|ar)(?=\/|$)/, '').replace(/\/+$/, '') || '/';
  url.pathname = language === 'en' ? clean : `/${language}${clean === '/' ? '/' : clean}`;
  return `${url.pathname}${url.search}${url.hash}`;
}

export function canonicalUrl(url: URL, language: LanguageCode) {
  const canonical = new URL(localizedPath(url.pathname, language), siteOrigin(url));
  const clean = canonical.pathname.replace(/^\/(en|it|fr|de|ar)(?=\/|$)/, '') || '/';
  const parameters = new URLSearchParams();
  if (clean === '/shop' || clean.startsWith('/product-category/')) {
    const page = Number(url.searchParams.get('page'));
    if (Number.isSafeInteger(page) && page > 1) parameters.set('page', String(page));
  }
  if (clean === '/blog') {
    for (const key of ['category', 'after', 'before']) {
      const value = url.searchParams.get(key);
      if (value && !(key === 'before' && url.searchParams.has('after'))) parameters.set(key, value);
    }
  }
  canonical.search = parameters.toString();
  return canonical.href;
}

export function functionalPage(path: string) {
  const clean = path.replace(/^\/(en|it|fr|de|ar)(?=\/|$)/, '') || '/';
  return /^\/(cart|checkout|account|order-tracking|request-return)(\/|$)/.test(clean);
}

export function filteredPage(url: URL) {
  return [...url.searchParams].some(([key, value]) => value.trim() &&
    (['search', 'sort', 'stock', 'min', 'max'].includes(key) || key.startsWith('attr:')));
}

export function demoContent(name: string, slug = '') {
  const allow = (process.env.SEO_INDEX_DEMO_CONTENT ?? import.meta.env.SEO_INDEX_DEMO_CONTENT) === 'true';
  return !allow && (/\(sample\)|hello world/i.test(name) || /^(sample-|hello-world$|uncategorized$)/i.test(slug));
}

export function descriptionText(html: string, fallback = '') {
  const text = blogText(html) || fallback;
  return text.length > 180 ? `${text.slice(0, 177).trimEnd()}...` : text;
}

export function jsonLd(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export const localeCode = (language: LanguageCode) =>
  languages.find((item) => item.code === language)!.locale.replace('-', '_');
