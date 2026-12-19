export interface Track {
  id: string;
  message_id: string | number;
  title: string;
  artist: string;
  album: string;
  year: string | number;
  duration: number;
  duration_formatted: string;
  cover_url: string;
  playlists: string[];
  genres: string[];
  playlist_subfilters?: Record<string, string>;
  sub_filter: string;
  hidden: boolean;
}

export interface ArtistSummary {
  name: string;
  count: number;
  img: string;
}

export interface PlaylistConfigItem {
  cover: string;
  desc: string;
  col?: string;
  color: string;
}

export interface CollectionConfigItem {
  tagline?: string;
  subtitle?: string;
  desc?: string;
  accent?: string;
  color?: string;
  icon?: string;
  playlists: string[];
}

export interface GenreInfo {
  count: number;
  gradient?: string;
  desc?: string;
}

/**
 * Compact Catalog v3 columnar row tuple emitted by build_cloudflare_public.py:
 * [id, message_id, title, artist, album, year, duration, packedCover, plIdxs, genreIdxs, subfilterMap|0, subFilter, hidden01]
 */
export type CompactTrackRow = [
  string,
  string | number,
  string,
  string,
  string,
  string | number,
  number,
  string,
  number[],
  number[],
  Record<string, string> | 0,
  string,
  0 | 1,
];

export type CompactArtistRow = [string, number, string];

export interface CompactCatalogV3 {
  v: 3;
  is_boot?: 1;
  pl_names: string[];
  g_names: string[];
  t_rows: CompactTrackRow[];
  a_rows: CompactArtistRow[];
  daily_ids?: string[];
  playlists: Record<string, number>;
  genres: Record<string, GenreInfo>;
  years: Record<string, number>;
  playlist_config: Record<string, PlaylistConfigItem>;
  collections: Record<string, CollectionConfigItem>;
}

export interface HydratedCatalog {
  v: 3;
  is_boot?: 1;
  tracks: Track[];
  all_artists: ArtistSummary[];
  daily_ids: string[];
  playlists: Record<string, number>;
  genres: Record<string, GenreInfo>;
  years: Record<string, number>;
  playlist_config: Record<string, PlaylistConfigItem>;
  collections: Record<string, CollectionConfigItem>;
}

export interface VisualItem {
  id: string;
  t: string;
  d?: string;
  g?: string;
}

export interface VisualsCatalog {
  live: VisualItem[];
  videos: VisualItem[];
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface PersonalPlaylist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface TrackPlayStats {
  plays: number;
  lastPlayedAt: number;
  skips: number;
}

export interface TasteProfileV2 {
  version: 2;
  trackStats: Record<string, TrackPlayStats>;
  blindReveals: number;
  dailyStamps: number;
}

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

export interface UserSyncPayload {
  favorites: string[];
  pinnedRooms?: string[];
  personalPlaylists: PersonalPlaylist[];
  dailyStamps: string[];
  recentPlaylists: string[];
  tasteProfile: TasteProfileV2;
  updatedAt: number;
}

export interface SearchResultBundle {
  tracks: Track[];
  artists: ArtistSummary[];
  playlists: string[];
  genres?: string[];
  didYouMean: string | null;
}
