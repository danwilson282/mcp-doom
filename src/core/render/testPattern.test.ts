import { describe, expect, it } from '@jest/globals';
import { Framebuffer } from './Framebuffer';
import { drawTestPattern, TEST_PATTERN_HASH } from './testPattern';

describe('drawTestPattern', () => {
  const fb = new Framebuffer();
  drawTestPattern(fb);

  it('draws a 1-pixel white border around the whole screen', () => {
    for (let x = 0; x < 320; x++) expect([fb.getPixel(x, 0), fb.getPixel(x, 199)]).toEqual([0xff, 0xff]);
    for (let y = 0; y < 200; y++) expect([fb.getPixel(0, y), fb.getPixel(319, y)]).toEqual([0xff, 0xff]);
    expect(fb.getPixel(1, 1)).not.toBe(0xff);
  });

  it('shows every palette index in its ramp', () => {
    expect(new Set(fb.pixels).size).toBe(256);
  });

  it('has a 1-pixel checkerboard: any blur in scaling would turn it grey', () => {
    const [x, y] = [160, 170];
    expect(fb.getPixel(x, y)).not.toBe(fb.getPixel(x + 1, y));
    expect(fb.getPixel(x, y)).not.toBe(fb.getPixel(x, y + 1));
    expect(fb.getPixel(x, y)).toBe(fb.getPixel(x + 1, y + 1));
  });

  it('always produces the same frame (its hash is pinned for Playwright)', () => {
    expect(fb.hash()).toBe(TEST_PATTERN_HASH);
  });
});
