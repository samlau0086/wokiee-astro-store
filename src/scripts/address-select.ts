// UNDP 2025 年报告（2023 年数据），欧美 HDI >= 0.900 的国家优先。
const priorityHdi: Record<string, number> = {
  IS: 0.972, NO: 0.970, CH: 0.970, DK: 0.962, DE: 0.959, SE: 0.959,
  NL: 0.955, BE: 0.951, IE: 0.949, FI: 0.948, GB: 0.946, CA: 0.939,
  LI: 0.938, US: 0.938, SI: 0.931, AT: 0.930, MT: 0.924, LU: 0.922,
  FR: 0.920, ES: 0.918, CZ: 0.915, IT: 0.915, SM: 0.915, AD: 0.913,
  CY: 0.913, GR: 0.908, PL: 0.906, EE: 0.905,
};
const collator = new Intl.Collator('en', { sensitivity: 'base' });
const flagUrls = import.meta.glob<string>('../../node_modules/flag-icons/flags/4x3/*.svg', {
  eager: true, query: '?url', import: 'default',
});

export function sortCountries(countries: Record<string, string>) {
  return Object.entries(countries).sort(([leftCode, leftName], [rightCode, rightName]) =>
    (priorityHdi[rightCode] || 0) - (priorityHdi[leftCode] || 0) || collator.compare(leftName, rightName));
}

const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').trim();

export function enhanceAddressSelect(select: HTMLSelectElement, withFlags = false) {
  const originalLabel = select.closest<HTMLElement>('label, .checkout-field, .account-field')!;
  const label = document.createElement('div');
  label.className = originalLabel.className;
  label.append(...originalLabel.childNodes);
  originalLabel.replaceWith(label);
  const name = label.querySelector('span')!.textContent!;
  const required = select.required;
  const choices = [...select.options].filter((option) => option.value);
  const wrapper = document.createElement('div');
  wrapper.className = 'address-select';
  const control = document.createElement('div');
  control.className = 'address-select-control';
  const input = document.createElement('input');
  input.type = 'text';
  input.id = `address-${select.name}-search`;
  const caption = label.querySelector('span')!;
  caption.id = `${input.id}-label`;
  input.setAttribute('aria-labelledby', caption.id);
  input.required = required;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-haspopup', 'listbox');
  input.setAttribute('aria-expanded', 'false');
  input.placeholder = select.options[0].text;
  const selectedFlag = document.createElement('span');
  selectedFlag.className = 'address-select-flag';
  selectedFlag.setAttribute('aria-hidden', 'true');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'address-select-toggle';
  toggle.tabIndex = -1;
  toggle.setAttribute('aria-label', `Show ${name.toLowerCase()} options`);
  toggle.title = `Show ${name.toLowerCase()} options`;
  toggle.append(document.querySelector<HTMLTemplateElement>('#address-select-chevron')!.content.cloneNode(true));
  const panel = document.createElement('div');
  panel.className = 'address-select-panel';
  panel.hidden = true;
  const list = document.createElement('ul');
  list.id = `${input.id}-options`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', name);
  input.setAttribute('aria-controls', list.id);
  const empty = document.createElement('p');
  empty.className = 'address-select-empty';
  empty.setAttribute('role', 'status');
  empty.textContent = 'No matches found.';
  empty.hidden = true;
  panel.append(list, empty);
  control.append(selectedFlag, input, toggle);
  wrapper.append(control, panel);
  select.hidden = true;
  select.required = false;
  select.after(wrapper);
  let filtered = choices;
  let active = -1;
  let opened = false;
  let positionEvents: AbortController | undefined;
  const dialog = select.closest('dialog');
  const lifecycle = new AbortController();

  function setFlag(element: HTMLElement, code: string) {
    const url = withFlags && flagUrls[`../../node_modules/flag-icons/flags/4x3/${code.toLowerCase()}.svg`];
    element.hidden = !url;
    element.style.backgroundImage = url ? `url("${url}")` : '';
  }

  function syncValue() {
    input.value = choices.find((option) => option.value === select.value)?.text || '';
    setFlag(selectedFlag, select.value);
    control.classList.toggle('has-flag', withFlags && !!select.value);
    input.setCustomValidity(required && !select.value ? `Please select ${name.toLowerCase()}.` : '');
  }

  function highlight(index: number) {
    active = index;
    [...list.children].forEach((node, position) => node.classList.toggle('is-active', position === active));
    const option = list.children[active];
    if (option) {
      input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function renderOptions(query = '') {
    const search = normalize(query);
    filtered = choices.filter((option) => normalize(`${option.text} ${option.value}`).includes(search));
    list.replaceChildren(...filtered.map((option, index) => {
      const item = document.createElement('li');
      item.id = `${list.id}-${index}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.value === select.value));
      item.dataset.value = option.value;
      const flag = document.createElement('span');
      flag.className = 'address-select-flag';
      flag.setAttribute('aria-hidden', 'true');
      setFlag(flag, option.value);
      const text = document.createElement('span');
      text.textContent = option.text;
      item.append(flag, text);
      return item;
    }));
    empty.hidden = filtered.length > 0;
    highlight(search ? (filtered.length ? 0 : -1) : filtered.findIndex((option) => option.value === select.value));
  }

  function positionPanel() {
    const bounds = control.getBoundingClientRect();
    const dialogBounds = dialog?.getBoundingClientRect();
    const below = Math.min(dialogBounds?.bottom ?? innerHeight, innerHeight) - bounds.bottom - 12;
    const above = bounds.top - Math.max(dialogBounds?.top ?? 0, 0) - 12;
    const upwards = below < 220 && above > below;
    panel.classList.toggle('is-above', upwards);
    panel.style.maxHeight = `${Math.max(80, Math.min(260, upwards ? above : below))}px`;
  }

  function open() {
    if (opened) return;
    opened = true;
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    positionPanel();
    renderOptions();
    positionEvents = new AbortController();
    document.addEventListener('scroll', positionPanel, { capture: true, signal: positionEvents.signal });
    window.addEventListener('resize', positionPanel, { signal: positionEvents.signal });
  }

  function close() {
    opened = false;
    positionEvents?.abort();
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    syncValue();
  }

  function choose(code: string) {
    select.value = code;
    close();
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  input.addEventListener('focus', () => { open(); input.select(); });
  input.addEventListener('click', () => open());
  input.addEventListener('input', () => {
    open();
    setFlag(selectedFlag, '');
    control.classList.remove('has-flag');
    renderOptions(input.value);
    input.setCustomValidity('Please choose an option from the list.');
  });
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      highlight(filtered.length ? (active + step + filtered.length) % filtered.length : -1);
    } else if (event.key === 'Enter' && opened) {
      event.preventDefault();
      if (filtered[active]) choose(filtered[active].value);
    } else if (event.key === 'Escape' && opened) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab' && opened) {
      const exact = filtered.find((option) => normalize(option.text) === normalize(input.value) || normalize(option.value) === normalize(input.value));
      if (exact) choose(exact.value);
      else close();
    }
  });
  input.addEventListener('blur', close);
  toggle.addEventListener('pointerdown', (event) => event.preventDefault());
  toggle.addEventListener('click', () => {
    if (opened) close();
    else { input.focus(); open(); }
  });
  // 阻止鼠标及触屏兼容鼠标事件提前移走焦点，保留原生触屏滚动。
  list.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    if (item) choose(item.dataset.value!);
  });
  select.addEventListener('change', close, { signal: lifecycle.signal });
  dialog?.addEventListener('cancel', (event) => {
    if (!opened) return;
    event.preventDefault();
    close();
  }, { signal: lifecycle.signal });
  syncValue();
  return () => {
    close();
    lifecycle.abort();
    wrapper.remove();
    select.hidden = false;
    select.required = required;
  };
}
