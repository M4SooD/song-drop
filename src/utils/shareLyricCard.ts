import type { Track } from '@shared/types';
import { getTrackCoverUrl } from '@/data/homeContexts';

/**
 * Lazy-loaded offscreen Canvas generator for multi-line Liner-Note Lyric Quote Cards.
 * Zero initial bundle impact — imported only when the user exports/shares selected lines.
 */
export async function shareLyricQuoteCard(
  track: Track,
  lyricLines: string[],
): Promise<'shared' | 'downloaded' | 'cancelled' | 'copied'> {
  const cleanLines = lyricLines
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5);
  const quoteText = cleanLines.join('\n');
  if (!quoteText) return 'cancelled';

  const cs = getComputedStyle(document.documentElement);
  const accent = cs.getPropertyValue('--player-accent').trim() || '#f6b856';
  const r = cs.getPropertyValue('--accent-r').trim() || '246';
  const g = cs.getPropertyValue('--accent-g').trim() || '184';
  const b = cs.getPropertyValue('--accent-b').trim() || '86';

  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    await navigator.clipboard?.writeText(`"${quoteText}" — ${track.artist.replace(/;/g, ', ')}`);
    return 'copied';
  }

  // Obsidian base + valid rgba radial halo (never invalid hsl+hex suffix)
  ctx.fillStyle = '#07080c';
  ctx.fillRect(0, 0, 1080, 1080);

  const grad = ctx.createRadialGradient(540, 260, 40, 540, 380, 720);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.28)`);
  grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.08)`);
  grad.addColorStop(1, 'rgba(7, 8, 12, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1080);

  // Subtle editorial border frame
  ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.24)`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(48, 48, 984, 984, 44);
  ctx.stroke();

  // Top colophon
  ctx.fillStyle = accent;
  ctx.font = '700 22px monospace';
  ctx.fillText('THE SONG DROP · LINER NOTE', 96, 124);

  // Word-wrap each selected lyric line cleanly
  const fontSize = cleanLines.length >= 4 ? 42 : cleanLines.length === 3 ? 46 : 52;
  const lineHeight = Math.round(fontSize * 1.42);
  ctx.fillStyle = '#f8f4ec';
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif`;

  const wrapped: string[] = [];
  for (const rawLine of cleanLines) {
    const words = rawLine.split(/\s+/);
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > 888 && cur) {
        wrapped.push(cur);
        cur = w;
      } else {
        cur = test;
      }
    }
    if (cur) wrapped.push(cur);
  }

  const visibleLines = wrapped.slice(0, 9);
  const blockH = visibleLines.length * lineHeight;
  const startY = Math.max(220, Math.round(480 - blockH / 2) + fontSize);
  visibleLines.forEach((ln, idx) => {
    ctx.fillText(ln, 96, startY + idx * lineHeight);
  });

  // Footer cover thumbnail (same-origin /api/cover, safe timeout)
  try {
    const img = new Image();
    img.src = getTrackCoverUrl(track);
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout')), 2500);
      img.onload = () => {
        clearTimeout(t);
        res();
      };
      img.onerror = () => {
        clearTimeout(t);
        rej(new Error('cover load'));
      };
    });
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(96, 840, 124, 124, 24);
    ctx.clip();
    ctx.drawImage(img, 96, 840, 124, 124);
    ctx.restore();
  } catch {
    // Graceful render without cover
  }

  const displayArtist = track.artist
    .split(/[;,]/)
    .map((a) => a.trim())
    .filter(Boolean)
    .join(', ');

  ctx.fillStyle = '#f8f4ec';
  ctx.font = '800 34px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
  ctx.fillText(track.title.slice(0, 38), 248, 892);
  ctx.fillStyle = 'rgba(239, 236, 225, 0.72)';
  ctx.font = '600 26px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
  ctx.fillText(`${displayArtist.slice(0, 36)}${track.year ? ` · ${track.year}` : ''}`, 248, 938);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    await navigator.clipboard?.writeText(`"${quoteText}" — ${displayArtist} (${track.title})`);
    return 'copied';
  }

  const file = new File([blob], `songdrop-lyric-${track.id}.png`, { type: 'image/png' });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: `${track.title} — ${displayArtist}`,
        text: `"${quoteText}"`,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Gesture expired or share unsupported on this browser -> fall through to PNG download!
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}
