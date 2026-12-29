const menus = [...document.querySelectorAll<HTMLDetailsElement>('[data-locale-menu]')];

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
  const option = document.querySelector<HTMLButtonElement>(`[data-language="${code}"]`);
  if (!option) return;
  document.querySelectorAll('[data-language-label]').forEach((label) => { label.textContent = option.textContent; });
  document.querySelectorAll<HTMLButtonElement>('[data-language]').forEach((button) => { button.setAttribute('aria-pressed', String(button.dataset.language === code)); });
}

applyCountry(restorePreference('wokiee-country', 'US'));
applyLanguage(restorePreference('wokiee-language', 'en'));
menus.forEach((menu) => {
  menu.addEventListener('toggle', () => {
    if (menu.open) menus.forEach((other) => { if (other !== menu) other.open = false; });
  });
  menu.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.country) {
        applyCountry(button.dataset.country);
        savePreference('wokiee-country', button.dataset.country);
      } else if (button.dataset.language) {
        applyLanguage(button.dataset.language);
        savePreference('wokiee-language', button.dataset.language);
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
  if (event.key === 'wokiee-language' || event.key === null) applyLanguage(restorePreference('wokiee-language', 'en'));
});
