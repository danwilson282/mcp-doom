// The browser's half of the screen: turning core's palette indices into
// pixels. This is the job the VGA card did in hardware (and our I_FinishUpdate
// / I_SetPalette from i_video.c).
import type { Framebuffer } from '../../core/render/Framebuffer';

/**
 * Packs a 768-byte palette (256 RGB triplets) into one 32-bit RGBA word per
 * index. Our `I_SetPalette` (i_video.c): done once per palette change, not
 * once per pixel.
 *
 * The word is written through a Uint32Array, which uses the host's byte order.
 * Browsers run little-endian, so the LOW byte lands first in memory: to get
 * the bytes R, G, B, A we pack A<<24 | B<<16 | G<<8 | R.
 */
export function buildPaletteLut(rgb: Uint8Array): Uint32Array {
  if (rgb.length !== 256 * 3) {
    throw new Error(`buildPaletteLut: palette must be 768 bytes (256 × RGB), got ${rgb.length}`);
  }
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const r = rgb[i * 3]!;
    const g = rgb[i * 3 + 1]!;
    const b = rgb[i * 3 + 2]!;
    lut[i] = ((0xff << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }
  return lut;
}

/**
 * A stand-in palette until Lesson 12 loads the WAD's PLAYPAL: each index is
 * read as RRRGGGBB bits ("3-3-2"), so 256 indices cover the colour cube coarsely.
 */
export function palette332(): Uint8Array {
  const rgb = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    rgb[i * 3] = Math.round(((i >> 5) & 7) * (255 / 7));
    rgb[i * 3 + 1] = Math.round(((i >> 2) & 7) * (255 / 7));
    rgb[i * 3 + 2] = Math.round((i & 3) * (255 / 3));
  }
  return rgb;
}

/**
 * Converts a frame of palette indices to packed RGBA: one lookup and one
 * 32-bit write per pixel. `out` is normally a Uint32Array view over an
 * ImageData's bytes. Our `I_FinishUpdate` (i_video.c), minus the copy to the
 * display, which the caller does with putImageData.
 */
export function blit(fb: Framebuffer, lut: Uint32Array, out: Uint32Array): void {
  const src = fb.pixels;
  for (let i = 0; i < src.length; i++) out[i] = lut[src[i]!]!;
}
