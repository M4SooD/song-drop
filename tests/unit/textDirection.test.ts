import { describe, expect, it } from 'vitest';
import { isRtlText } from '@/utils/textDirection';

describe('isRtlText', () => {
  it('detects Persian, Arabic, and Hebrew scripts while returning false for Latin/digits', () => {
    expect(isRtlText('شب و سکوت')).toBe(true);
    expect(isRtlText('موسيقى')).toBe(true);
    expect(isRtlText('שלום')).toBe(true);
    expect(isRtlText('Radiohead - Weird Fishes (2007)')).toBe(false);
    expect(isRtlText('')).toBe(false);
  });
});
