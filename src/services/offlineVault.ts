import { openDB } from 'idb';
import { audioEngine } from '@/services/audioEngine';

const OFFLINE_DB_NAME = 'songdrop_audio_db';
const STORE_NAME = 'tracks';

interface OfflineTrackRecord {
  id: string;
  blob: Blob;
  size: number;
  savedAt: number;
}

let offlineDbPromise: ReturnType<typeof openDB> | null = null;

function getOfflineDb() {
  if (!offlineDbPromise) {
    offlineDbPromise = openDB(OFFLINE_DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      },
    }).catch((err) => {
      offlineDbPromise = null;
      throw err;
    });
  }
  return offlineDbPromise;
}

export async function saveOfflineTrack(id: string, blob: Blob): Promise<void> {
  if (!blob || blob.size === 0) {
    throw new Error('Empty audio payload');
  }
  const db = await getOfflineDb();
  const record: OfflineTrackRecord = {
    id,
    blob,
    size: blob.size,
    savedAt: Date.now(),
  };
  try {
    await db.put(STORE_NAME, record);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      throw new Error('Device storage full — remove some offline tracks first.');
    }
    throw err;
  }
  audioEngine.markOfflineTrack(id, true);
}

export async function getOfflineTrackBlob(id: string): Promise<Blob | null> {
  try {
    const db = await getOfflineDb();
    const record = (await db.get(STORE_NAME, id)) as OfflineTrackRecord | undefined;
    return record?.blob ?? null;
  } catch {
    return null;
  }
}

export async function hasOfflineTrack(id: string): Promise<boolean> {
  try {
    const db = await getOfflineDb();
    const key = await db.getKey(STORE_NAME, id);
    return key !== undefined;
  } catch {
    return false;
  }
}

export async function downloadTrackOffline(id: string, messageId: string | number): Promise<void> {
  const res = await fetch(`/api/stream?msg_id=${encodeURIComponent(String(messageId))}`);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  await saveOfflineTrack(id, blob);
}

export async function deleteOfflineTrack(id: string): Promise<void> {
  const db = await getOfflineDb();
  await db.delete(STORE_NAME, id);
  audioEngine.markOfflineTrack(id, false);
}

export async function clearOfflineTracks(): Promise<void> {
  const db = await getOfflineDb();
  const keys = await db.getAllKeys(STORE_NAME);
  await db.clear(STORE_NAME);
  for (const key of keys) {
    audioEngine.markOfflineTrack(String(key), false);
  }
}

export async function listOfflineTrackIds(): Promise<string[]> {
  try {
    const db = await getOfflineDb();
    const keys = await db.getAllKeys(STORE_NAME);
    return keys.map(String);
  } catch {
    return [];
  }
}

export async function getOfflineUsageBytes(): Promise<number> {
  try {
    const db = await getOfflineDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    let total = 0;
    let cursor = await tx.store.openCursor();
    while (cursor) {
      const rec = cursor.value as OfflineTrackRecord;
      total += rec.size || rec.blob?.size || 0;
      cursor = await cursor.continue();
    }
    await tx.done;
    return total;
  } catch {
    return 0;
  }
}
