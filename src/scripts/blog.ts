const comments = document.querySelector<HTMLElement>('[data-blog-comments]');
const share = document.querySelector<HTMLButtonElement>('[data-blog-share]');
const shareStatus = document.querySelector<HTMLElement>('[data-blog-share-status]');

if (comments) {
  const errorMarkup = comments.querySelector<HTMLTemplateElement>('[data-blog-comments-error]')!.innerHTML;
  async function loadComments() {
    if (!comments || comments.dataset.loading === 'true') return;
    comments.dataset.loading = 'true';
    comments.setAttribute('aria-busy', 'true');
    try {
      const url = new URL(`/api/blog/comments/${comments.dataset.postId}`, location.origin);
      url.searchParams.set('page', comments.dataset.page || '1');
      url.searchParams.set('article', location.pathname);
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(25000) });
      if (!response.ok) throw new Error('Comments are temporarily unavailable.');
      comments.innerHTML = await response.text();
      comments.dataset.loaded = 'true';
      // 异步插入评论后恢复指向具体评论的锚点。
      if (/^#comment-\d+$/.test(location.hash)) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    } catch {
      comments.innerHTML = errorMarkup;
    } finally {
      comments.dataset.loading = 'false';
      comments.setAttribute('aria-busy', 'false');
    }
  }
  comments.addEventListener('click', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('[data-blog-comments-retry]')) return;
    event.preventDefault();
    void loadComments();
  });
  if (comments.dataset.loaded !== 'true') void loadComments();
}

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

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches('[data-blog-comment-form]')) return;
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
