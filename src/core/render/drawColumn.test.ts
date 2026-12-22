import { describe, expect, it } from '@jest/globals';
import { FRACUNIT } from '../math/fixed';
import { type ColumnDraw, drawColumn, drawFuzzColumn, FUZZTABLE, fuzzoffset, IDENTITY_COLORMAP } from './drawColumn';
import { Framebuffer } from './Framebuffer';

/** A 128-row column whose pixel at row r is r (so the screen shows which row landed where). */
const ROWS = Uint8Array.from({ length: 128 }, (_, r) => r);

/** Rows yl..yh of column x, top to bottom. */
const read = (fb: Framebuffer, x: number, yl: number, yh: number): number[] =>
  Array.from({ length: yh - yl + 1 }, (_, i) => fb.getPixel(x, yl + i));

/** A draw of column 5, rows 10..14, at one texture pixel per screen pixel, row 0 at eye level (row 84). */
const base = (): ColumnDraw => ({
  x: 5,
  yl: 10,
  yh: 14,
  centery: 84,
  iscale: FRACUNIT,
  texturemid: 0,
  source: ROWS,
  colormap: IDENTITY_COLORMAP,
});

describe('drawColumn: R_DrawColumn, one texture column onto rows yl..yh of one screen column', () => {
  it('at scale 1 with texture row 84 at eye level, screen row y shows texture row y', () => {
    const fb = new Framebuffer();
    fb.clear(255);
    drawColumn(fb, { ...base(), texturemid: 84 * FRACUNIT });
    expect(read(fb, 5, 9, 15)).toEqual([255, 10, 11, 12, 13, 14, 255]); // only yl..yh, only column 5
    expect(fb.getPixel(4, 12)).toBe(255);
    expect(fb.getPixel(6, 12)).toBe(255);
  });

  it('texturemid picks the texture row at eye level; rows above it count back from there', () => {
    const fb = new Framebuffer();
    // Row 84 shows texture row 100, so row 80 shows 96.
    drawColumn(fb, { ...base(), yl: 80, yh: 86, texturemid: 100 * FRACUNIT });
    expect(read(fb, 5, 80, 86)).toEqual([96, 97, 98, 99, 100, 101, 102]);
  });

  it('iscale is texture rows per screen row: 2 squeezes the texture (far wall), 1/2 stretches it (near wall)', () => {
    const far = new Framebuffer();
    drawColumn(far, { ...base(), yl: 84, yh: 88, iscale: 2 * FRACUNIT });
    expect(read(far, 5, 84, 88)).toEqual([0, 2, 4, 6, 8]);
    const near = new Framebuffer();
    drawColumn(near, { ...base(), yl: 84, yh: 89, iscale: FRACUNIT / 2 });
    expect(read(near, 5, 84, 89)).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('every pixel goes through the colormap', () => {
    const fb = new Framebuffer();
    const colormap = Uint8Array.from({ length: 256 }, (_, i) => 255 - i);
    drawColumn(fb, { ...base(), texturemid: 84 * FRACUNIT, colormap });
    expect(read(fb, 5, 10, 14)).toEqual([245, 244, 243, 242, 241]);
  });

  it('VANILLA QUIRK: the texture row wraps at 128 (& 127), above and below', () => {
    const fb = new Framebuffer();
    // Eye level at texture row 126: rows run 124, 125, 126, 127, then 0, 1, 2.
    drawColumn(fb, { ...base(), yl: 82, yh: 88, texturemid: 126 * FRACUNIT });
    expect(read(fb, 5, 82, 88)).toEqual([124, 125, 126, 127, 0, 1, 2]);
    // Above the texture's top (negative rows) wraps to its bottom.
    drawColumn(fb, { ...base(), yl: 82, yh: 85, texturemid: FRACUNIT });
    expect(read(fb, 5, 82, 85)).toEqual([127, 0, 1, 2]);
  });

  it('draws nothing when yh < yl', () => {
    const fb = new Framebuffer();
    fb.clear(255);
    drawColumn(fb, { ...base(), yl: 20, yh: 19 });
    expect(fb.pixels.every((p) => p === 255)).toBe(true);
  });

  it('a huge iscale times the distance from eye level wraps like C int arithmetic instead of losing bits', () => {
    // iscale up to 0xffffffff / 256 (the smallest scale) times 84 rows is
    // past 2^31: C's int multiply wraps, and so must ours.
    const fb = new Framebuffer();
    const iscale = Math.floor(0xffffffff / 256);
    drawColumn(fb, { ...base(), yl: 0, yh: 0, iscale });
    const frac = Math.imul(0 - 84, iscale);
    expect(fb.getPixel(5, 0)).toBe((frac >> 16) & 127);
  });
});

describe('drawFuzzColumn: R_DrawFuzzColumn, the shimmer of an MF_SHADOW thing', () => {
  /** A frame whose pixel at (x, y) is y, so a fuzzed pixel says which row it was copied from. */
  const rowsFrame = (): Framebuffer => {
    const fb = new Framebuffer();
    for (let y = 0; y < 200; y++) fb.fillRect(0, y, 320, 1, y);
    return fb;
  };
  const VIEWHEIGHT = 168;

  it('fuzzoffset: 50 entries, each one screen row down (+320) or up (−320), in vanilla’s order', () => {
    expect(FUZZTABLE).toBe(50);
    expect(fuzzoffset).toHaveLength(50);
    const signs = fuzzoffset.map((o) => (o === 320 ? '+' : o === -320 ? '-' : '?')).join('');
    expect(signs).toBe('+-+-++-' + '++-+++-' + '+++----' + '+--++++-' + '+-++--+' + '+----++' + '++-++-+');
  });

  it('paints no picture: each pixel is the one above or below it (by fuzzoffset), through the colormap', () => {
    const fb = rowsFrame();
    const fuzz = { pos: 0 };
    const plus100 = Uint8Array.from({ length: 256 }, (_, i) => (i + 100) & 255);
    drawFuzzColumn(fb, { ...base(), yl: 20, yh: 26, colormap: plus100 }, VIEWHEIGHT, fuzz);
    // Rows top to bottom: + reads the row below (still untouched), − the row
    // above, which this column has just written (so the darkening piles up).
    const expected: number[] = [];
    for (let y = 20; y <= 26; y++) {
      const from = y + fuzzoffset[y - 20]! / 320;
      expected.push(((from < y ? expected[from - 20]! : from) + 100) & 255);
    }
    expect(read(fb, 5, 20, 26)).toEqual(expected);
    expect(fuzz.pos).toBe(7);
  });

  it('the pattern position carries on from column to column (and frame to frame), wrapping at 50', () => {
    const fb = rowsFrame();
    const fuzz = { pos: 48 };
    drawFuzzColumn(fb, { ...base(), yl: 20, yh: 22 }, VIEWHEIGHT, fuzz);
    // Entries 48 (−), 49 (+), then 0 (+).
    expect(read(fb, 5, 20, 22)).toEqual([19, 22, 23]);
    expect(fuzz.pos).toBe(1);
  });

  it('never reads outside the view: row 0 and the bottom row aren’t drawn', () => {
    const fb = rowsFrame();
    const fuzz = { pos: 0 };
    drawFuzzColumn(fb, { ...base(), yl: 0, yh: VIEWHEIGHT - 1 }, VIEWHEIGHT, fuzz);
    expect([fb.getPixel(5, 0), fb.getPixel(5, VIEWHEIGHT - 1)]).toEqual([0, VIEWHEIGHT - 1]);
    expect(fuzz.pos).toBe((VIEWHEIGHT - 2) % 50); // rows 1 .. viewheight − 2
  });
});
