import { defineMiddleware } from 'astro:middleware';
import { parse, serialize, type DefaultTreeAdapterMap } from 'parse5';
import { languages, normalizeLanguage, setLocaleCookies, translations } from './lib/i18n';
import { localizedPath } from './lib/seo';

const languageCodes = new Set<string>(languages.map((language) => language.code));

export const onRequest = defineMiddleware(async (context, next) => {
  if (context.locals.storefrontUrl) return next();
  const url = context.url;
  if (/^\/(api|_astro|_image)(\/|$)/.test(url.pathname) || /\.[a-z0-9]+$/i.test(url.pathname)) return next();
  const prefix = url.pathname.split('/').filter(Boolean)[0];
  const language = languageCodes.has(prefix) ? normalizeLanguage(prefix) : 'en';
  const destination = new URL(url);
  destination.searchParams.delete('lang');
  // 已有语言前缀优先，旧 lang 参数仅用于迁移没有前缀的地址。
  const queryLanguage = normalizeLanguage(url.searchParams.get('lang'));
  const targetLanguage = languageCodes.has(prefix) ? language : queryLanguage;
  destination.pathname = localizedPath(url.pathname, targetLanguage);
  if (destination.pathname !== url.pathname || url.searchParams.has('lang')) {
    return context.redirect(destination.pathname + destination.search, 301);
  }
  context.locals.storefrontLanguage = language;
  context.locals.storefrontUrl = url.href;
  let response: Response;
  if (prefix && languageCodes.has(prefix)) {
    setLocaleCookies(context.cookies, language);
    const internalUrl = new URL(url);
    internalUrl.pathname = url.pathname.replace(/^\/(en|it|fr|de|ar)(?=\/|$)/, '') || '/';
    // 公开页面读取 locals，既有 API 仍通过 Cookie 向 WooCommerce 传递语言。
    const requestHeaders = new Headers(context.request.headers);
    const cookieParts = (requestHeaders.get('cookie') || '').split(';').filter((part) =>
      part.trim() && !/^\s*(wokiee-language|wp-wpml_current_language)=/.test(part),
    );
    cookieParts.push(`wokiee-language=${language}`, `wp-wpml_current_language=${language}`);
    requestHeaders.set('cookie', cookieParts.join('; '));
    response = await context.rewrite(new Request(internalUrl, new Request(context.request, { headers: requestHeaders })));
  } else {
    response = await next();
  }
  if (!response.headers.get('content-type')?.includes('text/html')) return response;
  // 按 HTML 语法树处理链接，避免修改脚本、JSON-LD、外部资源及正文中的 URL。
  const document = parse(await response.text());
  function visit(node: DefaultTreeAdapterMap['node']) {
    if ('tagName' in node) {
      const element = node as DefaultTreeAdapterMap['element'];
      if (['script', 'style'].includes(element.tagName)) return;
      const isLanguageLink = element.attrs.some((attr) => attr.name === 'data-language');
      for (const attribute of element.attrs) {
        const isNavigation = (element.tagName === 'a' && attribute.name === 'href' && !isLanguageLink)
          || (element.tagName === 'form' && attribute.name === 'action')
          || (element.tagName === 'option' && attribute.name === 'value');
        if (isNavigation && attribute.value.startsWith('/') && !attribute.value.startsWith('//')
          && !/^\/(api|_astro|_image)(\/|$)/.test(attribute.value)
          && !/\.[a-z0-9]+(?:[?#]|$)/i.test(attribute.value)) {
          attribute.value = localizedPath(attribute.value, language);
        }
        if (['placeholder', 'aria-label'].includes(attribute.name)) {
          attribute.value = translations[attribute.value]?.[language] || attribute.value;
        }
      }
    }
    if (node.nodeName === '#text') {
      const text = node as DefaultTreeAdapterMap['textNode'];
      const value = text.value.trim();
      if (translations[value]) text.value = text.value.replace(value, translations[value][language]);
    }
    if ('childNodes' in node) node.childNodes.forEach(visit);
    if ('content' in node) visit((node as DefaultTreeAdapterMap['template']).content);
  }
  visit(document);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('etag');
  // 页面包含币种偏好和会话控件，避免共享 HTML 缓存串币种及账户状态。
  headers.set('Cache-Control', 'private, no-store');
  headers.append('Vary', 'Cookie');
  if (response.status >= 400) headers.set('X-Robots-Tag', 'noindex');
  return new Response(serialize(document), { status: response.status, statusText: response.statusText, headers });
});
