import * as Tabs from '@radix-ui/react-tabs';
import type { Track } from '@shared/types';
import { ListMusic, Mic2, Radio, Sparkles } from 'lucide-react';
import { memo, useState } from 'react';
import { SyncedLyricsBody } from '@/components/player/SyncedLyricsPanel';
import { FALLBACK_COVER, getTrackCoverUrl } from '@/data/homeContexts';
import type { ParsedLyricLine } from '@/hooks/useTrackLyrics';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import type { FullscreenPanelTab } from '@/stores/uiStore';
import { formatArtistList } from '@/workers/catalogEngine';

const UP_NEXT_PAGE_SIZE = 50;

export interface CompanionPanelsProps {
  track: Track;
  isBlindMasked: boolean;
  fullscreenTab: FullscreenPanelTab;
  setFullscreenTab: (tab: FullscreenPanelTab) => void;
  echoesTracks: Track[];
  radioActive: boolean;
  onStartRadio: () => void;
  onSelectEchoesTrack: (item: Track) => void;
  lyricsLoading: boolean;
  syncedLines: ParsedLyricLine[];
  plainLyrics: string | null;
}

export const CompanionTabs = memo(function CompanionTabs({
  track,
  isBlindMasked,
  fullscreenTab,
  setFullscreenTab,
  echoesTracks,
  radioActive,
  onStartRadio,
  onSelectEchoesTrack,
  lyricsLoading,
  syncedLines,
  plainLyrics,
}: CompanionPanelsProps) {
  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const jumpToQueueIndex = usePlayerStore((s) => s.jumpToQueueIndex);

  const [pageState, setPageState] = useState({ queue, count: UP_NEXT_PAGE_SIZE });
  const visibleCount = pageState.queue === queue ? pageState.count : UP_NEXT_PAGE_SIZE;

  const startIdx = Math.max(0, currentIndex);
  const totalFromCurrent = Math.max(0, queue.length - startIdx);
  const upcomingCount = Math.max(0, totalFromCurrent - 1);
  const shownCount = Math.min(totalFromCurrent, visibleCount);
  const remainingCount = Math.max(0, totalFromCurrent - shownCount);
  const visibleSlice = queue.slice(startIdx, startIdx + shownCount);

  return (
    <Tabs.Root
      value={fullscreenTab}
      onValueChange={(v) => setFullscreenTab(v as FullscreenPanelTab)}
      className="flex flex-1 min-h-0 flex-col overflow-hidden"
    >
      <Tabs.List className="grid grid-cols-3 border-b border-white/8 p-1.5 gap-1 flex-shrink-0">
        {(
          [
            { key: 'lyrics', label: 'Lyrics', icon: Mic2 },
            { key: 'queue', label: 'Up Next', icon: ListMusic },
            { key: 'echoes', label: 'Echoes', icon: Sparkles },
          ] as const
        ).map(({ key, label, icon: Icon }) => {
          const active = fullscreenTab === key;
          return (
            <Tabs.Trigger
              key={key}
              value={key}
              className={`inline-flex items-center justify-center gap-1.5 rounded-2xl py-2 text-xs font-bold transition-colors cursor-pointer ${
                active ? 'bg-white/12 text-white shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Icon
                className="h-3.5 w-3.5"
                style={active ? { color: 'var(--player-accent)' } : undefined}
                aria-hidden="true"
              />
              <span>{label}</span>
            </Tabs.Trigger>
          );
        })}
      </Tabs.List>

      {/* Lyrics Tab */}
      <Tabs.Content value="lyrics" className="flex-1 min-h-0 overflow-hidden">
        <SyncedLyricsBody
          track={track}
          isBlindMasked={isBlindMasked}
          isLoading={lyricsLoading}
          syncedLines={syncedLines}
          plainLyrics={plainLyrics}
        />
      </Tabs.Content>

      {/* Up Next Queue Tab (Paginated — all 200+ tracks accessible) */}
      <Tabs.Content
        value="queue"
        data-native-scroll="true"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] p-3 space-y-1.5"
      >
        {isBlindMasked ? (
          <div className="flex h-full items-center justify-center text-center text-xs text-slate-400 px-6">
            Blind Listen active — Up Next unlocks after reveal.
          </div>
        ) : (
          <>
            {visibleSlice.map((item, offset) => {
              const absIdx = startIdx + offset;
              const isCur = absIdx === currentIndex;
              return (
                <div key={`${item.id}-${absIdx}`}>
                  {offset === 1 && (
                    <div className="flex items-center justify-between px-2 pt-2 pb-1 text-[10px] font-mono font-bold uppercase tracking-[0.18em] text-slate-400/80">
                      <span>Next Up</span>
                      <span className="tabular-nums text-slate-500">
                        {upcomingCount} {upcomingCount === 1 ? 'track' : 'tracks'}
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      jumpToQueueIndex(absIdx);
                    }}
                    style={
                      isCur
                        ? {
                            borderColor:
                              'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)',
                            background:
                              'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.12)',
                          }
                        : undefined
                    }
                    className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors cursor-pointer border ${
                      isCur ? '' : 'border-transparent hover:bg-white/5'
                    }`}
                  >
                    <img
                      loading="lazy"
                      src={getTrackCoverUrl(item)}
                      width={36}
                      height={36}
                      alt={item.title}
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.dataset.fallback) {
                          img.dataset.fallback = '1';
                          img.src = FALLBACK_COVER;
                        }
                      }}
                      className="h-9 w-9 rounded-lg object-cover flex-shrink-0 bg-obsidian-800"
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        dir="auto"
                        style={isCur ? { color: 'var(--player-accent)' } : undefined}
                        className={`text-xs font-bold truncate ${isCur ? '' : 'text-white'}`}
                      >
                        {item.title}
                      </div>
                      <div dir="auto" className="text-[10px] text-slate-400 truncate">
                        {formatArtistList(item.artist)}
                      </div>
                    </div>
                    {item.duration_formatted && item.duration_formatted !== '0:00' && (
                      <span className="text-[10px] font-mono tabular-nums text-slate-400">
                        {item.duration_formatted}
                      </span>
                    )}
                  </button>
                </div>
              );
            })}

            {remainingCount > 0 && (
              <div className="flex items-center gap-2 pt-2 pb-1">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setPageState((prev) => ({
                      queue,
                      count:
                        (prev.queue === queue ? prev.count : UP_NEXT_PAGE_SIZE) + UP_NEXT_PAGE_SIZE,
                    }));
                  }}
                  className="flex-1 rounded-xl border border-white/10 bg-white/[0.05] py-2 text-[11px] font-bold text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
                >
                  Show {Math.min(UP_NEXT_PAGE_SIZE, remainingCount)} more ({remainingCount}{' '}
                  remaining)
                </button>
                {remainingCount <= 120 && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setPageState({ queue, count: totalFromCurrent });
                    }}
                    className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[11px] font-bold text-slate-300 hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    Show all
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </Tabs.Content>

      {/* Echoes 3.1 Tab (Stable list while auditioning tracks + Live Radio Active state) */}
      <Tabs.Content
        value="echoes"
        data-native-scroll="true"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] p-3 space-y-2"
      >
        {isBlindMasked ? (
          <div className="flex h-full items-center justify-center text-center text-xs text-slate-400 px-6">
            Blind Listen active — Echoes reveal after the track unmasks.
          </div>
        ) : (
          <>
            {echoesTracks.length > 0 && (
              <button
                type="button"
                disabled={radioActive}
                onClick={onStartRadio}
                style={{
                  borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.38)',
                  background: radioActive
                    ? 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.22)'
                    : 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.13)',
                  color: 'var(--player-accent)',
                }}
                className={`flex w-full items-center justify-center gap-2 rounded-2xl border py-2.5 text-xs font-bold transition-all ${
                  radioActive ? 'cursor-default' : 'hover:brightness-115 cursor-pointer'
                }`}
              >
                {radioActive ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 rounded-full animate-pulse"
                      style={{ background: 'var(--player-accent)' }}
                    />
                    <span>Echoes Radio Active</span>
                  </>
                ) : (
                  <>
                    <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Start Radio from this Track</span>
                  </>
                )}
              </button>
            )}
            {echoesTracks.map((item) => {
              const isPlayingThis = item.id === track.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectEchoesTrack(item)}
                  style={
                    isPlayingThis
                      ? {
                          borderColor:
                            'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)',
                          background:
                            'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.12)',
                        }
                      : undefined
                  }
                  className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors cursor-pointer border ${
                    isPlayingThis ? '' : 'border-transparent hover:bg-white/5'
                  }`}
                >
                  <img
                    loading="lazy"
                    src={getTrackCoverUrl(item)}
                    width={36}
                    height={36}
                    alt={item.title}
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallback) {
                        img.dataset.fallback = '1';
                        img.src = FALLBACK_COVER;
                      }
                    }}
                    className="h-9 w-9 rounded-lg object-cover flex-shrink-0 bg-obsidian-800"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      dir="auto"
                      style={isPlayingThis ? { color: 'var(--player-accent)' } : undefined}
                      className={`text-xs font-bold truncate ${isPlayingThis ? '' : 'text-white'}`}
                    >
                      {item.title}
                    </div>
                    <div dir="auto" className="text-[10px] text-slate-400 truncate">
                      {formatArtistList(item.artist)}
                    </div>
                  </div>
                  {item.duration_formatted && item.duration_formatted !== '0:00' && (
                    <span className="text-[10px] font-mono tabular-nums text-slate-400">
                      {item.duration_formatted}
                    </span>
                  )}
                </button>
              );
            })}
          </>
        )}
      </Tabs.Content>
    </Tabs.Root>
  );
});
