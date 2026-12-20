const RTL_RE = /[\u0591-\u07FF\u08A0-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;

/**
 * Returns true if the text contains RTL script characters (Persian, Arabic, Hebrew).
 */
export function isRtlText(text: string): boolean {
  return RTL_RE.test(text);
}
