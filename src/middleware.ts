import { defineMiddleware } from 'astro:middleware';
import { languages, normalizeLanguage } from './lib/i18n';

const languageCodes = new Set(languages.map((language) => language.code));

export const onRequest = defineMiddleware(async (context, next) => {
  const segments = context.url.pathname.split('/').filter(Boolean);
  const prefix = segments[0];
  if (!prefix || !languageCodes.has(prefix as typeof languages[number]['code'])) {
    return next();
  }

  const language = normalizeLanguage(prefix);
  context.cookies.set('wokiee-language', language, {
    httpOnly: false, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: 60 * 60 * 24 * 365,
  });
  context.cookies.set('wp-wpml_current_language', language, {
    httpOnly: false, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: 60 * 60 * 24 * 365,
  });

  const internalUrl = new URL(context.url);
  internalUrl.pathname = `/${segments.slice(1).join('/')}`;
  if (internalUrl.pathname === '/') internalUrl.pathname = '/';
  return context.rewrite(internalUrl);
});
