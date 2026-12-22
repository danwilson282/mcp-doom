// Wall textures: recipes (TEXTURE1/TEXTURE2) that place patches (by their
// number in PNAMES) on a blank canvas. Our r_data.c's texture half.
import { FRACBITS, FRACUNIT } from '../math/fixed';
import { BinaryReader } from '../wad/BinaryReader';
import type { Wad } from '../wad/Wad';
import { decodePatch, type Patch, type Post } from './patch';

/** One patch placed in a texture (`mappatch_t`, r_data.c): its top-left corner, and its number in PNAMES. */
export interface MapPatch {
  readonly originx: number;
  readonly originy: number;
  readonly patch: number;
}

/** One texture recipe (`maptexture_t`, r_data.c), as stored. */
export interface MapTexture {
  readonly name: string;
  /** Set on see-through textures (grates); the engine never reads it. */
  readonly masked: boolean;
  readonly width: number;
  readonly height: number;
  readonly patches: readonly MapPatch[];
}

/**
 * The PNAMES lump: a count, then the 8-byte name of every patch textures can
 * use. A texture refers to its patches by their position in this list.
 * Names are upper-cased, as `W_CheckNumForName` does when R_InitTextures
 * looks them up.
 */
export function loadPnames(lump: Uint8Array<ArrayBuffer>): string[] {
  const r = readerOf(lump);
  const count = r.length >= 4 ? r.i32() : -1;
  if (count < 0 || r.remaining < count * 8) {
    throw new Error(`PNAMES: ${r.length} bytes is too short for ${count} names`);
  }
  return Array.from({ length: count }, () => r.name8().toUpperCase());
}

/** `maptexture_t`'s fixed part: name, masked, width, height, columndirectory, patchcount. */
const MAPTEXTURE_SIZE = 22;
/** `mappatch_t`: originx, originy, patch, stepdir, colormap. */
const MAPPATCH_SIZE = 10;

/**
 * A TEXTURE1 or TEXTURE2 lump: a count, an offset per texture (from the
 * lump's start), then the recipes. `lumpName` is for error messages.
 */
export function parseTextureLump(lump: Uint8Array<ArrayBuffer>, lumpName: string): MapTexture[] {
  const r = readerOf(lump);
  const count = r.length >= 4 ? r.i32() : -1;
  if (count < 0 || r.remaining < count * 4) {
    throw new Error(`${lumpName}: ${r.length} bytes is too short for ${count} texture offsets`);
  }
  const offsets = Array.from({ length: count }, () => r.i32());
  return offsets.map((offset, i) => {
    if (offset < 0 || offset + MAPTEXTURE_SIZE > r.length) {
      // R_InitTextures's I_Error: "R_InitTextures: bad texture directory"
      throw new Error(`${lumpName}: texture ${i} at offset ${offset} lies outside the ${r.length}-byte lump`);
    }
    r.seek(offset);
    const name = r.name8();
    const masked = r.i32() !== 0;
    const width = r.i16();
    const height = r.i16();
    r.i32(); // columndirectory: left over from an earlier format, always 0
    const patchcount = r.i16();
    if (patchcount < 0 || r.remaining < patchcount * MAPPATCH_SIZE) {
      throw new Error(`${lumpName}: texture ${name} has ${patchcount} patches but the lump ends first`);
    }
    const patches = Array.from({ length: patchcount }, (): MapPatch => {
      const originx = r.i16();
      const originy = r.i16();
      const patch = r.i16();
      r.i16(); // stepdir: unused
      r.i16(); // colormap: unused
      return { originx, originy, patch };
    });
    return { name, masked, width, height, patches };
  });
}

/**
 * The mask that wraps a texture column number: the largest power of 2 that
 * fits in `width`, minus 1. Walls wrap with `col & widthmask` (R_GetColumn),
 * one AND instead of a division.
 */
export function widthMaskOf(width: number): number {
  let j = 1;
  while (j * 2 <= width) j <<= 1;
  return j - 1;
}

/** A texture ready to composite: its recipe, its wrap mask, and the lump of each patch it places. */
export interface Texture extends MapTexture {
  /** `col & widthmask` wraps a column number into the texture (see `widthMaskOf`). */
  readonly widthmask: number;
  /** `patchLumps[i]` is the lump number of `patches[i]` (vanilla's `patchlookup`). */
  readonly patchLumps: readonly number[];
  /** `patchNames[i]` is the PNAMES name of `patches[i]`, for display. */
  readonly patchNames: readonly string[];
}

/**
 * Every wall texture in the WAD, by number, and the column cache they're
 * composited into. Our r_data.c texture state: `textures[]`,
 * `texturewidthmask[]`, `texturecomposite[]`.
 */
export class Textures {
  /** Composited textures, column-major (`width × height` bytes), built on first use. */
  private readonly composites = new Map<number, Uint8Array<ArrayBuffer>>();
  /** Each texture's columns as posts, for masked walls: built on first use. */
  private readonly maskedColumns = new Map<number, (readonly Post[])[]>();
  /** Decoded patches by lump number, shared between the textures that use them. */
  private readonly patches = new Map<number, Patch>();
  /** Upper-cased name → number. The renderer looks names up for every seg it draws. */
  private readonly numbers = new Map<string, number>();

  constructor(
    private readonly wad: Wad,
    readonly textures: readonly Texture[],
  ) {
    // Backwards, so the first of two textures with one name wins, as
    // vanilla's search from 0 upwards finds it.
    for (let i = textures.length - 1; i >= 0; i--) this.numbers.set(textures[i]!.name.toUpperCase(), i);
  }

  /**
   * The number of the texture called `name`, or -1 if there's none. Our
   * `R_CheckTextureNumForName` (r_data.c): case-insensitive, and `-` (a
   * sidedef with no texture there) is 0.
   */
  checkNumForName(name: string): number {
    // VANILLA QUIRK: "-" and texture 0 are the same number, so whatever
    // texture comes first in TEXTURE1 (AASHITTY in the IWADs) can never be
    // drawn on a wall: the renderer reads 0 as "no texture".
    if (name.startsWith('-')) return 0;
    return this.numbers.get(name.toUpperCase()) ?? -1;
  }

  /** Texture `tex`'s height in map units, fixed. Pegging needs it. Vanilla's `textureheight[]`. */
  textureHeight(tex: number): number {
    return this.textures[tex]!.height << FRACBITS;
  }

  /** Like `checkNumForName`, but an unknown name is an error. Our `R_TextureNumForName`. */
  numForName(name: string): number {
    const num = this.checkNumForName(name);
    // R_TextureNumForName's I_Error: "R_TextureNumForName: %s not found"
    if (num < 0) throw new Error(`textures: ${JSON.stringify(name)} not found`);
    return num;
  }

  /**
   * How tall the texture called `name` is, in fixed point: vanilla's
   * `textureheight[R_TextureNumForName(name)]` (r_data.c), which the
   * playsim reads too (raise to texture, Lesson 38d). An unknown name is an
   * error.
   *
   * VANILLA QUIRK: "-" is texture 0, so it measures as texture 0 (AASHITTY,
   * 64 tall in the IWADs), not as nothing.
   */
  heightOf(name: string): number {
    return this.textures[this.numForName(name)]!.height * FRACUNIT;
  }

  /**
   * Column `col` of texture `tex`: `height` palette indices, top to bottom.
   * The column wraps with the texture's `widthmask`, so any column number
   * works, negative ones included. Our `R_GetColumn` (r_data.c).
   *
   * The result is a view into the texture's composite. Don't write to it.
   */
  getTextureColumn(tex: number, col: number): Uint8Array<ArrayBuffer> {
    const texture = this.textures[tex]!;
    const x = col & texture.widthmask;
    return this.composite(tex).subarray(x * texture.height, (x + 1) * texture.height);
  }

  /**
   * The whole texture, column-major, compositing it the first time it's asked
   * for. Our `R_GenerateComposite` (r_data.c): every patch is drawn in recipe
   * order, so later patches cover earlier ones, except through their gaps.
   */
  composite(tex: number): Uint8Array<ArrayBuffer> {
    const cached = this.composites.get(tex);
    if (cached) return cached;

    const texture = this.textures[tex]!;
    const block = new Uint8Array(texture.width * texture.height);
    texture.patches.forEach(({ originx, originy }, i) => {
      const patch = this.patch(texture.patchLumps[i]!);
      const x1 = Math.max(originx, 0);
      const x2 = Math.min(originx + patch.width, texture.width);
      for (let x = x1; x < x2; x++) {
        drawColumnInCache(patch, x - originx, block, x * texture.height, originy, texture.height);
      }
    });
    this.composites.set(tex, block);
    return block;
  }

  /**
   * Column `col` of texture `tex` as posts, with its gaps: what a masked
   * middle texture (a railing, a grate) is drawn from. Wraps like
   * `getTextureColumn`.
   *
   * Vanilla's `R_GenerateLookup` (r_data.c) points a column one patch
   * covers straight at that patch's column in the lump, posts and all, and
   * `R_GetColumn` hands it out; the masked drawer reads the post headers
   * from there. Only columns two or more patches overlap are composited.
   */
  getMaskedColumn(tex: number, col: number): readonly Post[] {
    const texture = this.textures[tex]!;
    let columns = this.maskedColumns.get(tex);
    if (!columns) {
      columns = this.generateLookup(tex);
      this.maskedColumns.set(tex, columns);
    }
    return columns[col & texture.widthmask]!;
  }

  /** Every column of `tex` as posts: the one-patch shortcut of `R_GenerateLookup`. */
  private generateLookup(tex: number): (readonly Post[])[] {
    const texture = this.textures[tex]!;
    // Which patch covers each column, and how many do.
    const count = new Array<number>(texture.width).fill(0);
    const only = new Array<number>(texture.width).fill(-1);
    texture.patches.forEach(({ originx }, i) => {
      const width = this.patch(texture.patchLumps[i]!).width;
      for (let x = Math.max(originx, 0); x < Math.min(originx + width, texture.width); x++) {
        count[x]!++;
        only[x] = i;
      }
    });
    return count.map((n, x) => {
      // VANILLA QUIRK: R_GenerateLookup prints "column without a patch" and
      // gives up on the texture; nothing sensible is drawn there. We draw nothing.
      if (n === 0) return [];
      if (n === 1) {
        // VANILLA QUIRK: the patch's own column, so its originy is ignored:
        // a masked texture's patch always hangs from the texture's top.
        const i = only[x]!;
        return this.patch(texture.patchLumps[i]!).columns[x - texture.patches[i]!.originx]!;
      }
      // VANILLA QUIRK: here vanilla reads the composite's bytes as if they
      // were post headers (the "medusa effect": garbage, or a crash). Our
      // stand-in draws the composite column as one solid post.
      return [{ topdelta: 0, pixels: this.getTextureColumn(tex, x) }];
    });
  }

  private patch(lump: number): Patch {
    let patch = this.patches.get(lump);
    if (!patch) {
      patch = decodePatch(this.wad.lumpData(lump));
      this.patches.set(lump, patch);
    }
    return patch;
  }
}

/**
 * Copies one patch column's posts into a composite column of
 * `cacheheight` bytes starting at `start`, `originy` rows down. Our
 * `R_DrawColumnInCache` (r_data.c).
 */
function drawColumnInCache(
  patch: Patch,
  col: number,
  cache: Uint8Array,
  start: number,
  originy: number,
  cacheheight: number,
): void {
  for (const { topdelta, pixels } of patch.columns[col]!) {
    let position = originy + topdelta;
    let count = pixels.length;
    // VANILLA QUIRK: a post starting above the top is shortened but still
    // copied from its first pixel, so it keeps its top rows and loses its
    // bottom ones: the part above the texture's top edge slides down into
    // view. (Skipping `-position` pixels would be correct.)
    if (position < 0) {
      count += position;
      position = 0;
    }
    if (position + count > cacheheight) count = cacheheight - position;
    if (count > 0) cache.set(pixels.subarray(0, count), start + position);
  }
}

/**
 * Reads PNAMES and TEXTURE1 (and TEXTURE2, if there is one: the original
 * game's registered episodes had it, Doom II has only TEXTURE1) into
 * numbered textures. Our `R_InitTextures` (r_data.c). Composites are built
 * later, on first use.
 */
export function loadTextures(wad: Wad): Textures {
  const pnames = loadPnames(wad.getLump('PNAMES'));
  // patchlookup: PNAMES number → lump number. Found by name anywhere in the
  // WAD, last match wins: P_START/P_END don't matter.
  const patchlookup = pnames.map((name) => wad.findLumpIndex(name));

  const maptextures = parseTextureLump(wad.getLump('TEXTURE1'), 'TEXTURE1');
  if (wad.findLumpIndex('TEXTURE2') >= 0) maptextures.push(...parseTextureLump(wad.getLump('TEXTURE2'), 'TEXTURE2'));

  const textures = maptextures.map((mt): Texture => {
    const patchLumps = mt.patches.map(({ patch }) => {
      if (patch < 0 || patch >= pnames.length) {
        throw new Error(`textures: ${mt.name} uses patch ${patch}, but PNAMES has only ${pnames.length}`);
      }
      const lump = patchlookup[patch]!;
      // R_InitTextures's I_Error: "R_InitTextures: Missing patch in texture %s"
      if (lump < 0) throw new Error(`textures: ${mt.name} uses patch ${pnames[patch]}, which isn't in the WAD`);
      return lump;
    });
    const patchNames = mt.patches.map(({ patch }) => pnames[patch]!);
    return { ...mt, widthmask: widthMaskOf(mt.width), patchLumps, patchNames };
  });
  return new Textures(wad, textures);
}

function readerOf(lump: Uint8Array<ArrayBuffer>): BinaryReader {
  return new BinaryReader(lump.buffer, lump.byteOffset, lump.byteLength);
}
