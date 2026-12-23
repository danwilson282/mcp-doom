/** The original screen size: VGA mode 13h (doomdef.h). */
export const SCREENWIDTH = 320;
export const SCREENHEIGHT = 200;

/**
 * One screen's worth of pixels as palette indices: one byte per pixel, row by
 * row from the top-left, exactly like mode 13h's video memory at 0xA0000.
 * This is our `screens[0]` (v_video.c).
 *
 * Core only ever writes indices. Turning them into colours is the platform's
 * job (our `I_FinishUpdate`), so a frame can be drawn and checked headless.
 */
export class Framebuffer {
  constructor(
    readonly width = SCREENWIDTH,
    readonly height = SCREENHEIGHT,
    readonly pixels: Uint8Array<ArrayBuffer> = new Uint8Array(width * height),
  ) {}

  /**
   * The same pixels, with (0, 0) at this one's (x, y): what's drawn there
   * shows here. The row length stays the same, so a drawer needs no changes
   * to work in a part of the screen; but nothing stops it running past the
   * right edge, so it must know its width. Vanilla does it with tables of
   * where each row and column starts (`ylookup`, `columnofs` in r_draw.c).
   */
  subview(x: number, y: number): Framebuffer {
    return new Framebuffer(this.width, this.height - y, this.pixels.subarray(y * this.width + x));
  }

  /** Fills the whole screen with one palette index. */
  clear(color = 0): void {
    this.pixels.fill(color);
  }

  /** Unchecked: the caller keeps (x, y) on screen, as the original's drawers do. */
  setPixel(x: number, y: number, color: number): void {
    this.pixels[y * this.width + x] = color;
  }

  getPixel(x: number, y: number): number {
    return this.pixels[y * this.width + x]!;
  }

  /**
   * Fills a w×h block with its top-left corner at (x, y), clipped to the
   * screen. Like `V_DrawBlock` (v_video.c), but with a solid colour, and it
   * clips where the original only range-checked in debug builds.
   */
  fillRect(x: number, y: number, w: number, h: number, color: number): void {
    // Clip once, up front, so the loop below never has to check a pixel.
    const x0 = Math.max(x, 0);
    const y0 = Math.max(y, 0);
    const x1 = Math.min(x + w, this.width);
    const y1 = Math.min(y + h, this.height);
    if (x0 >= x1 || y0 >= y1) return;

    for (let row = y0; row < y1; row++) {
      const start = row * this.width;
      this.pixels.fill(color, start + x0, start + x1);
    }
  }

  /**
   * A fingerprint of the frame: FNV-1a over all the pixel bytes. Equal hashes
   * mean (for testing purposes) identical frames, so tests and the debug hook
   * can check a whole screen with one number instead of a screenshot.
   */
  hash(): number {
    return fnv1a(this.pixels);
  }
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/**
 * 32-bit FNV-1a: XOR each byte in, then multiply by the FNV prime. Not a
 * secure hash, just a fast fingerprint where one changed byte changes
 * everything. `Math.imul` keeps the multiply in int32 (a plain `*` would
 * go past 2^53 and lose the low bits).
 */
export function fnv1a(bytes: Uint8Array): number {
  let h = FNV_OFFSET_BASIS;
  for (let i = 0; i < bytes.length; i++) {
    h = Math.imul(h ^ bytes[i]!, FNV_PRIME);
  }
  return h >>> 0;
}
