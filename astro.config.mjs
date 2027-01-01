import { defineConfig } from 'astro/config';
import tailwind from '@astrojs/tailwind';
import node from '@astrojs/node';
import { loadEnv } from 'vite';

const env = loadEnv(process.env.NODE_ENV || 'development', process.cwd(), '');
const wordpressUrl = process.env.WORDPRESS_GRAPHQL_URL || env.WORDPRESS_GRAPHQL_URL;
const imageDomains = ['images.unsplash.com'];
if (wordpressUrl) imageDomains.push(new URL(wordpressUrl).hostname);

export default defineConfig({
  site: process.env.SITE_URL || env.SITE_URL || undefined,
  integrations: [tailwind()],
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  image: { domains: [...new Set(imageDomains)] },
  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'it', 'fr', 'de', 'ar'],
    routing: 'manual',
  },
});
