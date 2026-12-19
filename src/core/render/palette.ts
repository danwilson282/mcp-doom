// The two colour lumps every IWAD carries: PLAYPAL (what each palette index
// looks like) and COLORMAP (which index to use instead at each light level).
// Both are plain byte tables; loading them is just slicing the lump.

/** One palette: 256 colours × RGB. */
export const PALETTE_BYTES = 256 * 3;

/** PLAYPAL holds 14 palettes. */
export const NUMPALETTES = 14;

// Which palette the status bar picks for each screen effect (st_stuff.c).
/** Palettes 1–8: the red flash when hurt (and the berserk tint), brighter the worse it is. */
export const STARTREDPALS = 1;
export const NUMREDPALS = 8;
/** Palettes 9–12: the gold flash when picking something up. */
export const STARTBONUSPALS = 9;
export const NUMBONUSPALS = 4;
/** Palette 13: the green tint while wearing the radiation suit. */
export const RADIATIONPAL = 13;

/** The 14 palettes, each a 768-byte view (R, G, B per index) into the PLAYPAL lump. */
export type Playpal = readonly Uint8Array<ArrayBuffer>[];

/**
 * Splits the PLAYPAL lump into its 14 palettes. The original never parsed it at
 * all: `I_SetPalette` (i_video.c) was simply handed a pointer to
 * `PLAYPAL + n * 768`. Our palettes are the same thing, as subarray views.
 *
 * Extra bytes after the 14th palette are ignored, as vanilla does. A short lump
 * is an error: the effects index up to palette 13 and would read garbage.
 */
export function loadPlaypal(lump: Uint8Array<ArrayBuffer>): Playpal {
  const needed = NUMPALETTES * PALETTE_BYTES;
  if (lump.length < needed) {
    throw new Error(`PLAYPAL: need ${needed} bytes (14 palettes × 768), got ${lump.length}`);
  }
  return Array.from({ length: NUMPALETTES }, (_, n) => lump.subarray(n * PALETTE_BYTES, (n + 1) * PALETTE_BYTES));
}

/** One colormap: 256 palette indices. */
export const COLORMAP_BYTES = 256;

/** Light levels in COLORMAP: map 0 is full bright, map 31 the darkest (r_main.h). */
export const NUMCOLORMAPS = 32;

/** Map 32: the white-to-grey "inverse" look while invulnerable (r_main.h). Map 33 is all black. */
export const INVERSECOLORMAP = 32;

/** NUMCOLORMAPS light levels + the invulnerability map + the all-black map. */
export const COLORMAP_COUNT = 34;

/** The 34 colormaps, each a 256-byte view into the COLORMAP lump: `colormaps[light][index]` → index. */
export type Colormaps = readonly Uint8Array<ArrayBuffer>[];

/**
 * Splits the COLORMAP lump into its 34 index-to-index tables. Our
 * `R_InitColormaps` (r_data.c), which just loaded the lump and rounded its
 * address up to a 256-byte boundary, so that `colormaps + light * 256 + index`
 * could be computed by gluing bytes together instead of adding.
 *
 * Lighting a pixel is then one lookup: draw `colormaps[light][color]`, not `color`.
 */
export function loadColormap(lump: Uint8Array<ArrayBuffer>): Colormaps {
  const needed = COLORMAP_COUNT * COLORMAP_BYTES;
  if (lump.length < needed) {
    throw new Error(`COLORMAP: need ${needed} bytes (34 maps × 256), got ${lump.length}`);
  }
  return Array.from({ length: COLORMAP_COUNT }, (_, m) => lump.subarray(m * COLORMAP_BYTES, (m + 1) * COLORMAP_BYTES));
}
