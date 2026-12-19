import { describe, expect, it } from '@jest/globals';
import { Framebuffer, fnv1a, SCREENHEIGHT, SCREENWIDTH } from './Framebuffer';

describe('Framebuffer', () => {
  it('defaults to the original 320×200 screen, one byte per pixel', () => {
    const fb = new Framebuffer();
    expect([SCREENWIDTH, SCREENHEIGHT]).toEqual([320, 200]);
    expect([fb.width, fb.height]).toEqual([320, 200]);
    expect(fb.pixels).toBeInstanceOf(Uint8Array);
    expect(fb.pixels.length).toBe(64_000);
    expect(fb.pixels.every((p) => p === 0)).toBe(true);
  });

  it('stores pixels row by row: index = y * width + x', () => {
    const fb = new Framebuffer(4, 3);
    fb.setPixel(1, 2, 7);
    expect(fb.pixels[2 * 4 + 1]).toBe(7);
    expect(fb.getPixel(1, 2)).toBe(7);
  });

  it('clear fills every pixel with one palette index', () => {
    const fb = new Framebuffer(4, 3);
    fb.clear(42);
    expect([...fb.pixels]).toEqual(new Array(12).fill(42));
  });
});

/** The framebuffer as rows of digits, so pixel tests read like pictures. */
function rows(fb: Framebuffer): string[] {
  return Array.from({ length: fb.height }, (_, y) =>
    [...fb.pixels.subarray(y * fb.width, (y + 1) * fb.width)].join(''),
  );
}

describe('Framebuffer#fillRect', () => {
  it('fills a w×h block whose top-left corner is (x, y)', () => {
    const fb = new Framebuffer(5, 4);
    fb.fillRect(1, 1, 3, 2, 9);
    expect(rows(fb)).toEqual([
      '00000',
      '09990',
      '09990',
      '00000',
    ]);
  });

  it('clips to the screen edges instead of wrapping onto the next row', () => {
    const fb = new Framebuffer(5, 4);
    fb.fillRect(-2, 2, 4, 5, 1); // hangs off the left and bottom
    fb.fillRect(3, -1, 9, 2, 2); // hangs off the top and right
    expect(rows(fb)).toEqual([
      '00022',
      '00000',
      '11000',
      '11000',
    ]);
  });

  it('draws nothing for empty or fully off-screen rectangles', () => {
    const fb = new Framebuffer(5, 4);
    fb.fillRect(1, 1, 0, 3, 7);
    fb.fillRect(1, 1, 3, -1, 7);
    fb.fillRect(5, 0, 2, 2, 7);
    fb.fillRect(-3, 0, 3, 2, 7);
    expect(fb.pixels.every((p) => p === 0)).toBe(true);
  });
});

describe('fnv1a', () => {
  // Reference vectors from the FNV spec (32-bit FNV-1a).
  it.each([
    ['', 0x811c9dc5],
    ['a', 0xe40c292c],
    ['foobar', 0xbf9cf968],
  ])('hashes %j to the published value', (text, expected) => {
    expect(fnv1a(new TextEncoder().encode(text))).toBe(expected);
  });
});

describe('Framebuffer#hash', () => {
  it('is the FNV-1a of the pixel bytes, as an unsigned 32-bit number', () => {
    const fb = new Framebuffer(4, 3);
    fb.clear(5);
    expect(fb.hash()).toBe(fnv1a(fb.pixels));
    expect(fb.hash()).toBeGreaterThanOrEqual(0);
  });

  it('changes when a single pixel changes', () => {
    const fb = new Framebuffer();
    const before = fb.hash();
    fb.setPixel(319, 199, 1);
    expect(fb.hash()).not.toBe(before);
  });
});
