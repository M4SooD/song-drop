import { isRtlText } from '@/utils/textDirection';

export interface PassportShareInput {
  displayName: string;
  username?: string;
  serialNum: string;
  tierName: string;
  nextTierName: string | null;
  tierPct: number;
  score: number;
  likedCount: number;
  stampsCount: number;
  cratesCount: number;
  blindReveals: number;
  topRoom?: string;
  signatureEra?: string;
  streak?: number;
}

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

/**
 * Lazy-loaded 1080×1080 Vinyl Passport collector card exporter.
 * Zero initial bundle impact — imported only when the user taps Share Passport.
 * Supports LTR & RTL (Persian/Arabic) names and room titles.
 */
export async function sharePassportCard(
  input: PassportShareInput,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => undefined),
      new Promise<void>((res) => setTimeout(res, 500)),
    ]);
  }

  const W = 1080;
  const H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  // Warm Obsidian base
  ctx.fillStyle = '#07080c';
  ctx.fillRect(0, 0, W, H);

  // Amber Gold radial glow (top-right)
  const glow = ctx.createRadialGradient(W * 0.85, H * 0.14, 20, W * 0.85, H * 0.14, 620);
  glow.addColorStop(0, 'rgba(246, 184, 86, 0.24)');
  glow.addColorStop(0.55, 'rgba(228, 192, 138, 0.08)');
  glow.addColorStop(1, 'rgba(7, 8, 12, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Subtle card frame
  ctx.strokeStyle = 'rgba(246, 184, 86, 0.30)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(48, 48, W - 96, H - 96, 44);
  ctx.stroke();

  // Concentric Matte Ivory vinyl groove arcs (bottom-right)
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(48, 48, W - 96, H - 96, 44);
  ctx.clip();
  ctx.strokeStyle = 'rgba(239, 236, 225, 0.09)';
  ctx.lineWidth = 2;
  for (const r of [180, 260, 340, 420]) {
    ctx.beginPath();
    ctx.arc(W - 140, H - 140, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Editorial header
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f6b856';
  ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`THE SONG DROP  ·  VINYL PASSPORT  ·  ${input.serialNum}`, 104, 136);
  ctx.restore();

  // Collector Name (RTL-safe with Vazirmatn) & Handle
  const nameIsRtl = isRtlText(input.displayName);
  ctx.save();
  ctx.fillStyle = '#f8f4ec';
  ctx.font = '800 62px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
  ctx.direction = nameIsRtl ? 'rtl' : 'ltr';
  ctx.textAlign = nameIsRtl ? 'right' : 'left';
  const cleanName = truncateToWidth(ctx, input.displayName.trim(), W - 208);
  ctx.fillText(cleanName, nameIsRtl ? W - 104 : 104, 248);
  ctx.restore();

  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e4c08a';
  ctx.font = '600 26px ui-monospace, SFMono-Regular, Menlo, monospace';
  const sub = input.username ? `${input.tierName}  ·  @${input.username}` : input.tierName;
  ctx.fillText(truncateToWidth(ctx, sub, W - 208), 104, 304);

  // Tier Progress Section
  ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
  ctx.font = '600 23px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`COLLECTOR SCORE: ${input.score}`, 104, 410);
  const nextLabel = input.nextTierName
    ? `NEXT TIER: ${input.nextTierName.toUpperCase()}`
    : 'MAX TIER REACHED';
  const nextW = ctx.measureText(nextLabel).width;
  ctx.fillText(nextLabel, W - 104 - nextW, 410);
  ctx.restore();

  // Progress bar track + fill
  const barX = 104;
  const barY = 438;
  const barW = W - 208;
  const barH = 16;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.beginPath();
  ctx.roundRect(barX, barY, barW, barH, 8);
  ctx.fill();

  const fillW = Math.max(24, Math.round((barW * Math.min(100, Math.max(0, input.tierPct))) / 100));
  const barGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  barGrad.addColorStop(0, '#f6b856');
  barGrad.addColorStop(1, '#e4c08a');
  ctx.fillStyle = barGrad;
  ctx.beginPath();
  ctx.roundRect(barX, barY, fillW, barH, 8);
  ctx.fill();

  // 4-Column Stats Grid
  const stats = [
    { label: 'LIKED', value: String(input.likedCount), accent: false },
    { label: 'STAMPS', value: String(input.stampsCount), accent: true },
    { label: 'CRATES', value: String(input.cratesCount), accent: false },
    { label: 'BLINDS', value: String(input.blindReveals), accent: true },
  ];
  const colW = barW / 4;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(104, 520);
  ctx.lineTo(W - 104, 520);
  ctx.stroke();

  stats.forEach((st, idx) => {
    const cx = 104 + colW * idx + colW / 2;
    ctx.save();
    ctx.direction = 'ltr';
    ctx.textAlign = 'center';
    ctx.fillStyle = st.accent ? '#f6b856' : '#f8f4ec';
    ctx.font = '800 54px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(st.value, cx, 614);

    ctx.fillStyle = 'rgba(239, 236, 225, 0.55)';
    ctx.font = '700 19px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(st.label, cx, 654);
    ctx.restore();
  });

  // Collector Identity Bar (TOP ROOM / ERA / STREAK)
  const identityTop = 720;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.strokeStyle = 'rgba(246, 184, 86, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(104, identityTop, barW, 134, 24);
  ctx.fill();
  ctx.stroke();

  const identityCols = [
    { label: 'TOP ROOM', value: input.topRoom?.trim() || 'Master Vault', accent: true },
    { label: 'ERA', value: input.signatureEra?.trim() || 'Timeless', accent: false },
    {
      label: 'STREAK',
      value: input.streak && input.streak > 0 ? `${input.streak}d` : '—',
      accent: true,
    },
  ];
  const idWidths = [barW * 0.48, barW * 0.3, barW * 0.22];
  let idX = 104;
  identityCols.forEach((col, idx) => {
    const w = idWidths[idx] ?? barW / 3;
    if (idx > 0) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(idX, identityTop + 26);
      ctx.lineTo(idX, identityTop + 108);
      ctx.stroke();
    }
    const padX = 28;
    const maxW = w - padX * 2;
    ctx.save();
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(239, 236, 225, 0.52)';
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(col.label, idX + padX, identityTop + 52);

    const valRtl = isRtlText(col.value);
    ctx.fillStyle = col.accent ? '#f6b856' : '#f8f4ec';
    ctx.font = '800 30px "Plus Jakarta Sans", "Vazirmatn", system-ui, sans-serif';
    ctx.direction = valRtl ? 'rtl' : 'ltr';
    ctx.textAlign = valRtl ? 'right' : 'left';
    const fitted = truncateToWidth(ctx, col.value, maxW);
    ctx.fillText(fitted, valRtl ? idX + w - padX : idX + padX, identityTop + 98);
    ctx.restore();

    idX += w;
  });

  // Footer Imprint
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(239, 236, 225, 0.48)';
  ctx.font = '600 20px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('THE SONG DROP  ·  THE MASTER VAULT', 104, H - 104);
  ctx.restore();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png'),
  );
  if (!blob) throw new Error('PNG export failed');

  const file = new File([blob], 'the-song-drop-passport.png', { type: 'image/png' });
  if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: `${input.displayName} — Vinyl Passport`,
      });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return 'cancelled';
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'the-song-drop-passport.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}
