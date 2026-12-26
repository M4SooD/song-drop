import type { CompactCatalogV3, HydratedCatalog, SearchResultBundle } from '@shared/types';
import { openDB } from 'idb';
import { hydrateCompactCatalog } from './catalogEngine';
import { searchCatalog } from './catalogSearch';

const CATALOG_DB_NAME = 'songdrop_catalog_db';

export type WorkerRequest =
  | { id: number; type: 'hydrate'; payload: CompactCatalogV3 }
  | { id: number; type: 'fetch_and_hydrate'; url: string; cacheKey?: string }
  | { id: number; type: 'read_cached_and_hydrate'; cacheKey: string }
  | { id: number; type: 'search'; query: string; limit?: number };

export type WorkerResponse =
  | { id: number; type: 'hydrate'; result: HydratedCatalog }
  | { id: number; type: 'fetch_and_hydrate'; result: HydratedCatalog }
  | { id: number; type: 'read_cached_and_hydrate'; result: HydratedCatalog | null }
  | { id: number; type: 'search'; result: SearchResultBundle }
  | { id: number; type: 'error'; message: string };

let currentCatalog: HydratedCatalog | null = null;
let dbPromise: ReturnType<typeof openDB> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB(CATALOG_DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv');
        }
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

async function readCachedRaw(cacheKey: string): Promise<CompactCatalogV3 | null> {
  try {
    const db = await getDb();
    const raw = (await db.get('kv', cacheKey)) as CompactCatalogV3 | undefined;
    if (raw && raw.v === 3 && !raw.is_boot && Array.isArray(raw.t_rows)) {
      return raw;
    }
  } catch {
    // IndexedDB unavailable in private browsing
  }
  return null;
}

async function writeCachedRaw(cacheKey: string, raw: CompactCatalogV3): Promise<void> {
  if (raw.is_boot) return;
  try {
    const db = await getDb();
    await db.put('kv', raw, cacheKey);
    const keys = await db.getAllKeys('kv');
    for (const key of keys) {
      if (typeof key === 'string' && key.startsWith('catalog_v') && key !== cacheKey) {
        await db.delete('kv', key);
      }
    }
  } catch {
    // Non-fatal quota error
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'hydrate') {
      currentCatalog = hydrateCompactCatalog(msg.payload);
      const res: WorkerResponse = { id: msg.id, type: 'hydrate', result: currentCatalog };
      self.postMessage(res);
      return;
    }
    if (msg.type === 'read_cached_and_hydrate') {
      const cached = await readCachedRaw(msg.cacheKey);
      if (cached) {
        currentCatalog = hydrateCompactCatalog(cached);
        const res: WorkerResponse = {
          id: msg.id,
          type: 'read_cached_and_hydrate',
          result: currentCatalog,
        };
        self.postMessage(res);
      } else {
        const res: WorkerResponse = {
          id: msg.id,
          type: 'read_cached_and_hydrate',
          result: null,
        };
        self.postMessage(res);
      }
      return;
    }
    if (msg.type === 'fetch_and_hydrate') {
      const fetchRes = await fetch(msg.url, { priority: 'low' } as RequestInit);
      if (!fetchRes.ok) {
        throw new Error(`Failed to fetch catalog (${fetchRes.status})`);
      }
      const raw = (await fetchRes.json()) as CompactCatalogV3;
      currentCatalog = hydrateCompactCatalog(raw);
      const res: WorkerResponse = { id: msg.id, type: 'fetch_and_hydrate', result: currentCatalog };
      self.postMessage(res);
      if (msg.cacheKey && !raw.is_boot) {
        void writeCachedRaw(msg.cacheKey, raw);
      }
      return;
    }
    if (msg.type === 'search') {
      if (!currentCatalog) {
        throw new Error('CATALOG_NOT_READY');
      }
      const result: SearchResultBundle = searchCatalog(currentCatalog, msg.query, msg.limit ?? 60);
      const res: WorkerResponse = { id: msg.id, type: 'search', result };
      self.postMessage(res);
    }
  } catch (err) {
    const res: WorkerResponse = {
      id: msg.id,
      type: 'error',
      message: err instanceof Error ? err.message : 'Worker error',
    };
    self.postMessage(res);
  }
};
