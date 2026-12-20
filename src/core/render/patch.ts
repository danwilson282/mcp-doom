// Pictures in the WAD's own format: wall patches, sprites, the status bar,
// menus and fonts are all stored this way. Column by column, because the
// renderer draws a column at a time, and as runs ("posts") with gaps, so the
// see-through parts cost nothing to skip.
import { BinaryReader } from '../wad/BinaryReader';
import type { Framebuffer } from './Framebuffer';

/**
 * One vertical run of pixels in a patch column (`post_t`, r_defs.h). Rows
 * `topdelta` to `topdelta + pixels.length - 1` are drawn; everything between
 * posts is a transparent gap.
 */
export interface Post {
  readonly topdelta: number;
  /** Palette indices, top to bottom: a view into the lump, not a copy. */
  readonly pixels: Uint8Array<ArrayBuffer>;
  /**
   * The pixels and the pad byte after them: what vanilla's masked drawer
   * really reads, straight out of the lump. Rounding can take a column one
   * row past a post's end, onto the pad. Absent for posts not from a lump.
   */
  readonly source?: Uint8Array<ArrayBuffer>;
}

/** A decoded picture (`patch_t`, r_defs.h). */
export interface Patch {
  readonly width: number;
  readonly height: number;
  /**
   * Where the picture's "hot spot" is, from its top-left corner. Drawing a
   * patch at (x, y) puts the hot spot there: a sprite's feet on the floor,
   * a weapon at the bottom of the screen. Wall textures ignore them.
   */
  readonly leftoffset: number;
  readonly topoffset: number;
  /** `columns[x]`: column x's posts, top to bottom (`column_t`). */
  readonly columns: readonly (readonly Post[])[];
}

/** The 0xFF `topdelta` that ends a column. */
const END_OF_COLUMN = 0xff;

/**
 * Decodes a picture lump. The original never decoded patches: it cast the
 * lump's bytes to `patch_t *` and walked the posts in place every time it
 * drew (`V_DrawPatch`, `R_DrawColumnInCache`). We walk them once, into
 * arrays of views over the same bytes, and check every offset on the way.
 *
 *   header: width, height, leftoffset, topoffset (shorts)
 *           columnofs[width] (ints, from the lump's start)
 *   column: { topdelta, length, pad, pixels[length], pad }* 0xFF
 */
export function decodePatch(lump: Uint8Array<ArrayBuffer>): Patch {
  const r = new BinaryReader(lump.buffer, lump.byteOffset, lump.byteLength);
  if (r.length < 8) throw new Error(`patch: ${r.length} bytes is too short for the 8-byte header`);
  const width = r.i16();
  const height = r.i16();
  const leftoffset = r.i16();
  const topoffset = r.i16();
  if (width < 0 || height < 0) throw new Error(`patch: negative size ${width}×${height}`);
  if (r.remaining < 4 * width) throw new Error(`patch: too short for ${width} column offsets`);

  const columnofs = Array.from({ length: width }, () => r.i32());
  const columns = columnofs.map((ofs, x) => {
    try {
      return readColumn(r, lump, ofs);
    } catch {
      throw new Error(`patch: column ${x} (at offset ${ofs}) runs past the end of the ${r.length}-byte lump`);
    }
  });
  return { width, height, leftoffset, topoffset, columns };
}

/** Reads posts from `ofs` until the 0xFF end marker. Throws (via the reader) if they run off the lump. */
function readColumn(r: BinaryReader, lump: Uint8Array<ArrayBuffer>, ofs: number): Post[] {
  r.seek(ofs);
  const posts: Post[] = [];
  for (let topdelta = r.u8(); topdelta !== END_OF_COLUMN; topdelta = r.u8()) {
    const length = r.u8();
    r.u8(); // pad: a spare byte the original's drawers never read
    const start = r.offset;
    r.seek(start + length); // throws if the pixels run past the end
    r.u8(); // pad after the pixels (WAD tools repeat the last pixel): see Post.source
    posts.push({ topdelta, pixels: lump.subarray(start, start + length), source: lump.subarray(start, start + length + 1) });
  }
  return posts;
}

/**
 * Draws a patch with its hot spot at (x, y): post by post, so the gaps
 * between posts leave whatever was on screen showing through. This is our
 * `V_DrawPatch` (v_video.c), which the menus, the status bar and the
 * intermission use. (Walls and sprites go through the renderer's column
 * drawers instead, Lessons 24 and 30.)
 *
 * Vanilla only range-checked the whole patch and quit with an I_Error if it
 * stuck out; we clip each pixel to the screen instead.
 */
export function drawPatch(fb: Framebuffer, x: number, y: number, patch: Patch): void {
  const left = x - patch.leftoffset;
  const top = y - patch.topoffset;
  for (let col = 0; col < patch.width; col++) {
    const sx = left + col;
    if (sx < 0 || sx >= fb.width) continue;
    for (const { topdelta, pixels } of patch.columns[col]!) {
      // Only the rows of this post that are on screen.
      const first = Math.max(0, -(top + topdelta));
      const last = Math.min(pixels.length, fb.height - (top + topdelta));
      for (let i = first; i < last; i++) fb.setPixel(sx, top + topdelta + i, pixels[i]!);
    }
  }
}
