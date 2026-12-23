import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawColormapGrid, PALETTE_SWATCH, PALETTE_SWATCH_HASH } from '../src/core/render/debugViews';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap, RADIATIONPAL, STARTREDPALS } from '../src/core/render/palette';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

async function openShell(page: Page, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
}

/** RGBA of one pixel of the canvas's own 320×200 bitmap. */
function canvasPixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ([px, py]) => [...document.querySelector('canvas')!.getContext('2d')!.getImageData(px!, py!, 1, 1).data],
    [x, y],
  );
}

/** The middle of the swatch cell for palette index i. */
function swatchCell(i: number): [number, number] {
  const { x, y, cellWidth, cellHeight } = PALETTE_SWATCH;
  return [x + (i & 15) * cellWidth + cellWidth / 2, y + (i >> 4) * cellHeight + cellHeight / 2];
}

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

test.use({ viewport: { width: 1600, height: 1200 } });

test('the swatch view draws the same 256 indices with or without a WAD', async ({ page }) => {
  await openShell(page, '?wad=none.wad&view=palette');
  expect(await page.evaluate(() => window.__mcpDoom!.view())).toEqual({ view: 'palette', palette: 0 });
  expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(PALETTE_SWATCH_HASH);
});

test('V cycles the views and [ ] step through the palettes, wrapping', async ({ page }) => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');
  await openShell(page, '?view=automap');
  const state = (): Promise<unknown> => page.evaluate(() => window.__mcpDoom!.view());
  expect(await state()).toEqual({ view: 'automap', palette: 0 });
  await page.keyboard.press('v');
  expect(await state()).toEqual({ view: 'test-pattern', palette: 0 });
  await page.keyboard.press('v');
  expect(await state()).toEqual({ view: 'palette', palette: 0 });
  await page.keyboard.press('v');
  expect(await state()).toEqual({ view: 'colormap', palette: 0 });
  await page.keyboard.press('v');
  expect(await state()).toEqual({ view: 'projection', palette: 0 });
  await page.keyboard.press('v');
  expect(await state()).toEqual({ view: '3d', palette: 0 });
  await page.keyboard.press('v');
  expect(await state()).toEqual({ view: 'textures', palette: 0 });
  await page.keyboard.press('v');
  expect(await state()).toEqual({ view: 'sprites', palette: 0 });
  await page.keyboard.press('v');
  expect(await state()).toEqual({ view: 'automap', palette: 0 });
  await page.keyboard.press(']');
  await page.keyboard.press(']');
  expect(await state()).toEqual({ view: 'automap', palette: 2 });
  await page.keyboard.press('[');
  await page.keyboard.press('[');
  await page.keyboard.press('[');
  expect(await state()).toEqual({ view: 'automap', palette: 13 });
  await expect(page.locator('#status')).toContainText('palette 13');
});

test.describe('with freedoom2.wad', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  test('shows the real PLAYPAL in the swatch, and tints it by switching palette', async ({ page }) => {
    await openShell(page, '?view=palette');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(PALETTE_SWATCH_HASH);
    expect(await canvasPixel(page, ...swatchCell(0))).toEqual([0, 0, 0, 255]); // black
    expect(await canvasPixel(page, ...swatchCell(4))).toEqual([255, 255, 255, 255]); // white
    expect(await canvasPixel(page, ...swatchCell(0xb0))).toEqual([255, 0, 0, 255]); // pure red
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/12-palette-swatch.png', style: HIDE_OVERLAYS });

    // Radiation suit: every colour shifts green, but not one index changes.
    await page.evaluate((n) => window.__mcpDoom!.setPalette(n), RADIATIONPAL);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(PALETTE_SWATCH_HASH);
    expect(await canvasPixel(page, ...swatchCell(4))).toEqual([223, 255, 223, 255]);

    // A mid-strength damage flash, for the notes.
    await page.evaluate((n) => window.__mcpDoom!.setPalette(n), STARTREDPALS + 3);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/12-palette-damage.png', style: HIDE_OVERLAYS });
  });

  test('shows the real COLORMAP as a 34-row grid', async ({ page }) => {
    await openShell(page, '?view=colormap');

    // What core draws from the same lump, computed here in Node: the shell must match it exactly.
    const bytes = readFileSync(FREEDOOM2);
    const wad = Wad.fromBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const expected = new Framebuffer();
    drawColormapGrid(expected, loadColormap(wad.getLump('COLORMAP')));
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash());

    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/12-colormap-grid.png', style: HIDE_OVERLAYS });
  });
});
