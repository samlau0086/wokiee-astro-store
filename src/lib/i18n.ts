import type { AstroCookies } from 'astro';

export const languages = [
  { code: 'en', name: 'English', locale: 'en-US', wpmlCode: 'en-us' },
  { code: 'it', name: 'Italiano', locale: 'it-IT', wpmlCode: 'it' },
  { code: 'fr', name: 'Français', locale: 'fr-FR', wpmlCode: 'fr' },
  { code: 'de', name: 'Deutsch', locale: 'de-DE', wpmlCode: 'de' },
  { code: 'ar', name: 'العربية', locale: 'ar', wpmlCode: 'ar' },
] as const;

export const countries = [
  { code: 'FR', name: 'France', currency: 'EUR', label: 'EUR €' },
  { code: 'DE', name: 'Germany', currency: 'EUR', label: 'EUR €' },
  { code: 'IT', name: 'Italy', currency: 'EUR', label: 'EUR €' },
  { code: 'ES', name: 'Spain', currency: 'EUR', label: 'EUR €' },
  { code: 'US', name: 'United States', currency: 'USD', label: 'USD $' },
] as const;

export type LanguageCode = (typeof languages)[number]['code'];

export interface RequestLocale {
  language: LanguageCode;
  currency: string;
  locale: string;
}

export function normalizeLanguage(value: string | null | undefined): LanguageCode {
  return languages.some((item) => item.code === value) ? value as LanguageCode : 'en';
}

export function getRequestLocale(url: URL, cookies?: AstroCookies, locals?: App.Locals): RequestLocale {
  const pathLanguage = url.pathname.split('/').filter(Boolean)[0];
  const language = normalizeLanguage(
    locals?.storefrontLanguage || (languages.some((item) => item.code === pathLanguage)
      ? pathLanguage
      : url.pathname.startsWith('/api/') ? url.searchParams.get('lang') || cookies?.get('wokiee-language')?.value : 'en'),
  );
  const savedCurrency = cookies?.get('wcml_client_currency')?.value;
  const currency = /^[A-Z]{3}$/.test(savedCurrency || '') ? savedCurrency! : 'USD';
  return {
    language,
    currency,
    locale: languages.find((item) => item.code === language)?.locale || 'en-US',
  };
}

export function setLocaleCookies(cookies: AstroCookies, language: string, currency?: string) {
  cookies.set('wokiee-language', normalizeLanguage(language), {
    httpOnly: false, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: 60 * 60 * 24 * 365,
  });
  cookies.set('wp-wpml_current_language', normalizeLanguage(language), {
    httpOnly: false, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: 60 * 60 * 24 * 365,
  });
  if (currency && /^[A-Z]{3}$/.test(currency)) {
    cookies.set('wcml_client_currency', currency, {
      httpOnly: false, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: 60 * 60 * 24 * 365,
    });
  }
}

export const translations: Record<string, Record<LanguageCode, string>> = {
  Home: { en: 'Home', it: 'Home', fr: 'Accueil', de: 'Startseite', ar: 'الرئيسية' },
  Shop: { en: 'Shop', it: 'Negozio', fr: 'Boutique', de: 'Shop', ar: 'المتجر' },
  Blog: { en: 'Blog', it: 'Blog', fr: 'Blog', de: 'Blog', ar: 'المدونة' },
  'About us': { en: 'About us', it: 'Chi siamo', fr: 'À propos', de: 'Über uns', ar: 'من نحن' },
  'Contact us': { en: 'Contact us', it: 'Contatti', fr: 'Nous contacter', de: 'Kontakt', ar: 'اتصل بنا' },
  Payment: { en: 'Payment', it: 'Pagamento', fr: 'Paiement', de: 'Zahlung', ar: 'الدفع' },
  Warranty: { en: 'Warranty', it: 'Garanzia', fr: 'Garantie', de: 'Garantie', ar: 'الضمان' },
  'Shipping & Returns': { en: 'Shipping & Returns', it: 'Spedizioni e resi', fr: 'Livraison et retours', de: 'Versand & Rückgabe', ar: 'الشحن والإرجاع' },
  Search: { en: 'Search', it: 'Cerca', fr: 'Rechercher', de: 'Suchen', ar: 'بحث' },
  Featured: { en: 'Featured', it: 'In evidenza', fr: 'En vedette', de: 'Empfohlen', ar: 'مميز' },
  'Most Loved Products': { en: 'Most Loved Products', it: 'Prodotti più amati', fr: 'Produits préférés', de: 'Beliebte Produkte', ar: 'المنتجات المفضلة' },
  'Shop Collection': { en: 'Shop Collection', it: 'Acquista la collezione', fr: 'Voir la collection', de: 'Kollektion ansehen', ar: 'تسوق المجموعة' },
  'No published products yet.': { en: 'No published products yet.', it: 'Nessun prodotto pubblicato.', fr: 'Aucun produit publié.', de: 'Noch keine veröffentlichten Produkte.', ar: 'لا توجد منتجات منشورة بعد.' },
};
