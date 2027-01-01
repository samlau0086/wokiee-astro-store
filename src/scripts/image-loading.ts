import { optimizedImageUrl } from '../lib/images';

// 响应式布局和抽屉会改变图片位置，按文档中的位置确定加载优先级。
let scheduled = false;
function updateImageLoading() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    for (const image of document.querySelectorAll<HTMLImageElement>('.blog-prose img, .product-description img, .size-guide-content img, .category-hero-description img')) {
      const source = image.getAttribute('src');
      if (!source || image.dataset.imageComponent) continue;
      const originalWidth = Math.max(1, Number(image.getAttribute('width')) || image.naturalWidth || 1200);
      const originalHeight = Math.max(1, Number(image.getAttribute('height')) || image.naturalHeight || originalWidth);
      const width = Math.min(originalWidth, 1600);
      const height = Math.max(1, Math.round(width * originalHeight / originalWidth));
      const optimized = optimizedImageUrl(source, width, height);
      if (optimized === source) continue;
      image.removeAttribute('srcset');
      image.src = optimized;
      image.dataset.imageComponent = 'true';
    }
    for (const image of document.querySelectorAll<HTMLImageElement>('img')) {
      if (!image.getClientRects().length) continue;
      const loading = image.getBoundingClientRect().top + window.scrollY < window.innerHeight ? 'eager' : 'lazy';
      if (image.loading !== loading) image.loading = loading;
    }
  });
}
new MutationObserver(updateImageLoading).observe(document.body, {
  subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden', 'class'],
});
window.addEventListener('resize', updateImageLoading);
document.addEventListener('astro:page-load', updateImageLoading);
updateImageLoading();
