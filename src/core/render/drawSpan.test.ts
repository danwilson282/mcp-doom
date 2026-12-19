import { describe, expect, it } from '@jest/globals';
import { FRACUNIT } from '../math/fixed';
import { IDENTITY_COLORMAP } from './drawColumn';
import { drawSpan, type SpanDraw } from './drawSpan';
import { FLATSIZE } from './flats';
import { Framebuffer } from './Framebuffer';

/** A test flat: pixel (x, y) is x + 64 · (y mod 4), so the colour tells you the column and (roughly) the row. */
const flat = Uint8Array.from({ length: FLATSIZE }, (_, i) => (i & 63) + 64 * ((i >> 6) & 3));

/** Row y, columns x1..x2 of the framebuffer. */
const row = (fb: Framebuffer, y: number, x1: number, x2: number) =>
  Array.from({ length: x2 - x1 + 1 }, (_, i) => fb.getPixel(x1 + i, y));

function span(overrides: Partial<SpanDraw>): SpanDraw {
  return { y: 10, x1: 0, x2: 7, xfrac: 0, yfrac: 0, xstep: FRACUNIT, ystep: 0, source: flat, colormap: IDENTITY_COLORMAP, ...overrides };
}

describe('drawSpan: one screen row from a 64×64 flat', () => {
  it('steps one texel per pixel along x with a step of 1.0', () => {
    const fb = new Framebuffer();
    drawSpan(fb, span({ xfrac: 5 * FRACUNIT }));
    expect(row(fb, 10, 0, 7)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('wraps at 64 in x: every flat tiles the whole map', () => {
    const fb = new Framebuffer();
    drawSpan(fb, span({ xfrac: 62 * FRACUNIT, x2: 3 }));
    expect(row(fb, 10, 0, 3)).toEqual([62, 63, 0, 1]);
    const neg = new Framebuffer();
    drawSpan(neg, span({ xfrac: -2 * FRACUNIT, x2: 3 })); // two's complement: -2 & 63 = 62
    expect(row(neg, 10, 0, 3)).toEqual([62, 63, 0, 1]);
  });

  it('reads the flat row from yfrac, wrapping at 64 too', () => {
    const fb = new Framebuffer();
    drawSpan(fb, span({ yfrac: (64 + 2) * FRACUNIT, x2: 1 }));
    expect(row(fb, 10, 0, 1)).toEqual([128, 129]); // flat row 2
  });

  it('follows fractional steps in both directions at once', () => {
    const fb = new Framebuffer();
    // Half a texel right and a quarter down per pixel.
    drawSpan(fb, span({ xstep: FRACUNIT / 2, ystep: FRACUNIT / 4, x2: 7 }));
    // x: 0 0 1 1 2 2 3 3; y: 0 0 0 0 1 1 1 1
    expect(row(fb, 10, 0, 7)).toEqual([0, 0, 1, 1, 66, 66, 67, 67]);
  });

  it('draws x1..x2 inclusive on row y through the colormap, and nothing else', () => {
    const fb = new Framebuffer();
    const colormap = IDENTITY_COLORMAP.map((c) => (c + 100) & 0xff);
    drawSpan(fb, span({ y: 20, x1: 100, x2: 102, colormap }));
    expect(row(fb, 20, 99, 103)).toEqual([0, 100, 101, 102, 0]);
    expect(row(fb, 19, 100, 102)).toEqual([0, 0, 0]);
  });
});
