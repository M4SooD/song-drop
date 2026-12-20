import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyCoverAccentToRoot,
  type CoverAccent,
  DEFAULT_AMBER_ACCENT,
  getCachedCoverAccent,
  resetCoverAccentToDefault,
} from '@/utils/coverColor';

describe('coverColor utility', () => {
  beforeEach(() => {
    resetCoverAccentToDefault();
  });

  it('applies CoverAccent CSS variables to document root and resets cleanly to Amber Gold', () => {
    const custom: CoverAccent = {
      h: 210,
      s: 72,
      l: 60,
      r: 80,
      g: 150,
      b: 220,
      accentCss: 'hsl(210, 72%, 60%)',
      bufferedCss: 'hsla(210, 72%, 60%, 0.34)',
      glowCss: 'hsla(210, 72%, 44%, 0.42)',
      glowSecondaryCss: 'hsla(246, 67%, 38%, 0.24)',
      rgbTriplet: '80, 150, 220',
    };

    applyCoverAccentToRoot(custom);
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--accent-r')).toBe('80');
    expect(style.getPropertyValue('--accent-g')).toBe('150');
    expect(style.getPropertyValue('--accent-b')).toBe('220');
    expect(style.getPropertyValue('--player-accent')).toBe('hsl(210, 72%, 60%)');
    expect(style.getPropertyValue('--player-accent-glow-2')).toBe('hsla(246, 67%, 38%, 0.24)');

    resetCoverAccentToDefault();
    expect(style.getPropertyValue('--accent-r')).toBe(String(DEFAULT_AMBER_ACCENT.r));
    expect(style.getPropertyValue('--accent-g')).toBe(String(DEFAULT_AMBER_ACCENT.g));
    expect(style.getPropertyValue('--accent-b')).toBe(String(DEFAULT_AMBER_ACCENT.b));
  });

  it('returns null for uncached track IDs', () => {
    expect(getCachedCoverAccent('non_existent_track_xyz')).toBeNull();
  });
});
