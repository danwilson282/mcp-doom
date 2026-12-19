// Diagnostic pictures of the colour lumps, drawn as indices like everything
// else in core. The original had no such views (id looked at the lumps in
// their own tools); they're how we check the tables by eye.
import type { Framebuffer } from './Framebuffer';
import { COLORMAP_COUNT, type Colormaps, NUMCOLORMAPS } from './palette';

/** White in palette 0 of every IWAD's PLAYPAL. Used for the colormap grid's frame. */
export const WHITE = 4;

/**
 * The swatch's layout: 16 × 16 cells, centred. Cells are 12 wide and 10 tall
 * because the screen is shown stretched 1.2× vertically (Lesson 11), so
 * 12 × 10 pixels look square.
 */
export const PALETTE_SWATCH = { x: 64, y: 20, cellWidth: 12, cellHeight: 10 } as const;

/** The hash of `drawPaletteSwatch`. It only depends on the indices, never on a WAD. */
export const PALETTE_SWATCH_HASH = 0x7504e9c5;

/**
 * Every palette index once: cell (row, col) is filled with index `row * 16 + col`,
 * so the colours read in palette order, left to right and top to bottom.
 */
export function drawPaletteSwatch(fb: Framebuffer): void {
  const { x, y, cellWidth, cellHeight } = PALETTE_SWATCH;
  fb.clear(0);
  for (let i = 0; i < 256; i++) {
    const col = i & 15;
    const row = i >> 4;
    fb.fillRect(x + col * cellWidth, y + row * cellHeight, cellWidth, cellHeight, i);
  }
}

const GRID_TOP = 14;
const ROW_HEIGHT = 5;

/**
 * The colormap grid's layout: one pixel column per palette index, one 5-pixel
 * row per colormap. Rows 32 and 33 (invulnerability and black) sit 1 pixel
 * lower, below a separator line.
 */
export const COLORMAP_GRID = {
  x: 32,
  rowHeight: ROW_HEIGHT,
  rowTop: (row: number): number => GRID_TOP + row * ROW_HEIGHT + (row >= NUMCOLORMAPS ? 1 : 0),
} as const;

/**
 * All 34 colormaps as a picture: pixel (col, row) is `colormaps[row][col]`, the
 * index the renderer would draw for colour `col` at light level `row`. Reading
 * down a column shows one colour fading to black; the bottom two rows are the
 * invulnerability greys and the all-black map.
 */
export function drawColormapGrid(fb: Framebuffer, colormaps: Colormaps): void {
  const { x, rowTop, rowHeight } = COLORMAP_GRID;
  const top = rowTop(0);
  const bottom = rowTop(COLORMAP_COUNT - 1) + rowHeight;
  fb.clear(0);
  // A white box behind the grid; the rows cover it, leaving a 1-pixel frame and
  // the separator above row 32 (so the all-black row 33 stays visible).
  fb.fillRect(x - 1, top - 1, 256 + 2, bottom - top + 2, WHITE);

  for (let row = 0; row < COLORMAP_COUNT; row++) {
    const map = colormaps[row]!;
    const y = rowTop(row);
    for (let col = 0; col < 256; col++) fb.fillRect(x + col, y, 1, rowHeight, map[col]!);
  }
}
