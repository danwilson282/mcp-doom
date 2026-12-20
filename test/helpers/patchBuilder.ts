import { BinaryWriter } from './BinaryWriter';

/**
 * Writers for the picture and texture lumps (r_defs.h, r_data.c), so tests
 * can hand-build patches and textures. Each mirrors a loader in
 * src/core/render: if a field moves here, the loader's test breaks.
 */

/** One run of pixels in a patch column: starts at row `topdelta`. */
export interface PostSpec {
  topdelta: number;
  pixels: readonly number[];
}

/** A patch (`patch_t`). `columns[x]` lists column x's posts, top to bottom; omit for an empty column. */
export interface PatchSpec {
  width: number;
  height: number;
  leftoffset?: number;
  topoffset?: number;
  columns: readonly (readonly PostSpec[])[];
}

/**
 * A patch lump: the 8-byte header, `columnofs[width]`, then each column's
 * posts (topdelta, length, pad, pixels, pad) ending in 0xFF.
 */
export function patchLump({ width, height, leftoffset = 0, topoffset = 0, columns }: PatchSpec): Uint8Array<ArrayBuffer> {
  const headerSize = 8 + 4 * width;
  const body = new BinaryWriter();
  const columnofs: number[] = [];
  for (let x = 0; x < width; x++) {
    columnofs.push(headerSize + body.length);
    for (const { topdelta, pixels } of columns[x] ?? []) {
      // The pad bytes repeat the first and last pixel, as the WAD tools
      // write them: rounding in the masked drawer can read the last one.
      body.u8(topdelta).u8(pixels.length).u8(pixels[0] ?? 0); // the pad byte before the pixels
      body.bytes(Uint8Array.from(pixels)).u8(pixels.at(-1) ?? 0); // and after them
    }
    body.u8(0xff); // end of column
  }
  const w = new BinaryWriter().i16(width).i16(height).i16(leftoffset).i16(topoffset);
  for (const ofs of columnofs) w.i32(ofs);
  return bytesOf(w.bytes(new Uint8Array(body.toArrayBuffer())));
}

/** A solid patch: every column one post, every pixel `color`. */
export function solidPatchLump(width: number, height: number, color: number): Uint8Array<ArrayBuffer> {
  const column = [{ topdelta: 0, pixels: Array<number>(height).fill(color) }];
  return patchLump({ width, height, columns: Array.from({ length: width }, () => column) });
}

/** PNAMES: a count, then one 8-byte name per patch. */
export function pnamesLump(names: readonly string[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter().i32(names.length);
  for (const name of names) w.name8(name);
  return bytesOf(w);
}

/** One patch placement in a texture (`mappatch_t`): `patch` is its number in PNAMES. */
export interface MapPatchSpec {
  originx: number;
  originy: number;
  patch: number;
}

/** One texture recipe (`maptexture_t`). */
export interface MapTextureSpec {
  name: string;
  width: number;
  height: number;
  masked?: boolean;
  patches: readonly MapPatchSpec[];
}

/**
 * TEXTURE1/TEXTURE2: a count, an offset per texture, then each
 * `maptexture_t` (22 bytes) followed by its `mappatch_t`s (10 bytes each).
 */
export function textureLump(textures: readonly MapTextureSpec[]): Uint8Array<ArrayBuffer> {
  const headerSize = 4 + 4 * textures.length;
  const body = new BinaryWriter();
  const offsets: number[] = [];
  for (const { name, width, height, masked = false, patches } of textures) {
    offsets.push(headerSize + body.length);
    body.name8(name).i32(masked ? 1 : 0).i16(width).i16(height);
    body.i32(0); // columndirectory: obsolete, always 0
    body.i16(patches.length);
    for (const { originx, originy, patch } of patches) {
      body.i16(originx).i16(originy).i16(patch).i16(1).i16(0); // stepdir and colormap: unused
    }
  }
  const w = new BinaryWriter().i32(textures.length);
  for (const ofs of offsets) w.i32(ofs);
  return bytesOf(w.bytes(new Uint8Array(body.toArrayBuffer())));
}

function bytesOf(w: BinaryWriter): Uint8Array<ArrayBuffer> {
  return new Uint8Array(w.toArrayBuffer());
}
