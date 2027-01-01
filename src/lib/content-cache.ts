import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const pending = new Map<string, Promise<unknown>>();
const maxFiles = 1000;
let nextCleanup = 0;

export type ContentCacheKind = 'content' | 'stock' | 'blogList' | 'blogArticle' | 'category' | 'catalog' | 'recommendations' | 'product' | 'variations';

function ttlSeconds(value: string | undefined, fallback: number) {
  if (value === undefined || value.trim() === '') return fallback;
  const seconds = Number(value);
  return Number.isFinite(seconds * 1000) && seconds >= 0 ? seconds : fallback;
}

function settings(kind: ContentCacheKind) {
  const configured = {
    content: process.env.CONTENT_CACHE_TTL_SECONDS ?? import.meta.env?.CONTENT_CACHE_TTL_SECONDS,
    stock: process.env.PRODUCT_STOCK_CACHE_TTL_SECONDS ?? import.meta.env?.PRODUCT_STOCK_CACHE_TTL_SECONDS,
    blogList: process.env.BLOG_LIST_CACHE_TTL_SECONDS ?? import.meta.env?.BLOG_LIST_CACHE_TTL_SECONDS,
    blogArticle: process.env.BLOG_ARTICLE_CACHE_TTL_SECONDS ?? import.meta.env?.BLOG_ARTICLE_CACHE_TTL_SECONDS,
    category: process.env.CATEGORY_CACHE_TTL_SECONDS ?? import.meta.env?.CATEGORY_CACHE_TTL_SECONDS,
    catalog: process.env.CATALOG_CACHE_TTL_SECONDS ?? import.meta.env?.CATALOG_CACHE_TTL_SECONDS,
    recommendations: process.env.PRODUCT_RECOMMENDATIONS_CACHE_TTL_SECONDS ?? import.meta.env?.PRODUCT_RECOMMENDATIONS_CACHE_TTL_SECONDS,
    product: process.env.PRODUCT_CACHE_TTL_SECONDS ?? import.meta.env?.PRODUCT_CACHE_TTL_SECONDS,
    variations: process.env.PRODUCT_VARIATIONS_CACHE_TTL_SECONDS ?? import.meta.env?.PRODUCT_VARIATIONS_CACHE_TTL_SECONDS,
  };
  const contentTtl = ttlSeconds(configured.content, 86400);
  const defaults: Partial<Record<ContentCacheKind, number>> = { stock: 300, recommendations: 86400 };
  const fallback = defaults[kind] ?? contentTtl;
  const seconds = contentTtl === 0 ? 0 : ttlSeconds(configured[kind], fallback);
  return {
    ttl: seconds * 1000,
    directory: resolve(process.env.CONTENT_CACHE_DIR || import.meta.env?.CONTENT_CACHE_DIR || '.cache/public-content'),
  };
}

async function cleanup(directory: string) {
  if (Date.now() < nextCleanup) return;
  nextCleanup = Date.now() + 60000;
  const names = await readdir(directory);
  const files = await Promise.all(names.filter((name) => /^[a-f0-9]{64}\.json$/.test(name)).map(async (name) => {
    const path = join(directory, name);
    const info = await stat(path).catch(() => null);
    return { path, modified: info?.mtimeMs || 0 };
  }));
  files.sort((a, b) => b.modified - a.modified);
  await Promise.all(files.slice(maxFiles).map((file) => unlink(file.path).catch(() => {})));
  const abandoned = names.filter((name) => /^[a-f0-9]{64}\.json\.[a-f0-9-]+\.tmp$/.test(name));
  await Promise.all(abandoned.map(async (name) => {
    const path = join(directory, name);
    const info = await stat(path).catch(() => null);
    if (info && info.mtimeMs < Date.now() - 3600000) await unlink(path).catch(() => {});
  }));
}

// 仅由明确选择的公开内容查询调用，磁盘错误时继续使用后端结果。
export async function cachedContent<T>(key: string, load: () => Promise<T>, kind: ContentCacheKind = 'content'): Promise<T> {
  const { ttl, directory } = settings(kind);
  if (ttl === 0) return load();
  // 完整查询键已包含内容类型，沿用原 content/stock 文件名以复用已有缓存。
  const storageKind = kind === 'stock' ? 'stock' : 'content';
  const digest = createHash('sha256').update(JSON.stringify({ key, kind: storageKind })).digest('hex');
  const path = join(directory, `${digest}.json`);
  const existing = pending.get(path);
  if (existing) return structuredClone(await existing) as T;

  const request = (async () => {
    try {
      const entry = JSON.parse(await readFile(path, 'utf8'));
      if (entry.version === 1 && Number.isFinite(entry.savedAt) && Number.isFinite(entry.expiresAt)
        && Math.min(entry.expiresAt, entry.savedAt + ttl) > Date.now()
        && Object.hasOwn(entry, 'data')) {
        return entry.data as T;
      }
    } catch {
      // 缺失、损坏和不可读的文件均按未命中处理。
    }

    const data = await load();
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await mkdir(directory, { recursive: true });
      const savedAt = Date.now();
      await writeFile(temporary, JSON.stringify({ version: 1, savedAt, expiresAt: savedAt + ttl, data }), { flag: 'wx' });
      await rename(temporary, path);
      await cleanup(directory);
    } catch (error) {
      console.warn('公开内容文件缓存写入失败，已返回后端结果。', error);
    } finally {
      await unlink(temporary).catch(() => {});
    }
    return data;
  })();
  pending.set(path, request);
  try {
    return structuredClone(await request);
  } finally {
    pending.delete(path);
  }
}
