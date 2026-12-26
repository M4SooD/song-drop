import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface StoredRecord {
  id: string;
  blob: Blob;
  size: number;
  savedAt: number;
}

const mockStore = new Map<string, StoredRecord>();
let simulateQuotaError = false;

vi.mock('idb', () => ({
  openDB: vi.fn(async () => ({
    async put(_storeName: string, record: StoredRecord) {
      if (simulateQuotaError) {
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      }
      mockStore.set(record.id, record);
    },
    async get(_storeName: string, key: string) {
      return mockStore.get(key);
    },
    async getKey(_storeName: string, key: string) {
      return mockStore.has(key) ? key : undefined;
    },
    async delete(_storeName: string, key: string) {
      mockStore.delete(key);
    },
    async clear(_storeName: string) {
      mockStore.clear();
    },
    async getAllKeys(_storeName: string) {
      return [...mockStore.keys()];
    },
    transaction(_storeName: string) {
      const entries = [...mockStore.values()];
      let idx = 0;
      const makeCursor = () =>
        idx < entries.length
          ? {
              value: entries[idx],
              async continue() {
                idx += 1;
                return makeCursor();
              },
            }
          : null;
      return {
        store: {
          async openCursor() {
            return makeCursor();
          },
        },
        done: Promise.resolve(),
      };
    },
  })),
}));

import { audioEngine } from '@/services/audioEngine';
import {
  clearOfflineTracks,
  deleteOfflineTrack,
  getOfflineTrackBlob,
  getOfflineUsageBytes,
  hasOfflineTrack,
  listOfflineTrackIds,
  saveOfflineTrack,
} from '@/services/offlineVault';

describe('offlineVault (IndexedDB offline audio storage)', () => {
  beforeEach(() => {
    mockStore.clear();
    simulateQuotaError = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('saves, reads, lists, calculates usage, and deletes offline tracks cleanly', async () => {
    const markSpy = vi.spyOn(audioEngine, 'markOfflineTrack');
    const audioBlobA = new Blob([new Uint8Array(1024)], { type: 'audio/mpeg' });
    const audioBlobB = new Blob([new Uint8Array(2048)], { type: 'audio/mpeg' });

    await saveOfflineTrack('track_a', audioBlobA);
    await saveOfflineTrack('track_b', audioBlobB);

    expect(markSpy).toHaveBeenCalledWith('track_a', true);
    expect(markSpy).toHaveBeenCalledWith('track_b', true);
    expect(await hasOfflineTrack('track_a')).toBe(true);
    expect(await hasOfflineTrack('track_missing')).toBe(false);

    const readBlob = await getOfflineTrackBlob('track_a');
    expect(readBlob?.size).toBe(1024);
    expect(await listOfflineTrackIds()).toEqual(['track_a', 'track_b']);
    expect(await getOfflineUsageBytes()).toBe(3072);

    await deleteOfflineTrack('track_a');
    expect(markSpy).toHaveBeenCalledWith('track_a', false);
    expect(await hasOfflineTrack('track_a')).toBe(false);
    expect(await listOfflineTrackIds()).toEqual(['track_b']);

    await clearOfflineTracks();
    expect(markSpy).toHaveBeenCalledWith('track_b', false);
    expect(await listOfflineTrackIds()).toEqual([]);
    expect(await getOfflineUsageBytes()).toBe(0);
  });

  it('rejects empty audio blobs without writing to IndexedDB', async () => {
    await expect(saveOfflineTrack('empty_track', new Blob([]))).rejects.toThrow(
      'Empty audio payload',
    );
    expect(await listOfflineTrackIds()).toEqual([]);
  });

  it('translates IndexedDB QuotaExceededError into an actionable user message', async () => {
    simulateQuotaError = true;
    const blob = new Blob([new Uint8Array(512)], { type: 'audio/mpeg' });

    await expect(saveOfflineTrack('track_quota', blob)).rejects.toThrow(
      'Device storage full — remove some offline tracks first.',
    );
    expect(await hasOfflineTrack('track_quota')).toBe(false);
  });
});
