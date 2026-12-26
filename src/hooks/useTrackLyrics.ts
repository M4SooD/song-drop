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
  const offsetMatch = lrc.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetSec = offsetMatch?.[1] ? (Number(offsetMatch[1]) || 0) / 1000 : 0;
  const tagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const line of lrc.split('\n')) {
    const matches = [...line.matchAll(tagRe)];
    if (!matches.length) continue;
    const text = line.replace(tagRe, '').trim();
    for (const match of matches) {
      const min = Number(match[1] ?? 0);
      const sec = Number(match[2] ?? 0);
      const msRaw = match[3] ?? '0';
      const ms = Number(msRaw.padEnd(3, '0').slice(0, 3));
      const shifted = Math.max(0, min * 60 + sec + ms / 1000 - offsetSec);
      out.push({ time: shifted, text });
    }
  }
  out.sort((a, b) => a.time - b.time);
  const cleaned: ParsedLyricLine[] = [];
  for (let i = 0; i < out.length; i++) {
    const entry = out[i];
    if (!entry) continue;
    if (!entry.text) {
      const hasNext = i < out.length - 1;
      const prev = cleaned[cleaned.length - 1];
      if (hasNext && prev && prev.text !== '') {
        cleaned.push(entry);
      }
      continue;
    }
    cleaned.push(entry);
  }
  return cleaned;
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
