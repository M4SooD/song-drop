import type { Track } from '@shared/types';
import { getTrackCoverUrl } from '@/data/homeContexts';
import { isRtlText } from '@/utils/textDirection';
import { formatArtistList } from '@/workers/catalogEngine';

function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${text.slice(0, Math.max(1, lo)).trimEnd()}…`;
}

function wrapLyricLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  maxWidth: number,
): string[] {
  const wrapped: string[] = [];
  for (const rawLine of lines) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth) {
        if (cur) {
          wrapped.push(cur);
          cur = w;
        } else {
          // Single unbroken token wider than maxWidth
          wrapped.push(truncateToWidth(ctx, w, maxWidth));
          cur = '';
        }
      } else {
        cur = test;
      }
    }
    if (cur) wrapped.push(cur);
  }
  return wrapped;
}

/**
 * Lazy-loaded offscreen Canvas generator for multi-line Liner-Note Lyric Quote Cards.
 * Zero initial bundle impact — imported only when the user exports/shares selected lines.
 * Supports LTR & RTL (Persian/Arabic) BiDi typography with collector-print accents.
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

  const displayArtist = formatArtistList(track.artist);

  // Wait briefly for web fonts (Plus Jakarta Sans / Vazirmatn) before offscreen Canvas draw
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => undefined),
      new Promise<void>((res) => setTimeout(res, 600)),
    ]);
  }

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
    await navigator.clipboard?.writeText(`"${quoteText}" — ${displayArtist}`);
    return 'copied';
  }

  // Obsidian base + valid rgba radial halo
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
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.font = '700 22px monospace';
  ctx.fillText('THE SONG DROP · LINER NOTE', 96, 124);
  ctx.restore();

  const isBlockRtl = cleanLines.some(isRtlText);

  // Editorial oversized translucent opening quotation glyph
  ctx.save();
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.22)`;
  ctx.font = '800 132px Georgia, "Times New Roman", serif';
  ctx.textAlign = isBlockRtl ? 'right' : 'left';
  ctx.fillText(isBlockRtl ? '”' : '“', isBlockRtl ? 992 : 88, 252);
  ctx.restore();

  // Adaptive font sizing so wrapped stanza fits comfortably above the footer hairline
  const maxTextWidth = 888;
  let fontSize = cleanLines.length >= 4 ? 42 : cleanLines.length === 3 ? 46 : 52;
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif`;
  let wrapped = wrapLyricLines(ctx, cleanLines, maxTextWidth);
  if (wrapped.length > 7 && fontSize > 38) {
    fontSize = 38;
    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif`;
    wrapped = wrapLyricLines(ctx, cleanLines, maxTextWidth);
  }

  const lineHeight = Math.round(fontSize * 1.42);
  const visibleLines = wrapped.slice(0, 8);
  if (wrapped.length > 8 && visibleLines[7]) {
    visibleLines[7] = truncateToWidth(ctx, `${visibleLines[7]}…`, maxTextWidth);
  }

  const blockH = visibleLines.length * lineHeight;
  const startY = Math.max(248, Math.round(472 - blockH / 2) + fontSize);

  ctx.save();
  ctx.fillStyle = '#f8f4ec';
  ctx.textAlign = isBlockRtl ? 'right' : 'left';
  const textX = isBlockRtl ? 984 : 96;
  visibleLines.forEach((ln, idx) => {
    ctx.direction = isRtlText(ln) ? 'rtl' : 'ltr';
    ctx.fillText(ln, textX, startY + idx * lineHeight);
  });
  ctx.restore();

  // Editorial 1px accent hairline separating stanza from liner-note footer
  ctx.save();
  const ruleGrad = ctx.createLinearGradient(96, 804, 984, 804);
  ruleGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.34)`);
  ruleGrad.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, 0.14)`);
  ruleGrad.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
  ctx.strokeStyle = ruleGrad;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(96, 804);
  ctx.lineTo(984, 804);
  ctx.stroke();
  ctx.restore();

  // Footer cover thumbnail (CORS-safe, graceful layout if unavailable)
  let hasCover = false;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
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
    hasCover = true;
  } catch {
    hasCover = false;
  }

  const footerX = hasCover ? 248 : 96;
  const maxFooterW = 984 - footerX;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f8f4ec';
  ctx.font = '800 34px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
  ctx.direction = isRtlText(track.title) ? 'rtl' : 'ltr';
  ctx.fillText(truncateToWidth(ctx, track.title, maxFooterW), footerX, 892);

  ctx.fillStyle = 'rgba(239, 236, 225, 0.72)';
  ctx.font = '600 26px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
  const subline = `${displayArtist}${track.year ? ` · ${track.year}` : ''}`;
  ctx.direction = isRtlText(displayArtist) ? 'rtl' : 'ltr';
  ctx.fillText(truncateToWidth(ctx, subline, maxFooterW), footerX, 938);
  ctx.restore();

  // Subtle branded attribution footer
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(239, 236, 225, 0.48)';
  ctx.font = '700 18px monospace';
  ctx.fillText('THE SONG DROP · @PicturesOfABrokenMind', 96, 1004);
  ctx.restore();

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
