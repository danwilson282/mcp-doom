// The floors' innermost loop: one row of a flat onto one screen row. Our
// R_DrawSpan (r_draw.c), the twin of R_DrawColumn (drawColumn.ts). Every
// floor and ceiling pixel on screen goes through it.
//
// Along a screen row a floor is the same distance away, so the step across
// the flat per pixel is constant: the loop is two adds, a little bit
// twiddling, two lookups and a store. All the perspective maths was done
// once for the whole row, in mapPlane (planes.ts).
import type { Framebuffer } from './Framebuffer';

/**
 * Everything one span draw needs. Vanilla passes these in globals (`ds_y`,
 * `ds_x1`, `ds_x2`, `ds_xfrac`, `ds_yfrac`, `ds_xstep`, `ds_ystep`,
 * `ds_source`, `ds_colormap`); one object, reused span after span, plays
 * that part.
 */
export interface SpanDraw {
  /** The screen row. */
  y: number;
  /** First and last screen column to draw, both included. */
  x1: number;
  x2: number;
  /** The flat position (fixed, in texels) under column x1: x across, y down the flat. */
  xfrac: number;
  yfrac: number;
  /** How far across and down the flat each pixel to the right moves (fixed). */
  xstep: number;
  ystep: number;
  /** The flat: 64 × 64 palette indices, row-major. */
  source: Uint8Array;
  /** 256 entries: palette index → palette index to draw (the row's light). */
  colormap: Uint8Array;
}

/**
 * Draws columns `x1..x2` of row `y`. Our `R_DrawSpan` (r_draw.c).
 * Unchecked, like vanilla: the caller keeps the span on screen.
 */
export function drawSpan(fb: Framebuffer, ds: SpanDraw): void {
  const { pixels, width } = fb;
  const { source, colormap, xstep, ystep } = ds;
  let { xfrac, yfrac } = ds;
  let dest = ds.y * width + ds.x1;
  let count = ds.x2 - ds.x1;
  do {
    // The texel: row (yfrac >> 16) & 63, times 64, is (yfrac >> 10) & 0xfc0
    // in one shift; plus column (xfrac >> 16) & 63. The & 63s tile the flat
    // every 64 units, which is why flats line up with the 64-unit grid.
    const spot = ((yfrac >> (16 - 6)) & (63 * 64)) + ((xfrac >> 16) & 63);
    pixels[dest++] = colormap[source[spot]!]!;
    // C's int adds wrap on overflow; | 0 does the same.
    xfrac = (xfrac + xstep) | 0;
    yfrac = (yfrac + ystep) | 0;
  } while (count--);
}
