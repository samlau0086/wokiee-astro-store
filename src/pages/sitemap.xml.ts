import type { APIRoute } from 'astro';
import { getCategoryCatalog } from '../lib/wordpress';
import { getBlogList, blogLanguageHref } from '../lib/blog';
import { languages } from '../lib/i18n';
import { demoContent, siteOrigin } from '../lib/seo';
import { informationPages } from '../lib/information';

const xmlText = (value: string) => value.replace(/[<>&"']/g, (character) =>
  ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[character]!));

export const GET: APIRoute = async ({ url }) => {
  try {
    const origin = siteOrigin(url);
    const paths = new Set(['/', '/shop', '/blog', ...informationPages.filter((page) => page.slug !== 'request-return').map((page) => `/${page.slug}`)]);
    const catalog = await getCategoryCatalog(undefined, { language: 'en', currency: 'USD', locale: 'en-US' });
    for (const product of catalog?.products || []) {
      if (!demoContent(product.name, product.slug)) paths.add(`/product/${encodeURIComponent(product.slug)}`);
    }
    for (const category of catalog?.categories || []) {
      if (category.count > 0 && !demoContent(category.name, category.slug)) paths.add(`/product-category/${encodeURIComponent(category.slug)}`);
    }
    for (const language of languages) {
      let after: string | undefined;
      const cursors = new Set<string>();
      do {
        const result = await getBlogList(after, undefined, undefined, { language: language.code, currency: 'USD', locale: language.locale });
        for (const post of result.posts.nodes) {
          if (!demoContent(post.title) && post.slug !== 'hello-world') paths.add(blogLanguageHref(post, language.code));
        }
        after = result.posts.pageInfo.hasNextPage ? result.posts.pageInfo.endCursor : undefined;
        if (after && cursors.has(after)) throw new Error('博客分页游标重复，站点地图生成中止。');
        if (after) cursors.add(after);
      } while (after);
    }
    if (paths.size > 50000) throw new Error('站点地图超过单文件 URL 上限，需要拆分。');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...paths].map((path) => `<url><loc>${xmlText(new URL(path, origin).href)}</loc></url>`).join('\n')}\n</urlset>`;
    return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
  } catch (error) {
    console.error('Sitemap generation failed', error);
    return new Response('Sitemap temporarily unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '300' } });
  }
};
