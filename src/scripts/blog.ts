const form = document.querySelector<HTMLFormElement>('[data-blog-comment-form]');
const share = document.querySelector<HTMLButtonElement>('[data-blog-share]');
const shareStatus = document.querySelector<HTMLElement>('[data-blog-share-status]');

async function copyArticleUrl(value: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Clipboard API 失败时继续尝试传统复制方式。
    }
  }

  const input = document.createElement('textarea');
  input.value = value;
  input.setAttribute('readonly', '');
  input.style.position = 'fixed';
  input.style.top = '0';
  input.style.left = '-9999px';
  document.body.append(input);
  let copied = false;
  try {
    input.select();
    input.setSelectionRange(0, input.value.length);
    copied = document.execCommand('copy');
  } finally {
    input.remove();
  }
  if (!copied) throw new Error('Copy command failed');
}

share?.addEventListener('click', async () => {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  share.disabled = true;
  if (shareStatus) shareStatus.textContent = '';
  try {
    if (navigator.share) {
      try {
        await navigator.share({ title: document.title, url: url.href });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    await copyArticleUrl(url.href);
    if (shareStatus) shareStatus.textContent = 'Link copied.';
  } catch {
    if (shareStatus) shareStatus.textContent = 'Could not share this article. Please copy the address from your browser.';
  } finally {
    share.disabled = false;
  }
});

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  if (submit.disabled || !form.reportValidity()) return;
  const status = form.querySelector<HTMLElement>('[data-blog-comment-status]')!;
  const label = submit.querySelector<HTMLElement>('[data-blog-submit-label]')!;
  const skeleton = submit.querySelector<HTMLElement>('[data-blog-submit-skeleton]')!;
  const data = new FormData(form);
  submit.disabled = true;
  submit.setAttribute('aria-busy', 'true');
  label.style.visibility = 'hidden';
  skeleton.hidden = false;
  status.textContent = '';
  try {
    const response = await fetch('/api/blog/comments', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postId: Number(form.dataset.postId),
        name: data.get('name'), email: data.get('email'), comment: data.get('comment'),
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'Could not post your comment. Please try again.');
    status.textContent = 'Your comment has been submitted and is awaiting approval.';
    form.querySelector<HTMLTextAreaElement>('[name="comment"]')!.value = '';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Could not post your comment. Please try again.';
  } finally {
    submit.disabled = false;
    submit.setAttribute('aria-busy', 'false');
    label.style.visibility = '';
    skeleton.hidden = true;
  }
});
