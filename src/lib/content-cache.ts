import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const pending = new Map<string, Promise<unknown>>();
const maxFiles = 1000;
let nextCleanup = 0;

function settings(kind: 'content' | 'stock') {
  const configuredTtl = process.env.CONTENT_CACHE_TTL_SECONDS ?? import.meta.env?.CONTENT_CACHE_TTL_SECONDS;
  const ttl = configuredTtl === undefined ? 86400 : Number(configuredTtl);
  const configuredStockTtl = process.env.PRODUCT_STOCK_CACHE_TTL_SECONDS ?? import.meta.env?.PRODUCT_STOCK_CACHE_TTL_SECONDS;
  const stockTtl = configuredStockTtl === undefined ? 300 : Number(configuredStockTtl);
  const contentTtl = Number.isFinite(ttl) && ttl >= 0 ? ttl : 86400;
  const seconds = kind === 'stock' && contentTtl !== 0
    ? (Number.isFinite(stockTtl) && stockTtl >= 0 ? stockTtl : 300)
    : contentTtl;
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
export async function cachedContent<T>(key: string, load: () => Promise<T>, kind: 'content' | 'stock' = 'content'): Promise<T> {
  const { ttl, directory } = settings(kind);
  if (ttl === 0) return load();
  const digest = createHash('sha256').update(JSON.stringify({ key, kind })).digest('hex');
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
