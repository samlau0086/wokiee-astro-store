const form = document.querySelector<HTMLFormElement>('#contact-form');
if (form) {
  const status = form.querySelector<HTMLElement>('#contact-status')!;
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  let sending = false;
  const updateConditionalFields = () => {
    form.querySelectorAll<HTMLElement>('[data-condition-field]').forEach((container) => {
      const source = form.elements.namedItem(container.dataset.conditionField!) as HTMLSelectElement;
      const field = container.querySelector<HTMLTextAreaElement>('textarea')!;
      const visible = source.value === container.dataset.conditionValue;
      container.hidden = !visible;
      field.disabled = !visible;
      field.required = visible;
      if (!visible) {
        field.removeAttribute('aria-invalid');
        container.querySelector<HTMLElement>('[data-field-error]')!.hidden = true;
      }
    });
  };
  form.addEventListener('change', updateConditionalFields);
  updateConditionalFields();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending || !form.reportValidity()) return;
    sending = true;
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    status.hidden = true;
    form.querySelectorAll<HTMLElement>('[data-field-error]').forEach((node) => { node.hidden = true; node.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach((node) => node.removeAttribute('aria-invalid'));
    const data = new FormData(form);
    const fields = Object.fromEntries([...data.entries()].filter(([key]) => /^\d+$/.test(key)));
    try {
      const response = await fetch(form.dataset.endpoint || '/api/contact', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields, website: data.get('website') || '' }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        for (const error of result.errors || []) {
          // 后端字段 ID 作为数字使用，避免构造任意选择器。
          const id = Number(error.id);
          if (!Number.isSafeInteger(id)) continue;
          const field = document.getElementById(`contact-${id}`);
          const message = document.getElementById(`contact-error-${id}`);
          field?.setAttribute('aria-invalid', 'true');
          if (message) { message.textContent = error.message; message.hidden = false; }
        }
        throw new Error(result.message || 'Could not send your message. Please try again.');
      }
      status.textContent = result.message;
      status.dataset.state = 'success';
      form.reset();
      updateConditionalFields();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not send your message. Please try again.';
      status.dataset.state = 'error';
    } finally {
      sending = false;
      button.disabled = false;
      form.removeAttribute('aria-busy');
      status.hidden = false;
      const invalid = form.querySelector<HTMLElement>('[aria-invalid="true"]');
      (invalid || status).focus();
    }
  });
}
