import { describe, expect, it } from '@jest/globals';
import {
  COLORMAP_GRID,
  drawColormapGrid,
  drawPaletteSwatch,
  PALETTE_SWATCH,
  PALETTE_SWATCH_HASH,
  WHITE,
} from './debugViews';
import { Framebuffer } from './Framebuffer';
import { COLORMAP_COUNT, loadColormap } from './palette';

describe('drawPaletteSwatch', () => {
  const fb = new Framebuffer();
  drawPaletteSwatch(fb);
  const { x, y, cellWidth, cellHeight } = PALETTE_SWATCH;

  it('draws index row * 16 + col in each cell of a 16×16 grid', () => {
    for (let row = 0; row < 16; row++) {
      for (let col = 0; col < 16; col++) {
        const left = x + col * cellWidth;
        const top = y + row * cellHeight;
        // Both corners of the cell, so a wrong cell size shows up too.
        expect(fb.getPixel(left, top)).toBe(row * 16 + col);
        expect(fb.getPixel(left + cellWidth - 1, top + cellHeight - 1)).toBe(row * 16 + col);
      }
    }
  });

  it('makes cells 12 × 10 so they look square after the 1.2 pixel stretch, centred on screen', () => {
    expect([cellWidth, cellHeight]).toEqual([12, 10]);
    expect(x * 2 + 16 * cellWidth).toBe(320);
    expect(y * 2 + 16 * cellHeight).toBe(200);
  });

  it('does not depend on any palette: the same 256 indices for every WAD', () => {
    expect(fb.hash()).toBe(PALETTE_SWATCH_HASH);
  });
});

describe('drawColormapGrid', () => {
  // Synthetic colormaps: map m sends colour i to (i + m) & 0xff, so every pixel is checkable.
  const lump = new Uint8Array(COLORMAP_COUNT * 256);
  for (let m = 0; m < COLORMAP_COUNT; m++) for (let i = 0; i < 256; i++) lump[m * 256 + i] = (i + m) & 0xff;
  const colormaps = loadColormap(lump);
  const fb = new Framebuffer();
  drawColormapGrid(fb, colormaps);
  const { x, rowTop, rowHeight } = COLORMAP_GRID;

  it('draws colormaps[row][col] at column col of row row, for all 34 rows', () => {
    for (let row = 0; row < COLORMAP_COUNT; row++) {
      for (const col of [0, 1, 128, 255]) {
        expect(fb.getPixel(x + col, rowTop(row))).toBe((col + row) & 0xff);
        expect(fb.getPixel(x + col, rowTop(row) + rowHeight - 1)).toBe((col + row) & 0xff);
      }
    }
  });

  it('frames the grid and separates the 32 light levels from the two special maps', () => {
    expect(fb.getPixel(x - 1, rowTop(0))).toBe(WHITE); // left edge
    expect(fb.getPixel(x + 256, rowTop(33))).toBe(WHITE); // right edge
    expect(fb.getPixel(x + 10, rowTop(0) - 1)).toBe(WHITE); // top
    expect(fb.getPixel(x + 10, rowTop(33) + rowHeight)).toBe(WHITE); // bottom
    expect(fb.getPixel(x + 10, rowTop(32) - 1)).toBe(WHITE); // separator between rows 31 and 32
    expect(rowTop(32)).toBe(rowTop(31) + rowHeight + 1);
  });

  it('fits on the 320×200 screen', () => {
    expect(x - 1).toBeGreaterThanOrEqual(0);
    expect(x + 256).toBeLessThan(320);
    expect(rowTop(0) - 1).toBeGreaterThanOrEqual(0);
    expect(rowTop(33) + rowHeight).toBeLessThan(200);
  });
});
