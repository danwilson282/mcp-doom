// Writes the screen as a PNG file, with nothing but Node's own zlib. Vanilla's
// M_ScreenShot (m_misc.c) wrote PCX, the paint program format of its day.
//
// PNG suits us: one of its kinds ("colour type 3") is a list of colours and
// then a byte a pixel saying which, and that's just what a framebuffer is.
import { crc32, deflateSync } from 'node:zlib';
import type { Framebuffer } from '../../core/render/Framebuffer';
import { PALETTE_BYTES } from '../../core/render/palette';

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/** Length, type, data, checksum: a PNG is a list of these. */
function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length); // of the type and the data
  return out;
}

/**
 * `fb` through `palette` (256 × RGB), as the bytes of a PNG file. Each pixel
 * is drawn `scaleX` wide and `scaleY` tall. A 4:3 monitor showed 320 × 200
 * with pixels taller than wide, so 5 × 6 is the shape it's meant to be.
 */
export function encodePng(fb: Pick<Framebuffer, 'width' | 'height' | 'pixels'>, palette: Uint8Array, scaleX = 1, scaleY = scaleX): Uint8Array {
  if (palette.length !== PALETTE_BYTES) throw new Error(`encodePng: a palette is ${PALETTE_BYTES} bytes, not ${palette.length}`);
  if (![scaleX, scaleY].every((s) => Number.isInteger(s) && s > 0)) throw new Error(`encodePng: the scale must be whole, not ${scaleX} by ${scaleY}`);
  const width = fb.width * scaleX;
  const height = fb.height * scaleY;

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 3], 8); // 8 bits a pixel, colour type 3; then the only compression and filtering there are, not interlaced

  // Each row starts with a byte saying how it was filtered: 0, it wasn't.
  const stride = 1 + width;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const from = Math.floor(y / scaleY) * fb.width;
    for (let x = 0; x < width; x++) rows[y * stride + 1 + x] = fb.pixels[from + Math.floor(x / scaleX)]!;
  }
  return new Uint8Array(Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('PLTE', palette), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array(0))]));
}
