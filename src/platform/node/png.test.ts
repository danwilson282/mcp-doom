import { describe, expect, it } from '@jest/globals';
import { crc32, inflateSync } from 'node:zlib';
import { Framebuffer } from '../../core/render/Framebuffer';
import { encodePng } from './png';

/** The file's chunks, each with its checksum checked. */
function chunks(png: Uint8Array): { type: string; data: Uint8Array }[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const found = [];
  for (let at = 8; at < png.length; ) {
    const length = view.getUint32(at);
    expect(view.getUint32(at + 8 + length)).toBe(crc32(png.subarray(at + 4, at + 8 + length)));
    found.push({ type: String.fromCharCode(...png.subarray(at + 4, at + 8)), data: png.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  return found;
}

describe('encodePng', () => {
  const palette = Uint8Array.from({ length: 768 }, (_, i) => i & 255);
  const fb = new Framebuffer(2, 2, Uint8Array.of(1, 2, 3, 255));

  it('is a PNG: the signature, then a header, a palette, the pixels and an end', () => {
    const png = encodePng(fb, palette);
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const [header, colours, pixels, end] = chunks(png);
    expect(header).toEqual({ type: 'IHDR', data: Uint8Array.of(0, 0, 0, 2, 0, 0, 0, 2, 8, 3, 0, 0, 0) }); // 8 bits, colour type 3: palette
    expect(colours).toEqual({ type: 'PLTE', data: palette });
    expect(pixels!.type).toBe('IDAT');
    expect([...inflateSync(pixels!.data)]).toEqual([0, 1, 2, 0, 3, 255]); // each row starts with its filter: none
    expect(end).toEqual({ type: 'IEND', data: new Uint8Array(0) });
  });

  it('can stretch the pixels: the original’s were taller than wide', () => {
    const [header, , pixels] = chunks(encodePng(fb, palette, 2, 3));
    expect([...header!.data.subarray(0, 8)]).toEqual([0, 0, 0, 4, 0, 0, 0, 6]);
    const [top, bottom] = [[0, 1, 1, 2, 2], [0, 3, 3, 255, 255]];
    expect([...inflateSync(pixels!.data)]).toEqual([...top, ...top, ...top, ...bottom, ...bottom, ...bottom]);
  });

  it('is an error for a palette of the wrong size, or a scale that isn’t whole', () => {
    expect(() => encodePng(fb, new Uint8Array(3))).toThrow(/768/);
    expect(() => encodePng(fb, palette, 1.5)).toThrow(/scale/);
  });
});
