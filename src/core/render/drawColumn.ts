// The innermost loop of the renderer: one texture column onto one screen
// column. Our R_DrawColumn (r_draw.c). Every wall pixel on screen (and,
// later, every sprite pixel) goes through a loop like this one, so it does
// almost nothing per pixel: a shift, a mask, two lookups, a store and an add.
import { FRACBITS } from '../math/fixed';
import type { Framebuffer } from './Framebuffer';

/**
 * Everything one column draw needs. Vanilla passes these in globals
 * (`dc_x`, `dc_yl`, `dc_yh`, `dc_iscale`, `dc_texturemid`, `dc_source`,
 * `dc_colormap`); one object, reused column after column, plays that part.
 */
export interface ColumnDraw {
  /** The screen column. */
  x: number;
  /** First and last screen row to draw, both included. Nothing is drawn if yh < yl. */
  yl: number;
  yh: number;
  /** The screen row at eye level (`centery`). */
  centery: number;
  /** Texture rows per screen row, fixed: 1 / the wall's scale in this column. */
  iscale: number;
  /** The texture row (fixed) at eye level, row `centery`. */
  texturemid: number;
  /** The texture column: palette indices, top to bottom. */
  source: Uint8Array;
  /** 256 entries: palette index → palette index to draw. Lighting, from Lesson 25. */
  colormap: Uint8Array;
}

/** A colormap that changes nothing: what every wall uses until lighting (Lesson 25). */
export const IDENTITY_COLORMAP: Uint8Array = Uint8Array.from({ length: 256 }, (_, i) => i);

/**
 * Draws rows `yl..yh` of screen column `x` from a texture column, stretched
 * so each screen row moves `iscale` down the texture. Our `R_DrawColumn`
 * (r_draw.c). Unchecked, like vanilla: the caller keeps x and the rows on
 * screen.
 */
export function drawColumn(fb: Framebuffer, dc: ColumnDraw): void {
  let count = dc.yh - dc.yl;
  if (count < 0) return;
  const { pixels, width } = fb;
  const { source, colormap, iscale } = dc;
  let dest = dc.yl * width + dc.x;
  // The texture row at yl: start from eye level and walk back (or on) to
  // it. C's int multiply wraps on overflow; Math.imul does the same.
  let frac = (dc.texturemid + Math.imul(dc.yl - dc.centery, iscale)) | 0;
  do {
    // VANILLA QUIRK: & 127, whatever the texture's height. A texture 128
    // tall repeats cleanly; a shorter one stretched past its bottom reads
    // past its column (vanilla shows garbage there, the "tutti-frutti"
    // effect; we read undefined, which stores as 0). A taller one repeats
    // its top 128 rows.
    pixels[dest] = colormap[source[(frac >> FRACBITS) & 127]!]!;
    dest += width;
    frac = (frac + iscale) | 0;
  } while (count--);
}
