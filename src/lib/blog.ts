import { graphql } from './wordpress';
import { languages, type RequestLocale } from './i18n';

interface BlogTranslation {
  slug: string;
  status?: string;
  language: { code: string } | null;
}

export interface BlogPost {
  language?: { code: string } | null;
  translations?: BlogTranslation[];
  databaseId: number;
  slug: string;
  title: string;
  excerpt: string;
  content?: string;
  date: string;
  dateGmt: string;
  status?: string;
  commentCount: number | null;
  featuredImage?: { node: { sourceUrl: string; altText: string; mediaDetails?: { width: number; height: number } } } | null;
  author?: { node: { name: string } } | null;
  categories: { nodes: { name: string; slug: string }[] };
  tags: { nodes: { name: string; slug: string }[] };
}

interface BlogConnection {
  nodes: BlogPost[];
  pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string; endCursor: string };
}

export const blogHref = (post: Pick<BlogPost, 'slug'>) => `/blog/${encodeURIComponent(post.slug)}`;
export function blogLanguageHref(post: Pick<BlogPost, 'slug'>, language: string) {
  return `${language === 'en' ? '' : `/${language}`}${blogHref(post)}`;
}

export function blogAlternates(post: BlogPost) {
  return [post, ...(post.translations || [])].flatMap((translation) => {
    const language = languages.find((item) => item.wpmlCode === translation.language?.code);
    return language && translation.status === 'publish'
      ? [{ language: language.code, href: blogLanguageHref(translation, language.code) }]
      : [];
  });
}

export async function publicBlogAlternates(post: BlogPost) {
  const alternates = await Promise.all(blogAlternates(post).map(async (alternate) => {
    if (alternate.href === blogLanguageHref(post, alternate.language)) return alternate;
    const language = languages.find((item) => item.code === alternate.language)!;
    const slug = decodeURIComponent(alternate.href.split('/').pop()!);
    try {
      const target = await getBlogPost(slug, { language: language.code, locale: language.locale, currency: 'USD' });
      return target.post?.slug === slug && target.post.status === 'publish' ? alternate : null;
    } catch (error) {
      console.error('Blog alternate validation failed', { slug, error });
      return null;
    }
  }));
  return alternates.filter((alternate): alternate is NonNullable<typeof alternate> => alternate !== null);
}

const blogLanguage = (locale?: RequestLocale) =>
  languages.find((language) => language.code === (locale?.language || 'en'))!.wpmlCode;
export const blogDate = (date: string, locale = 'en-US') => new Intl.DateTimeFormat(locale, {
  month: 'long', day: '2-digit', year: 'numeric', timeZone: 'UTC',
}).format(new Date(`${date.replace(/Z$/, '')}Z`));

// WordPress 的标题和摘要为已渲染 HTML，转换纯文本用于页面标题及元信息。
export function blogText(html: string) {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—' };
  return html.replace(/<[^>]*>/g, ' ').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, value: string) => {
    if (!value.startsWith('#')) return named[value] || entity;
    const point = value[1].toLowerCase() === 'x' ? parseInt(value.slice(2), 16) : Number(value.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  }).replace(/\s+/g, ' ').trim();
}

const fields = `
  databaseId slug title excerpt date dateGmt commentCount
  featuredImage { node { sourceUrl altText mediaDetails { width height } } }
  author { node { name } }
  categories { nodes { name slug } }
  tags { nodes { name slug } }
`;

export async function getBlogList(after?: string, before?: string, category?: string, locale?: RequestLocale) {
  return graphql<{ posts: BlogConnection; popular: { nodes: BlogPost[] } }>(`
    query BlogList($first: Int, $last: Int, $after: String, $before: String, $category: String, $language: String!) {
      posts(first: $first, last: $last, after: $after, before: $before,
        where: { language: $language, status: PUBLISH, hasPassword: false, categoryName: $category, orderby: { field: DATE, order: DESC } }) {
        nodes { ${fields} }
        pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
      }
      popular: posts(first: 5, where: { language: $language, status: PUBLISH, hasPassword: false, orderby: { field: COMMENT_COUNT, order: DESC } }) {
        nodes { ${fields} }
      }
    }`, { first: before ? undefined : 5, last: before ? 5 : undefined, after, before, category, language: blogLanguage(locale) }, undefined, true, true);
}

export async function getBlogPost(slug: string, locale?: RequestLocale) {
  const language = blogLanguage(locale);
  const result = await requestBlogPost(slug, language, 'all');
  const source = result.posts.nodes[0];
  if (!source || source.language?.code === language) {
    return { post: source || null, popular: result.popular };
  }
  const translation = source.translations?.find((post) =>
    post.language?.code === language && post.status === 'publish',
  );
  if (!translation) return { post: null, popular: result.popular };
  // 译文也走公开文章查询，继续校验发布状态和密码保护。
  const translated = await requestBlogPost(translation.slug, language, language);
  return { post: translated.posts.nodes[0] || null, popular: translated.popular };
}

async function requestBlogPost(slug: string, language: string, lookupLanguage: string) {
  const result = await graphql<{ posts: { nodes: BlogPost[] }; popular: { nodes: BlogPost[] } }>(`
    query BlogArticle($slug: String!, $language: String!, $lookupLanguage: String!) {
      posts(first: 1, where: { language: $lookupLanguage, name: $slug, status: PUBLISH, hasPassword: false }) {
        nodes {
          ${fields} content status language { code }
          translations { slug status language { code } }
        }
      }
      popular: posts(first: 5, where: { language: $language, status: PUBLISH, hasPassword: false, orderby: { field: COMMENT_COUNT, order: DESC } }) {
        nodes { ${fields} }
      }
    }`, { slug, language, lookupLanguage }, undefined, true, true);
  return result;
}

export function blogRestUrl(path: string) {
  const endpoint = process.env.WORDPRESS_GRAPHQL_URL || import.meta.env.WORDPRESS_GRAPHQL_URL;
  if (!endpoint) throw new Error('WordPress endpoint is not configured.');
  const target = new URL(endpoint);
  target.pathname = target.pathname.replace(/\/graphql\/?$/, '') + `/wp-json/wokiee/v1/blog/${path}`;
  target.search = '';
  return target;
}

export interface BlogComments {
  comments: { id: number; name: string; content: string; date: string }[];
  count: number;
  page: number;
  pages: number;
  open: boolean;
  requiresLogin: boolean;
}

export async function getBlogComments(postId: number, page = 1, auth?: string): Promise<BlogComments> {
  const target = blogRestUrl(`${postId}/comments`);
  target.searchParams.set('page', String(page));
  const response = await fetch(target, {
    headers: auth ? { 'x-wokiee-auth': auth } : {},
    cache: 'no-store', signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('Comments are temporarily unavailable.');
  return response.json();
}
