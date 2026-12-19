import type { UserSyncPayload } from '@shared/types';
import { getTelegramWebApp } from '@/services/telegram';
import { useAuthStore } from '@/stores/authStore';
import { useLibraryStore } from '@/stores/libraryStore';

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const initData = getTelegramWebApp()?.initData;
  const token = useAuthStore.getState().sessionToken;
  if (initData) headers['X-Telegram-Init-Data'] = initData;
  else if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export function mergeSyncPayloads(
  local: UserSyncPayload,
  remote: UserSyncPayload,
): UserSyncPayload {
  const favorites = [...new Set([...local.favorites, ...remote.favorites])];
  const pinnedRooms = [
    ...new Set([...(local.pinnedRooms ?? []), ...(remote.pinnedRooms ?? [])]),
  ].slice(0, 24);
  const dailyStamps = [...new Set([...local.dailyStamps, ...remote.dailyStamps])].slice(-365);
  const recentPlaylists = [...new Set([...local.recentPlaylists, ...remote.recentPlaylists])].slice(
    0,
    12,
  );

  const plMap = new Map(local.personalPlaylists.map((p) => [p.id, p]));
  for (const rpl of remote.personalPlaylists) {
    const existing = plMap.get(rpl.id);
    if (!existing || rpl.updatedAt > existing.updatedAt) {
      plMap.set(rpl.id, rpl);
    }
  }

  const mergedStats = { ...local.tasteProfile.trackStats };
  for (const [tid, rst] of Object.entries(remote.tasteProfile.trackStats)) {
    const lst = mergedStats[tid];
    if (!lst) {
      mergedStats[tid] = rst;
    } else {
      mergedStats[tid] = {
        plays: Math.max(lst.plays, rst.plays),
        lastPlayedAt: Math.max(lst.lastPlayedAt, rst.lastPlayedAt),
        skips: Math.max(lst.skips, rst.skips),
      };
    }
  }

  return {
    favorites,
    pinnedRooms,
    personalPlaylists: [...plMap.values()],
    dailyStamps,
    recentPlaylists,
    tasteProfile: {
      version: 2,
      trackStats: mergedStats,
      blindReveals: Math.max(local.tasteProfile.blindReveals, remote.tasteProfile.blindReveals),
      dailyStamps: Math.max(
        dailyStamps.length,
        local.tasteProfile.dailyStamps,
        remote.tasteProfile.dailyStamps,
      ),
    },
    updatedAt: Date.now(),
  };
}

export function exportLocalSyncPayload(): UserSyncPayload {
  const lib = useLibraryStore.getState();
  return {
    favorites: lib.favorites,
    pinnedRooms: lib.pinnedRooms,
    personalPlaylists: lib.personalPlaylists,
    dailyStamps: lib.dailyStamps,
    recentPlaylists: lib.recentPlaylists,
    tasteProfile: lib.tasteProfile,
    updatedAt: Date.now(),
  };
}

export async function syncWithCloud(): Promise<{ ok: boolean; updatedAt?: number }> {
  const headers = buildAuthHeaders();
  if (!headers['X-Telegram-Init-Data'] && !headers.Authorization) {
    return { ok: false };
  }

  try {
    const local = exportLocalSyncPayload();
    const getRes = await fetch('/api/user/sync', { headers });
    if (getRes.status === 401) return { ok: false };
    let merged = local;
    if (getRes.ok) {
      const body = (await getRes.json()) as { ok: boolean; data: UserSyncPayload | null };
      if (body.ok && body.data) {
        merged = mergeSyncPayloads(local, body.data);
        useLibraryStore.setState({
          favorites: merged.favorites,
          pinnedRooms: merged.pinnedRooms ?? [],
          personalPlaylists: merged.personalPlaylists,
          dailyStamps: merged.dailyStamps,
          recentPlaylists: merged.recentPlaylists,
          tasteProfile: merged.tasteProfile,
        });
      }
    }

    const putRes = await fetch('/api/user/sync', {
      method: 'PUT',
      headers,
      body: JSON.stringify(merged),
    });
    if (!putRes.ok) return { ok: false };
    const putBody = (await putRes.json()) as { ok: boolean; updatedAt?: number };
    const ts = putBody.updatedAt ?? Date.now();
    useAuthStore.getState().setLastSyncedAt(ts);
    return { ok: true, updatedAt: ts };
  } catch {
    return { ok: false };
  }
}
