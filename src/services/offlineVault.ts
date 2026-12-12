import { openDB } from 'idb';

const OFFLINE_DB_NAME = 'songdrop_audio_db';
const STORE_NAME = 'tracks';

interface OfflineTrackRecord {
  id: string;
  blob: Blob;
  size: number;
  savedAt: number;
}

async function getOfflineDb() {
  return openDB(OFFLINE_DB_NAME, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    },
  });
}

export async function saveOfflineTrack(id: string, blob: Blob): Promise<void> {
  const db = await getOfflineDb();
  const record: OfflineTrackRecord = {
    id,
    blob,
    size: blob.size,
    savedAt: Date.now(),
  };
  await db.put(STORE_NAME, record);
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
    const all = (await db.getAll(STORE_NAME)) as OfflineTrackRecord[];
    return all.reduce((sum, item) => sum + (item.size || item.blob?.size || 0), 0);
  } catch {
    return 0;
  }
}
