import { describe, expect, it } from '@jest/globals';
import { Framebuffer } from '../../core/render/Framebuffer';
import { blit, buildPaletteLut, palette332 } from './blit';

/** An RGBA byte buffer plus the Uint32 view the blit writes through, like ImageData.data. */
function rgbaTarget(pixels: number): { bytes: Uint8ClampedArray; words: Uint32Array } {
  const bytes = new Uint8ClampedArray(pixels * 4);
  return { bytes, words: new Uint32Array(bytes.buffer) };
}

describe('buildPaletteLut', () => {
  it('packs each RGB triplet so its bytes land in memory as R, G, B, 255', () => {
    const rgb = new Uint8Array(256 * 3);
    rgb.set([0x11, 0x22, 0x33], 0); // index 0
    rgb.set([0xaa, 0xbb, 0xcc], 255 * 3); // index 255
    const lut = buildPaletteLut(rgb);
    expect(lut).toHaveLength(256);

    const { bytes, words } = rgbaTarget(2);
    words[0] = lut[0]!;
    words[1] = lut[255]!;
    // Assumes a little-endian host, which every browser platform is.
    expect([...bytes]).toEqual([0x11, 0x22, 0x33, 255, 0xaa, 0xbb, 0xcc, 255]);
  });

  it('rejects a palette that is not 256 RGB triplets', () => {
    expect(() => buildPaletteLut(new Uint8Array(767))).toThrow(/768/);
  });
});

describe('palette332', () => {
  it('reads each index as RRRGGGBB bits, stretched to 0–255', () => {
    const lut = buildPaletteLut(palette332());
    const { bytes, words } = rgbaTarget(4);
    words.set([lut[0x00]!, lut[0xff]!, lut[0xe0]!, lut[0x03]!]);
    expect([...bytes]).toEqual([
      0, 0, 0, 255, // black
      255, 255, 255, 255, // white
      255, 0, 0, 255, // red
      0, 0, 255, 255, // blue
    ]);
  });
});

describe('blit', () => {
  it('converts every palette index to its packed RGBA colour', () => {
    const fb = new Framebuffer(3, 2);
    fb.pixels.set([0, 1, 2, 2, 1, 0]);
    const lut = new Uint32Array([10, 20, 30]);
    const out = new Uint32Array(6);
    blit(fb, lut, out);
    expect([...out]).toEqual([10, 20, 30, 30, 20, 10]);
  });
});
