import type { Framebuffer } from './Framebuffer';

/**
 * Palette indices for the test pattern, picked to read as the named colours
 * through the shell's stand-in "3-3-2" palette (index bits RRRGGGBB), which it
 * uses when no WAD's PLAYPAL is loaded. Through a real PLAYPAL they're other colours.
 */
const WHITE = 0xff;
const BLACK = 0x00;
const BARS = [WHITE, 0xfc, 0x1f, 0x1c, 0xe3, 0xe0, 0x03, 0x49]; // white yellow cyan green magenta red blue grey

/** The hash of `drawTestPattern` on a 320×200 screen; Playwright asserts it. */
export const TEST_PATTERN_HASH = 0xaddec7c9;

/**
 * Draws a fixed calibration image into a 320×200 framebuffer. Everything in
 * it is there to expose a display bug:
 * - a 1-pixel border: the canvas is cropped or offset if any edge is missing;
 * - colour bars: the palette conversion is wrong if they're the wrong colours;
 * - a ramp through all 256 indices: every palette entry gets used;
 * - a 1-pixel checkerboard: scaling is blurring if it looks grey, not crisp.
 */
export function drawTestPattern(fb: Framebuffer): void {
  fb.clear(BLACK);

  // Border.
  fb.fillRect(0, 0, fb.width, 1, WHITE);
  fb.fillRect(0, fb.height - 1, fb.width, 1, WHITE);
  fb.fillRect(0, 0, 1, fb.height, WHITE);
  fb.fillRect(fb.width - 1, 0, 1, fb.height, WHITE);

  // Colour bars: 8 × 38 pixels wide, inside an 8-pixel margin.
  BARS.forEach((color, i) => fb.fillRect(8 + i * 38, 8, 38, 104, color));

  // Ramp: palette index i at x = 32 + i.
  for (let i = 0; i < 256; i++) fb.fillRect(32 + i, 120, 1, 32, i);

  // Checkerboard: alternate pixels, so neighbours always differ.
  for (let y = 160; y < 192; y++) {
    for (let x = 8; x < 312; x++) fb.setPixel(x, y, (x + y) & 1 ? WHITE : BLACK);
  }
}
