import { describe, expect, it } from '@jest/globals';
import { drawDebugText, GLYPH_HEIGHT, GLYPH_WIDTH, GLYPHS, textWidth } from './debugText';
import { Framebuffer } from './Framebuffer';

/** The pixels of a w×h block of fb as '#' (colour c) and '.' (anything else), one string per row. */
function pixels(fb: Framebuffer, x: number, y: number, w: number, h: number, c: number): string[] {
  return Array.from({ length: h }, (_, row) =>
    Array.from({ length: w }, (_, col) => (fb.getPixel(x + col, y + row) === c ? '#' : '.')).join(''),
  );
}

describe('drawDebugText: a 3×5 pixel font for debug overlays', () => {
  it('has every digit and letter (and the punctuation texture names use), each 15 bits', () => {
    for (const ch of '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ/:.-_') {
      expect([ch, GLYPHS[ch]?.length]).toEqual([ch, GLYPH_WIDTH * GLYPH_HEIGHT]);
    }
  });

  it('draws a glyph\'s on bits in the colour, and leaves the off bits alone', () => {
    const fb = new Framebuffer();
    fb.clear(9);
    drawDebugText(fb, 10, 20, '4', 4);
    expect(pixels(fb, 10, 20, 3, 5, 4)).toEqual(['#.#', '#.#', '###', '..#', '..#']);
    expect(fb.getPixel(11, 20)).toBe(9);
  });

  it('advances 4 pixels per character (3 wide + 1 gap); lower case is drawn as upper; unknown characters are blanks', () => {
    const fb = new Framebuffer();
    drawDebugText(fb, 0, 0, 'l1?7', 4);
    expect(pixels(fb, 0, 0, 16, 5, 4)).toEqual([
      '#....#......###.',
      '#...##........#.',
      '#....#........#.',
      '#....#.......#..',
      '###.###......#..',
    ]);
    expect(textWidth('l1?7')).toBe(15);
  });

  it('clips at the edges of the framebuffer instead of throwing', () => {
    const fb = new Framebuffer();
    expect(() => drawDebugText(fb, 318, 197, 'WW', 4)).not.toThrow();
    expect(fb.getPixel(318, 197)).toBe(4);
  });
});
