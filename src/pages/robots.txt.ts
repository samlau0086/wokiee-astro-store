import type { APIRoute } from 'astro';
import { siteOrigin } from '../lib/seo';

export const GET: APIRoute = ({ url }) => new Response(
  `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${siteOrigin(url)}/sitemap.xml\n`,
  { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' } },
);
