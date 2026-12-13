import type { CompactCatalogV3, HydratedCatalog, SearchResultBundle } from '@shared/types';
import { openDB } from 'idb';
import type { WorkerRequest, WorkerResponse } from '@/workers/catalog.worker';
import { hydrateCompactCatalog, searchCatalog } from '@/workers/catalogEngine';

const CATALOG_DB_NAME = 'songdrop_catalog_db';
const CATALOG_CACHE_KEY = 'catalog_v14';
export const BOOT_CATALOG_URL = '/data/boot.json?v=1';
export const FULL_CATALOG_URL = '/data/catalog.json?v=14';

let workerInstance: Worker | null = null;
let rpcSeq = 0;
const pendingRpc = new Map<
  number,
  { resolve: (val: unknown) => void; reject: (err: Error) => void }
>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    workerInstance = new Worker(new URL('../workers/catalog.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerInstance.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = pendingRpc.get(msg.id);
      if (!entry) return;
      pendingRpc.delete(msg.id);
      if (msg.type === 'error') {
        entry.reject(new Error(msg.message));
      } else {
        entry.resolve(msg.result);
      }
    };
    workerInstance.onerror = () => {
      for (const [, entry] of pendingRpc) {
        entry.reject(new Error('Catalog worker error'));
      }
      pendingRpc.clear();
      workerInstance = null;
    };
  }
  return workerInstance;
}

type WorkerRequestPayload =
  | { type: 'hydrate'; payload: CompactCatalogV3 }
  | { type: 'fetch_and_hydrate'; url: string; cacheKey?: string }
  | { type: 'read_cached_and_hydrate'; cacheKey: string }
  | { type: 'search'; query: string; limit?: number };

function callWorker<T>(req: WorkerRequestPayload): Promise<T> {
  const worker = getWorker();
  if (!worker) {
    return Promise.reject(new Error('WebWorker unavailable'));
  }
  const id = ++rpcSeq;
  return new Promise<T>((resolve, reject) => {
    pendingRpc.set(id, {
      resolve: (v) => resolve(v as T),
      reject,
    });
    const fullReq: WorkerRequest = { ...req, id };
    worker.postMessage(fullReq);
  });
}

let catalogDbPromise: ReturnType<typeof openDB> | null = null;

function getCatalogDb() {
  if (!catalogDbPromise) {
    catalogDbPromise = openDB(CATALOG_DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv');
        }
      },
    }).catch((err) => {
      catalogDbPromise = null;
      throw err;
    });
  }
  return catalogDbPromise;
}

export async function readCachedCatalog(): Promise<CompactCatalogV3 | null> {
  try {
    const db = await getCatalogDb();
    const raw = (await db.get('kv', CATALOG_CACHE_KEY)) as CompactCatalogV3 | undefined;
    if (raw && raw.v === 3 && !raw.is_boot && Array.isArray(raw.t_rows)) {
      return raw;
    }
  } catch {
    // IndexedDB unavailable in private browsing
  }
  return null;
}

export async function writeCachedCatalog(raw: CompactCatalogV3): Promise<void> {
  if (raw.is_boot) return;
  try {
    const db = await getCatalogDb();
    await db.put('kv', raw, CATALOG_CACHE_KEY);
  } catch {
    // Non-fatal quota error
  }
}

export async function hydrateInWorker(raw: CompactCatalogV3): Promise<HydratedCatalog> {
  try {
    return await callWorker<HydratedCatalog>({ type: 'hydrate', payload: raw });
  } catch {
    return hydrateCompactCatalog(raw);
  }
}

export async function searchInWorker(
  query: string,
  fallbackCatalog: HydratedCatalog | null,
  limit = 60,
): Promise<SearchResultBundle> {
  try {
    return await callWorker<SearchResultBundle>({ type: 'search', query, limit });
  } catch {
    return fallbackCatalog
      ? searchCatalog(fallbackCatalog, query, limit)
      : { tracks: [], artists: [], playlists: [], didYouMean: null };
  }
}

export async function fetchBootCatalog(): Promise<HydratedCatalog> {
  // Start boot.json fetch immediately in parallel with IndexedDB check (zero sequential IDB stall on cold boot!)
  const bootFetchPromise = fetch(BOOT_CATALOG_URL).then(async (res) => {
    if (!res.ok) throw new Error(`Failed to fetch boot catalog (${res.status})`);
    return (await res.json()) as CompactCatalogV3;
  });

  // On repeat visits, hydrate cached full catalog entirely inside the Worker
  try {
    const cachedHydrated = await callWorker<HydratedCatalog | null>({
      type: 'read_cached_and_hydrate',
      cacheKey: CATALOG_CACHE_KEY,
    });
    if (cachedHydrated) {
      bootFetchPromise.catch(() => {});
      return cachedHydrated;
    }
  } catch {
    const cached = await readCachedCatalog();
    if (cached) {
      bootFetchPromise.catch(() => {});
      return hydrateInWorker(cached);
    }
  }

  const raw = await bootFetchPromise;
  return hydrateInWorker(raw);
}

export async function fetchFullCatalog(): Promise<HydratedCatalog> {
  // Perform fetch + JSON.parse + hydration + IndexedDB write 100% off the main thread in the Worker
  try {
    return await callWorker<HydratedCatalog>({
      type: 'fetch_and_hydrate',
      url: FULL_CATALOG_URL,
      cacheKey: CATALOG_CACHE_KEY,
    });
  } catch {
    const res = await fetch(FULL_CATALOG_URL, { priority: 'low' } as RequestInit);
    if (!res.ok) throw new Error(`Failed to fetch full catalog (${res.status})`);
    const raw = (await res.json()) as CompactCatalogV3;
    const hydrated = await hydrateInWorker(raw);
    void writeCachedCatalog(raw);
    return hydrated;
  }
}
