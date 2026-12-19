import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_PATTERN_HASH } from '../src/core/render/testPattern';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom
import { buildWad } from '../test/helpers/wadBuilder';

/** Opens the shell (optionally with ?wad=…) and waits for its first frame and WAD load. */
async function openShell(page: Page, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
}

/** RGBA of one pixel of the canvas's own 320×200 bitmap (not the scaled CSS box). */
function canvasPixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ([px, py]) => {
      const canvas = document.querySelector('canvas')!;
      return [...canvas.getContext('2d')!.getImageData(px!, py!, 1, 1).data];
    },
    [x, y],
  );
}

test.describe('the framebuffer shell', () => {
  // 1600×1200 is exactly 5× 320×240, so each source pixel is a crisp 5×6 block.
  test.use({ viewport: { width: 1600, height: 1200 } });

  test('shows the test pattern on a 320×200 canvas, scaled crisply to 4:3', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    // No WAD: the pattern's colours are picked for the stand-in 3-3-2 palette, not a PLAYPAL.
    await openShell(page, '?wad=none.wad&view=test-pattern');

    const canvas = page.locator('canvas');
    expect(await canvas.evaluate((c: HTMLCanvasElement) => [c.width, c.height])).toEqual([320, 200]);
    await expect(canvas).toHaveCSS('image-rendering', 'pixelated');
    expect(await canvas.boundingBox()).toMatchObject({ width: 1600, height: 1200 });

    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(TEST_PATTERN_HASH);

    // The blit really reached the canvas: border white, sixth bar red, checkerboard alternates.
    expect(await canvasPixel(page, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(await canvasPixel(page, 8 + 5 * 38 + 1, 50)).toEqual([255, 0, 0, 255]);
    expect(await canvasPixel(page, 160, 170)).not.toEqual(await canvasPixel(page, 161, 170));
    expect(errors).toEqual([]);

    // Hide the overlays: their text depends on which WADs you have.
    await canvas.screenshot({ path: 'docs/lessons/img/11-test-pattern.png', style: '#status, #controls, #tics { visibility: hidden; }' });
  });
});

test('loads a WAD dropped onto the page', async ({ page }) => {
  await openShell(page, '?wad=none.wad');
  await expect(page.locator('#status')).toContainText('drop a WAD');

  const bytes = [...new Uint8Array(buildWad([{ name: 'MAP01' }, { name: 'THINGS' }, { name: 'PLAYPAL', data: [1, 2, 3] }]))];
  await page.evaluate((data) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(data)], 'tiny.wad'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, bytes);

  await expect(page.locator('#status')).toContainText('tiny.wad · PWAD · 3 lumps · 1 map');
  expect(await page.evaluate(() => window.__mcpDoom!.wad())).toEqual({
    name: 'tiny.wad',
    type: 'PWAD',
    lumps: 3,
    maps: ['MAP01'],
  });
});

test('reports a dropped file that is not a WAD instead of crashing', async ({ page }) => {
  await openShell(page, '?wad=none.wad');
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['hello, world'], 'notes.txt'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#status')).toContainText('notes.txt: not a WAD');
  expect(await page.evaluate(() => window.__mcpDoom!.wad())).toBeNull();
});

test('fetches freedoom2.wad from /wads/ by default', async ({ page }) => {
  test.skip(!existsSync(join(import.meta.dirname, '..', 'wads', 'freedoom2.wad')), 'wads/freedoom2.wad not present (see wads/README.md)');
  await openShell(page);
  const wad = await page.evaluate(() => window.__mcpDoom!.wad());
  expect(wad).toMatchObject({ name: 'freedoom2.wad', type: 'IWAD' });
  expect(wad!.maps).toHaveLength(32);
  await expect(page.locator('#status')).toContainText('freedoom2.wad · IWAD');
});
