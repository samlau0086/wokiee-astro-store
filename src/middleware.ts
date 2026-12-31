import { defineMiddleware } from 'astro:middleware';
import { languages, normalizeLanguage, setLocaleCookies } from './lib/i18n';

const languageCodes = new Set(languages.map((language) => language.code));

export const onRequest = defineMiddleware(async (context, next) => {
  const segments = context.url.pathname.split('/').filter(Boolean);
  const prefix = segments[0];
  if (!prefix || !languageCodes.has(prefix as typeof languages[number]['code'])) {
    return next();
  }

  const language = normalizeLanguage(prefix);
  setLocaleCookies(context.cookies, language);

  const internalUrl = new URL(context.url);
  internalUrl.pathname = `/${segments.slice(1).join('/')}`;
  internalUrl.searchParams.delete('lang');
  // rewrite 会重新创建 AstroCookies，因此把 URL 语言同步到内部请求。
  const headers = new Headers(context.request.headers);
  const cookieParts = (headers.get('cookie') || '').split(';').filter((part) =>
    part.trim() && !/^\s*(wokiee-language|wp-wpml_current_language)=/.test(part),
  );
  cookieParts.push(`wokiee-language=${language}`, `wp-wpml_current_language=${language}`);
  headers.set('cookie', cookieParts.join('; '));
  return context.rewrite(new Request(internalUrl, new Request(context.request, { headers })));
});
