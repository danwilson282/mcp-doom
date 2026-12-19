import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLevel } from '../src/core/map/Level';
import { Framebuffer } from '../src/core/render/Framebuffer';
import {
  type AutomapView,
  createAutomapView,
  drawAutomap,
  F_PANINC,
  M_ZOOMIN,
  panAutomap,
  zoomAutomap,
  zoomOutFull,
} from '../src/core/ui/automap';
import { listMaps } from '../src/core/wad/namespaces';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

async function openShell(page: Page, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
}

const hash = (page: Page): Promise<number> => page.evaluate(() => window.__mcpDoom!.framebufferHash());

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

test.use({ viewport: { width: 1600, height: 1200 } });

test('without a WAD the automap view is blank and the map selector is empty', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await openShell(page, '?wad=none.wad');
  expect(await page.evaluate(() => window.__mcpDoom!.view().view)).toBe('automap');
  expect(await page.evaluate(() => window.__mcpDoom!.map())).toBeNull();
  await expect(page.locator('#map option')).toHaveCount(0);
  await page.keyboard.press('ArrowRight'); // no level: keys do nothing, and don't throw
  expect(errors).toEqual([]);
});

test.describe('with freedoom2.wad', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  // What core draws for the same map and view, computed here in Node.
  const bytes = hasFreedoom2 ? readFileSync(FREEDOOM2) : Buffer.alloc(0);
  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(bytes).buffer) : null;
  function expectedHash(map: string, steer: (view: AutomapView) => void = () => {}): number {
    const level = loadLevel(wad!, map);
    const view = createAutomapView(level, 320, 200);
    steer(view);
    const fb = new Framebuffer();
    drawAutomap(fb, level, view);
    return fb.hash();
  }

  test('opens on MAP01’s automap, exactly as core draws it', async ({ page }) => {
    await openShell(page);
    expect(await page.evaluate(() => window.__mcpDoom!.map())).toBe('MAP01');
    expect(await page.evaluate(() => window.__mcpDoom!.view().view)).toBe('automap');
    expect(await hash(page)).toBe(expectedHash('MAP01'));
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/13-automap-map01.png', style: HIDE_OVERLAYS });
  });

  test('pans and zooms one tic per key press', async ({ page }) => {
    await openShell(page);
    await page.keyboard.press('0');
    expect(await hash(page)).toBe(expectedHash('MAP01', zoomOutFull));
    await page.locator('canvas').screenshot({
      path: 'docs/lessons/img/13-automap-map01-full.png',
      style: HIDE_OVERLAYS,
    });

    for (let i = 0; i < 10; i++) await page.keyboard.press('=');
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
    await page.keyboard.press('-');
    expect(await hash(page)).toBe(
      expectedHash('MAP01', (view) => {
        zoomOutFull(view);
        for (let i = 0; i < 10; i++) zoomAutomap(view, M_ZOOMIN);
        for (let i = 0; i < 5; i++) panAutomap(view, F_PANINC, 0);
        for (let i = 0; i < 3; i++) panAutomap(view, 0, F_PANINC);
        zoomAutomap(view, 64250); // M_ZOOMOUT
      }),
    );
  });

  test('switches maps from the selector and from ?map=', async ({ page }) => {
    await openShell(page);
    await page.locator('#map').selectOption('MAP07');
    expect(await page.evaluate(() => window.__mcpDoom!.map())).toBe('MAP07');
    expect(await hash(page)).toBe(expectedHash('MAP07'));
    await expect(page.locator('#status')).toContainText('MAP07');

    await openShell(page, '?map=MAP12');
    expect(await page.evaluate(() => window.__mcpDoom!.map())).toBe('MAP12');
    expect(await hash(page)).toBe(expectedHash('MAP12'));
  });

  test('can browse every map in the WAD', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await openShell(page);
    const maps = listMaps(wad!);
    await expect(page.locator('#map option')).toHaveText(maps);
    for (const map of maps) {
      await page.evaluate((name) => window.__mcpDoom!.loadMap(name), map);
      expect(await hash(page)).toBe(expectedHash(map));
    }
    expect(errors).toEqual([]);
  });
});
