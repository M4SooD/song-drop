import type { Track } from '@shared/types';
import { useQuery } from '@tanstack/react-query';

export interface ParsedLyricLine {
  time: number;
  text: string;
}

export interface LyricsResult {
  synced: ParsedLyricLine[];
  plain: string | null;
}

function parseLrc(lrc: string): ParsedLyricLine[] {
  const out: ParsedLyricLine[] = [];
  const tagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const line of lrc.split('\n')) {
    const matches = [...line.matchAll(tagRe)];
    if (!matches.length) continue;
    const text = line.replace(tagRe, '').trim();
    if (!text) continue;
    for (const match of matches) {
      const min = Number(match[1] ?? 0);
      const sec = Number(match[2] ?? 0);
      const msRaw = match[3] ?? '0';
      const ms = Number(msRaw.padEnd(3, '0').slice(0, 3));
      out.push({ time: min * 60 + sec + ms / 1000, text });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

export function useTrackLyrics(track: Track | null | undefined, enabled: boolean) {
  return useQuery<LyricsResult>({
    queryKey: ['lyrics', track?.id],
    queryFn: async () => {
      if (!track) return { synced: [], plain: null };
      const params = new URLSearchParams({
        artist: track.artist,
        title: track.title,
      });
      if (track.album) params.set('album', track.album);
      if (track.duration) params.set('duration', String(Math.round(track.duration)));
      const res = await fetch(`/api/lyrics?${params.toString()}`);
      if (!res.ok) return { synced: [], plain: null };
      const data = (await res.json()) as { syncedLyrics?: string; plainLyrics?: string };
      return {
        synced: data.syncedLyrics ? parseLrc(data.syncedLyrics) : [],
        plain: data.plainLyrics ?? null,
      };
    },
    enabled: Boolean(enabled && track),
    staleTime: 60 * 60_000,
  });
}
