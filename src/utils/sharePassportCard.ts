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
}

/**
 * Lazy-loaded 1080×1080 Vinyl Passport collector card exporter.
 * Zero initial bundle impact — imported only when the user taps Share Passport.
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
  ctx.strokeStyle = 'rgba(246, 184, 86, 0.28)';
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
  ctx.fillStyle = '#f6b856';
  ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`THE SONG DROP  ·  VINYL PASSPORT  ·  ${input.serialNum}`, 104, 138);

  // Collector Name & Handle
  ctx.fillStyle = '#f8f4ec';
  ctx.font = '800 64px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(input.displayName.slice(0, 24), 104, 260);

  ctx.fillStyle = '#e4c08a';
  ctx.font = '600 28px ui-monospace, SFMono-Regular, Menlo, monospace';
  const sub = input.username ? `${input.tierName}  ·  @${input.username}` : input.tierName;
  ctx.fillText(sub, 104, 314);

  // Tier Progress Section
  ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
  ctx.font = '600 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`COLLECTOR SCORE: ${input.score}`, 104, 440);
  const nextLabel = input.nextTierName
    ? `NEXT TIER: ${input.nextTierName.toUpperCase()}`
    : 'MAX TIER REACHED';
  const nextW = ctx.measureText(nextLabel).width;
  ctx.fillText(nextLabel, W - 104 - nextW, 440);

  // Progress bar track + fill
  const barX = 104;
  const barY = 470;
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
  ctx.moveTo(104, 575);
  ctx.lineTo(W - 104, 575);
  ctx.stroke();

  stats.forEach((st, idx) => {
    const cx = 104 + colW * idx + colW / 2;
    ctx.textAlign = 'center';
    ctx.fillStyle = st.accent ? '#f6b856' : '#f8f4ec';
    ctx.font = '800 58px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(st.value, cx, 675);

    ctx.fillStyle = 'rgba(239, 236, 225, 0.55)';
    ctx.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(st.label, cx, 718);
  });

  // Footer Imprint
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(239, 236, 225, 0.45)';
  ctx.font = '600 20px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('THE MASTER VAULT  ·  the-song-drop.masdood123.workers.dev', 104, H - 108);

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
