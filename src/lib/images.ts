// 与 Astro 默认图片服务的 URL 参数保持一致，供客户端切换图库时复用。
export function optimizedImageUrl(source: string, width: number, height: number) {
  if (!/^https?:\/\//i.test(source) && !source.startsWith('/images/')) return source;
  if (/^https?:\/\//i.test(source) && typeof document !== 'undefined') {
    const domains: string[] = JSON.parse(document.documentElement.dataset.imageDomains || '[]');
    if (!domains.includes(new URL(source).hostname)) return source;
  }
  const params = new URLSearchParams({ href: source, w: String(width), h: String(height), f: 'webp' });
  return `/_image?${params}`;
}

export function setResponsiveImage(image: HTMLImageElement, source: string, width: number, height: number) {
  const target = optimizedImageUrl(source, width, height);
  image.src = target;
  image.dataset.imageComponent = 'true';
  if (target === source) {
    image.removeAttribute('srcset');
    return;
  }
  const widths = [...new Set([320, 480, 640, 960, width].filter((value) => value <= width))].sort((a, b) => a - b);
  image.srcset = widths.map((value) => `${optimizedImageUrl(source, value, Math.round(value * height / width))} ${value}w`).join(', ');
}
