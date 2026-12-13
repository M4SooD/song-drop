import type { Track } from '@shared/types';
import { getTrackCoverUrl } from '@/data/homeContexts';

/**
 * Lazy-loaded offscreen Canvas generator for Liner-Note Lyric Quote Cards.
 * Zero initial bundle impact — imported only when the user taps Share on a lyric line.
 */
export async function shareLyricQuoteCard(
  track: Track,
  lyricLine: string,
): Promise<'shared' | 'downloaded' | 'copied'> {
  const accent =
    getComputedStyle(document.documentElement).getPropertyValue('--player-accent').trim() ||
    '#f6b856';

  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    await navigator.clipboard?.writeText(`"${lyricLine}" — ${track.artist} (${track.title})`);
    return 'copied';
  }

  // Obsidian base + subtle radial accent halo
  ctx.fillStyle = '#07080c';
  ctx.fillRect(0, 0, 1080, 1080);

  const grad = ctx.createRadialGradient(540, 260, 40, 540, 360, 680);
  grad.addColorStop(0, `${accent}38`);
  grad.addColorStop(1, 'rgba(7,8,12,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1080);

  // Subtle editorial border frame
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(48, 48, 984, 984, 44);
  ctx.stroke();

  // Top colophon
  ctx.fillStyle = accent;
  ctx.font = '700 24px monospace';
  ctx.fillText('THE SONG DROP · LINER NOTE', 96, 128);

  // Wrapped lyric quote
  ctx.fillStyle = '#f8f4ec';
  ctx.font = '800 54px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
  const words = lyricLine.trim().split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > 880 && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);

  const startY = Math.max(290, 470 - lines.length * 42);
  lines.slice(0, 6).forEach((ln, idx) => {
    ctx.fillText(ln, 96, startY + idx * 78);
  });

  // Footer track metadata + cover thumbnail
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = getTrackCoverUrl(track);
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error('cover load'));
    });
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(96, 840, 124, 124, 24);
    ctx.clip();
    ctx.drawImage(img, 96, 840, 124, 124);
    ctx.restore();
  } catch {
    // Fallback without cover
  }

  ctx.fillStyle = '#f8f4ec';
  ctx.font = '800 34px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
  ctx.fillText(track.title.slice(0, 38), 248, 892);
  ctx.fillStyle = 'rgba(239,236,225,0.68)';
  ctx.font = '600 26px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
  ctx.fillText(`${track.artist.slice(0, 36)}${track.year ? ` · ${track.year}` : ''}`, 248, 938);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    await navigator.clipboard?.writeText(`"${lyricLine}" — ${track.artist} (${track.title})`);
    return 'copied';
  }

  const file = new File([blob], `songdrop-lyric-${track.id}.png`, { type: 'image/png' });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    await navigator.share({
      files: [file],
      title: `${track.title} — ${track.artist}`,
      text: `"${lyricLine}"`,
    });
    return 'shared';
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
