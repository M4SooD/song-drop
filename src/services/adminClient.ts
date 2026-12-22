import type { CatalogTrackOverride } from '@/services/catalogOverrides';
import { getTelegramWebApp } from '@/services/telegram';
import { useAuthStore } from '@/stores/authStore';

export function getAdminHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (typeof sessionStorage !== 'undefined') {
    const secret = sessionStorage.getItem('poabm_admin_secret');
    if (secret) headers['X-Admin-Secret'] = secret;
  }
  const initData = getTelegramWebApp()?.initData;
  if (initData) {
    headers['X-Telegram-Init-Data'] = initData;
  }
  const token = useAuthStore.getState().sessionToken;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function verifyAdminSession(): Promise<boolean> {
  const headers = getAdminHeaders();
  if (Object.keys(headers).length === 0) return false;
  try {
    const res = await fetch('/api/admin', { headers });
    return res.ok;
  } catch {
    return false;
  }
}

export async function saveTrackOverride(payload: {
  track_id: string;
  playlists?: string[];
  genres?: string[];
  year?: number | string;
  hidden?: boolean;
}): Promise<{ ok: boolean; override?: CatalogTrackOverride; error?: string }> {
  const headers = {
    'Content-Type': 'application/json',
    ...getAdminHeaders(),
  };
  const res = await fetch('/api/admin', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'save_track_override',
      ...payload,
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    override?: CatalogTrackOverride;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || `HTTP ${res.status}` };
  }
  return { ok: true, override: data.override };
}

export async function deleteKvTrack(trackId: string): Promise<void> {
  const headers = {
    'Content-Type': 'application/json',
    ...getAdminHeaders(),
  };
  await fetch('/api/admin', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'delete_kv_track',
      track_id: trackId,
    }),
  }).catch(() => {});
}
