import type { CompactCatalogV3, HydratedCatalog, SearchResultBundle } from '@shared/types';
import { hydrateCompactCatalog, searchCatalog } from './catalogEngine';

export type WorkerRequest =
  | { id: number; type: 'hydrate'; payload: CompactCatalogV3 }
  | { id: number; type: 'search'; query: string; limit?: number };

export type WorkerResponse =
  | { id: number; type: 'hydrate'; result: HydratedCatalog }
  | { id: number; type: 'search'; result: SearchResultBundle }
  | { id: number; type: 'error'; message: string };

let currentCatalog: HydratedCatalog | null = null;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'hydrate') {
      currentCatalog = hydrateCompactCatalog(msg.payload);
      const res: WorkerResponse = { id: msg.id, type: 'hydrate', result: currentCatalog };
      self.postMessage(res);
      return;
    }
    if (msg.type === 'search') {
      const result: SearchResultBundle = currentCatalog
        ? searchCatalog(currentCatalog, msg.query, msg.limit ?? 60)
        : { tracks: [], artists: [], playlists: [], didYouMean: null };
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
