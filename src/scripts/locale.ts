const menus = [...document.querySelectorAll<HTMLDetailsElement>('[data-locale-menu]')];
let localeReloadTimer: ReturnType<typeof setTimeout> | undefined;
const languageCodes = new Set(['en', 'it', 'fr', 'de', 'ar']);

function currentPrefix() {
  const segment = window.location.pathname.split('/').filter(Boolean)[0];
  return languageCodes.has(segment) ? segment : '';
}

function localizeInternalLinks() {
  const prefix = currentPrefix();
  document.querySelectorAll<HTMLAnchorElement>('a[href^="/"]').forEach((link) => {
    if (link.hasAttribute('data-language')) return;
    const url = new URL(link.href, window.location.origin);
    if (url.origin !== window.location.origin) return;
    const path = url.pathname.replace(/^\/(en|it|fr|de|ar)(?=\/|$)/, '') || '/';
    if (prefix) url.pathname = `/${prefix}${path === '/' ? '/' : path}`;
    link.href = `${url.pathname}${url.search}${url.hash}`;
  });
}

function refreshWithLocale() {
  clearTimeout(localeReloadTimer);
  localeReloadTimer = setTimeout(() => window.location.reload(), 250);
}
function savePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* 禁用存储时保留本页选择。 */ }
}

function restorePreference(key: string, fallback: string) {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}

function applyCountry(code: string) {
  const option = document.querySelector<HTMLButtonElement>(`[data-country="${code}"]`);
  if (!option) return;
  document.querySelectorAll('[data-country-label]').forEach((label) => { label.textContent = option.dataset.label!; });
  document.querySelectorAll<HTMLImageElement>('[data-country-flag]').forEach((flag) => { flag.src = option.dataset.flag!; });
  document.querySelectorAll<HTMLButtonElement>('[data-country]').forEach((button) => { button.setAttribute('aria-pressed', String(button.dataset.country === code)); });
}

function applyLanguage(code: string) {
  const option = document.querySelector<HTMLAnchorElement>(`[data-language="${code}"]`);
  if (!option) return;
  document.querySelectorAll('[data-language-label]').forEach((label) => { label.textContent = option.textContent; });
  document.querySelectorAll<HTMLAnchorElement>('[data-language]').forEach((link) => {
    if (link.dataset.language === code) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

applyCountry(restorePreference('wokiee-country', 'US'));
applyLanguage(document.documentElement.lang);
localizeInternalLinks();
document.addEventListener('click', (event) => {
  const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="/"]');
  if (!anchor) return;
  if (anchor.hasAttribute('data-language')) return;
  const prefix = currentPrefix();
  if (!prefix) return;
  const url = new URL(anchor.href, window.location.origin);
  const path = url.pathname.replace(/^\/(en|it|fr|de|ar)(?=\/|$)/, '') || '/';
  url.pathname = `/${prefix}${path === '/' ? '/' : path}`;
  anchor.href = `${url.pathname}${url.search}${url.hash}`;
}, true);
menus.forEach((menu) => {
  menu.querySelectorAll<HTMLAnchorElement>('a[data-language]').forEach((link) => {
    link.addEventListener('click', () => {
      const code = link.dataset.language!;
      savePreference('wokiee-language', code);
      document.cookie = `wokiee-language=${encodeURIComponent(code)};path=/;max-age=${60 * 60 * 24 * 365}`;
      document.cookie = `wp-wpml_current_language=${encodeURIComponent(code)};path=/;max-age=${60 * 60 * 24 * 365}`;
      const target = new URL(link.href);
      target.hash = window.location.hash;
      link.href = target.href;
    });
  });
  menu.addEventListener('toggle', () => {
    if (menu.open) menus.forEach((other) => { if (other !== menu) other.open = false; });
  });
  menu.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.country) {
        applyCountry(button.dataset.country);
        savePreference('wokiee-country', button.dataset.country);
        document.cookie = `wcml_client_currency=${encodeURIComponent(button.dataset.currency || 'USD')};path=/;max-age=${60 * 60 * 24 * 365}`;
        document.documentElement.dataset.currency = button.dataset.currency || 'USD';
        refreshWithLocale();
      }
      menu.open = false;
      menu.querySelector('summary')?.focus();
    });
  });
});
document.addEventListener('click', (event) => {
  menus.forEach((menu) => { if (!menu.contains(event.target as Node)) menu.open = false; });
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (menus.some((menu) => menu.open)) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  menus.forEach((menu) => {
    if (!menu.open) return;
    menu.open = false;
    menu.querySelector('summary')?.focus();
  });
}, true);
window.addEventListener('storage', (event) => {
  if (event.key === 'wokiee-country' || event.key === null) applyCountry(restorePreference('wokiee-country', 'US'));
  if (event.key === 'wokiee-language' || event.key === null) applyLanguage(document.documentElement.lang);
});
