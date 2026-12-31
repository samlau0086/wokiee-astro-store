import { graphql } from './wordpress';
import type { RequestLocale } from './i18n';

export interface BlogPost {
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
export const blogDate = (date: string) => new Intl.DateTimeFormat('en-US', {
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
    query BlogList($first: Int, $last: Int, $after: String, $before: String, $category: String) {
      posts(first: $first, last: $last, after: $after, before: $before,
        where: { status: PUBLISH, hasPassword: false, categoryName: $category, orderby: { field: DATE, order: DESC } }) {
        nodes { ${fields} }
        pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
      }
      popular: posts(first: 5, where: { status: PUBLISH, hasPassword: false, orderby: { field: COMMENT_COUNT, order: DESC } }) {
        nodes { ${fields} }
      }
    }`, { first: before ? undefined : 5, last: before ? 5 : undefined, after, before, category });
}

export async function getBlogPost(slug: string, locale?: RequestLocale) {
  const result = await graphql<{ posts: { nodes: BlogPost[] }; popular: { nodes: BlogPost[] } }>(`
    query BlogArticle($slug: String!) {
      posts(first: 1, where: { name: $slug, status: PUBLISH, hasPassword: false }) { nodes { ${fields} content status } }
      popular: posts(first: 5, where: { status: PUBLISH, hasPassword: false, orderby: { field: COMMENT_COUNT, order: DESC } }) {
        nodes { ${fields} }
      }
    }`, { slug });
  return { post: result.posts.nodes[0] || null, popular: result.popular };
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
