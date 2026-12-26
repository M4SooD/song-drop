export interface CoverAccent {
  h: number;
  s: number;
  l: number;
  r: number;
  g: number;
  b: number;
  /** Secondary shifted orb RGB channels for smooth Houdini @property interpolation */
  r2?: number;
  g2?: number;
  b2?: number;
  /** Main legible UI accent (progress bar, active pills, lyric glow) */
  accentCss: string;
  /** Translucent accent for buffered range bar */
  bufferedCss: string;
  /** Richer lower-lightness orb color for FullscreenPlayer ambient glow */
  glowCss: string;
  /** Secondary shifted orb hue for depth */
  glowSecondaryCss: string;
  /** RGB triplet string "r, g, b" for rgba(var(--accent-rgb), alpha) */
  rgbTriplet: string;
}

const MAX_CACHE_ENTRIES = 250;
const accentCache = new Map<string, CoverAccent>();
let singletonCanvas: HTMLCanvasElement | null = null;
let singletonCtx: CanvasRenderingContext2D | null = null;

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sN = s / 100;
  const lN = l / 100;
  const c = (1 - Math.abs(2 * lN - 1)) * sN;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lN - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rN = r / 255;
  const gN = g / 255;
  const bN = b / 255;
  const max = Math.max(rN, gN, bN);
  const min = Math.min(rN, gN, bN);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rN) h = ((gN - bN) / d + (gN < bN ? 6 : 0)) * 60;
    else if (max === gN) h = ((bN - rN) / d + 2) * 60;
    else h = ((rN - gN) / d + 4) * 60;
  }
  return [h, s * 100, l * 100];
}

function buildAccent(rawH: number, rawS: number, rawL: number): CoverAccent {
  const h = ((Math.round(rawH) % 360) + 360) % 360;
  // Clamp saturation & lightness so every accent looks refined & legible on Obsidian #07080c
  const s = Math.max(46, Math.min(76, Math.round(rawS)));
  const minL = h >= 210 && h <= 268 ? 64 : 58;
  const maxL = h >= 40 && h <= 68 ? 66 : 70;
  const l = Math.max(minL, Math.min(maxL, Math.round(rawL)));
  const [r, g, b] = hslToRgb(h, s, l);

  const glowS = Math.max(44, Math.min(70, s));
  const glowL = Math.max(36, Math.min(48, l - 18));
  const h2 = (h + 28) % 360;
  const s2 = Math.max(38, glowS - 8);
  const l2 = Math.max(28, glowL - 6);
  const [r2, g2, b2] = hslToRgb(h2, s2, l2);

  return {
    h,
    s,
    l,
    r,
    g,
    b,
    r2,
    g2,
    b2,
    accentCss: 'rgb(var(--accent-r) var(--accent-g) var(--accent-b))',
    bufferedCss: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.32)',
    glowCss: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.42)',
    glowSecondaryCss: 'rgba(var(--accent2-r), var(--accent2-g), var(--accent2-b), 0.22)',
    rgbTriplet: `${r}, ${g}, ${b}`,
  };
}

export const DEFAULT_AMBER_ACCENT: CoverAccent = buildAccent(37, 88, 65);

function getSamplingContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!singletonCanvas) {
    singletonCanvas = document.createElement('canvas');
    singletonCanvas.width = 16;
    singletonCanvas.height = 16;
    singletonCtx = singletonCanvas.getContext('2d', { willReadFrequently: true });
  }
  return singletonCtx;
}

export function getCachedCoverAccent(trackId: string): CoverAccent | null {
  return accentCache.get(trackId) ?? null;
}

/**
 * Extracts a refined, Obsidian-safe dominant color directly from an already-loaded
 * same-origin <img> element (0 extra network requests, < 1.8ms on a 16x16 singleton canvas).
 */
export function extractCoverAccentFromImage(trackId: string, img: HTMLImageElement): CoverAccent {
  const cached = accentCache.get(trackId);
  if (cached) return cached;

  const ctx = getSamplingContext();
  if (!ctx || !img.complete || img.naturalWidth === 0) {
    return DEFAULT_AMBER_ACCENT;
  }

  try {
    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(img, 0, 0, 16, 16);
    const { data } = ctx.getImageData(0, 0, 16, 16);

    const bins = Array.from({ length: 12 }, () => ({
      weight: 0,
      hSum: 0,
      sSum: 0,
      lSum: 0,
      count: 0,
    }));

    let validCount = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] ?? 0;
      if (a < 200) continue;
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      const [h, s, l] = rgbToHsl(r, g, b);
      if (l < 14 || l > 88 || s < 16) continue;

      validCount++;
      const binIdx = Math.min(11, Math.floor(h / 30));
      const bin = bins[binIdx];
      if (!bin) continue;
      const w = (s / 100) * (1 - Math.abs(l / 50 - 1));
      bin.weight += w;
      bin.hSum += h * w;
      bin.sSum += s * w;
      bin.lSum += l * w;
      bin.count++;
    }

    let best = bins[0];
    for (const bin of bins) {
      if (best && bin.weight > best.weight) best = bin;
    }

    let result = DEFAULT_AMBER_ACCENT;
    if (validCount >= 10 && best && best.weight > 0.4) {
      const avgS = best.sSum / best.weight;
      if (avgS >= 18) {
        result = buildAccent(best.hSum / best.weight, avgS + 10, best.lSum / best.weight + 6);
      }
    }

    if (accentCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = accentCache.keys().next().value;
      if (firstKey) accentCache.delete(firstKey);
    }
    accentCache.set(trackId, result);
    return result;
  } catch {
    return DEFAULT_AMBER_ACCENT;
  }
}

export function applyCoverAccentToRoot(accent: CoverAccent): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  const [r2, g2, b2] =
    accent.r2 !== undefined && accent.g2 !== undefined && accent.b2 !== undefined
      ? [accent.r2, accent.g2, accent.b2]
      : hslToRgb(
          (accent.h + 28) % 360,
          Math.max(38, Math.min(70, accent.s) - 8),
          Math.max(28, Math.min(48, accent.l - 18) - 6),
        );
  root.setProperty('--accent-r', String(accent.r));
  root.setProperty('--accent-g', String(accent.g));
  root.setProperty('--accent-b', String(accent.b));
  root.setProperty('--accent2-r', String(r2));
  root.setProperty('--accent2-g', String(g2));
  root.setProperty('--accent2-b', String(b2));
  root.setProperty('--accent-rgb', accent.rgbTriplet);
  root.setProperty('--player-accent', accent.accentCss);
  root.setProperty('--player-accent-buffered', accent.bufferedCss);
  root.setProperty('--player-accent-glow', accent.glowCss);
  root.setProperty('--player-accent-glow-2', accent.glowSecondaryCss);
}

export function resetCoverAccentToDefault(): void {
  applyCoverAccentToRoot(DEFAULT_AMBER_ACCENT);
}
