// A tiny 3×5 pixel font for debug overlays, so counters can be drawn into
// the framebuffer (and so show up in hashes and screenshots). Not the
// game's font: that's the STCFN patches in the WAD (ui/font.ts).
import type { Framebuffer } from './Framebuffer';

export const GLYPH_WIDTH = 3;
export const GLYPH_HEIGHT = 5;
/** Pixels from one character's left edge to the next's: 3 wide, 1 gap. */
const ADVANCE = GLYPH_WIDTH + 1;

/** Each glyph, row by row from the top, 3 pixels per row: 1 is drawn, 0 is left alone. */
export const GLYPHS: Readonly<Record<string, string>> = {
  '0': '111101101101111',
  '1': '010110010010111',
  '2': '111001111100111',
  '3': '111001011001111',
  '4': '101101111001001',
  '5': '111100111001111',
  '6': '111100111101111',
  '7': '111001001010010',
  '8': '111101111101111',
  '9': '111101111001111',
  A: '010101111101101',
  B: '110101110101110',
  C: '011100100100011',
  D: '110101101101110',
  E: '111100110100111',
  F: '111100110100100',
  G: '011100101101011',
  H: '101101111101101',
  I: '111010010010111',
  J: '001001001101010',
  K: '101101110101101',
  L: '100100100100111',
  M: '101111111101101',
  N: '110101101101101',
  O: '010101101101010',
  P: '110101110100100',
  Q: '010101101110011',
  R: '110101110101101',
  S: '011100010001110',
  T: '111010010010010',
  U: '101101101101111',
  V: '101101101101010',
  W: '101101111111101',
  X: '101101010101101',
  Y: '101101010010010',
  Z: '111001010100111',
  '/': '001001010100100',
  ':': '000010000010000',
  '.': '000000000000010',
  '-': '000000111000000',
  _: '000000000000111',
};

/** How many pixels wide `text` is when drawn (no trailing gap). */
export function textWidth(text: string): number {
  return text.length === 0 ? 0 : text.length * ADVANCE - 1;
}

/**
 * Draws `text` with its top-left corner at (x, y) in `color`, upper case,
 * clipped to the screen. Characters without a glyph (space included) are
 * blanks.
 */
export function drawDebugText(fb: Framebuffer, x: number, y: number, text: string, color: number): void {
  for (let i = 0; i < text.length; i++) {
    const glyph = GLYPHS[text[i]!.toUpperCase()];
    if (!glyph) continue;
    for (let bit = 0; bit < glyph.length; bit++) {
      if (glyph[bit] !== '1') continue;
      const px = x + i * ADVANCE + (bit % GLYPH_WIDTH);
      const py = y + Math.floor(bit / GLYPH_WIDTH);
      fb.fillRect(px, py, 1, 1, color); // fillRect clips; setPixel doesn't
    }
  }
}
