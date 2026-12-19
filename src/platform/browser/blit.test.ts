import { describe, expect, it } from '@jest/globals';
import { Framebuffer } from '../../core/render/Framebuffer';
import { loadPlaypal, NUMPALETTES, PALETTE_BYTES, RADIATIONPAL } from '../../core/render/palette';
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

describe('a PLAYPAL palette through the blit (I_SetPalette + I_FinishUpdate)', () => {
  /** Synthetic PLAYPAL: palette p, colour i is (i, p * 10, 255 - i). */
  const lump = new Uint8Array(NUMPALETTES * PALETTE_BYTES);
  for (let p = 0; p < NUMPALETTES; p++) {
    for (let i = 0; i < 256; i++) lump.set([i, p * 10, 255 - i], p * PALETTE_BYTES + i * 3);
  }
  const palettes = loadPlaypal(lump);

  it('turns palette views (not copies) into RGBA colours', () => {
    const { bytes, words } = rgbaTarget(2);
    const fb = new Framebuffer(2, 1);
    fb.pixels.set([7, 200]);
    blit(fb, buildPaletteLut(palettes[0]!), words);
    expect([...bytes]).toEqual([7, 0, 248, 255, 200, 0, 55, 255]);
  });

  it('recolours the same frame by switching palette, without touching an index', () => {
    const { bytes, words } = rgbaTarget(2);
    const fb = new Framebuffer(2, 1);
    fb.pixels.set([7, 200]);
    const before = fb.hash();
    blit(fb, buildPaletteLut(palettes[RADIATIONPAL]!), words);
    expect([...bytes]).toEqual([7, 130, 248, 255, 200, 130, 55, 255]); // green channel = 13 * 10
    expect(fb.hash()).toBe(before); // the framebuffer didn't change: only its meaning did
  });
});
