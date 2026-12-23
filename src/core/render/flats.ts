// Floor and ceiling textures: flats. Our R_InitFlats and R_FlatNumForName
// (r_data.c).
//
// A flat is the simplest picture in a WAD: 64 × 64 palette indices, row by
// row, 4096 bytes and no header. Patches need a header and posts because
// walls have holes and odd sizes; a floor tile never does.
import { lumpsBetween } from '../wad/namespaces';
import type { Wad } from '../wad/Wad';
import type { Framebuffer } from './Framebuffer';

/** A flat's width and height in pixels. */
export const FLATWIDTH = 64;
/** A flat's size in bytes. */
export const FLATSIZE = FLATWIDTH * FLATWIDTH;

/**
 * The flats of a WAD, numbered from 0 in directory order. A flat's lump is
 * `firstflat + number`, as in vanilla, so the numbers are what animated
 * flats (Lesson 39a, `flattranslation`) cycle through.
 */
export class Flats {
  /** Each flat's name, by number. */
  readonly names: readonly string[];
  private readonly numbers = new Map<string, number>();
  private readonly cache = new Map<number, Uint8Array>();

  constructor(
    private readonly wad: Wad,
    /** The lump just after F_START. */
    readonly firstflat: number,
    readonly numflats: number,
  ) {
    this.names = Array.from({ length: numflats }, (_, i) => wad.lumps[firstflat + i]!.name.toUpperCase());
    // Later names overwrite earlier ones: the last match wins, as with
    // W_CheckNumForName.
    this.names.forEach((name, i) => this.numbers.set(name, i));
  }

  /** The flat called `name` (any case), or -1. */
  checkNumForName(name: string): number {
    return this.numbers.get(name.toUpperCase()) ?? -1;
  }

  /** The flat called `name`. Our `R_FlatNumForName` (r_data.c), which quits if it's missing. */
  numForName(name: string): number {
    const num = this.checkNumForName(name);
    if (num < 0) throw new Error(`R_FlatNumForName: ${name} not found`);
    return num;
  }

  /**
   * Flat `num`'s 4096 pixels, row-major: pixel (x, y) is `y * 64 + x`.
   * Vanilla's `W_CacheLumpNum(firstflat + num)`. A lump shorter than a flat
   * (the sub-markers in the range) is padded with 0.
   */
  flat(num: number): Uint8Array {
    let pixels = this.cache.get(num);
    if (!pixels) {
      const lump = this.wad.lumpData(this.firstflat + num);
      if (lump.length >= FLATSIZE) pixels = lump.subarray(0, FLATSIZE);
      else {
        pixels = new Uint8Array(FLATSIZE);
        pixels.set(lump);
      }
      this.cache.set(num, pixels);
    }
    return pixels;
  }
}

/** Every lump between F_START and F_END. Our `R_InitFlats` (r_data.c). */
export function loadFlats(wad: Wad): Flats {
  const lumps = lumpsBetween(wad, 'F_START', 'F_END');
  // lumpsBetween is a plain index range, so its first entry is F_START + 1.
  const firstflat = wad.findLumpIndex('F_START') + 1;
  return new Flats(wad, firstflat, lumps.length);
}

/**
 * Covers the top `rows` rows of the screen with a flat, repeated: a cheap
 * background. Vanilla has this loop in both `R_FillBackScreen` (r_draw.c)
 * and `F_TextWrite` (f_finale.c).
 */
export function tileFlat(fb: Framebuffer, flat: Uint8Array, rows: number): void {
  for (let y = 0; y < rows; y++) {
    const start = (y % FLATWIDTH) * FLATWIDTH;
    for (let x = 0; x < fb.width; x++) fb.setPixel(x, y, flat[start + (x % FLATWIDTH)]!);
  }
}
