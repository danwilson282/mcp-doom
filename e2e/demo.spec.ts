import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDemo, type TicTrace, traceDemo } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { loadTextures } from '../src/core/render/textures';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);
const TITLE_TICS = 35 * 11;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('attract mode', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click();
  }
  const run = (page: Page, tics: number) => page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
  const demo = (page: Page) => page.evaluate(() => window.__mcpDoom!.demo());
  const shoot = (page: Page, what: string) =>
    page.locator('canvas').screenshot({ path: join(import.meta.dirname, '..', 'docs', 'lessons', 'img', `57-${what}.png`), style: '#status, #controls, #tics { visibility: hidden }' });

  test('the title plays DEMO1 to its last tic, the same as in Node; then the credits', async ({ page }) => {
    const wad = Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer);
    const textures = loadTextures(wad);
    const recording = loadDemo(wad, 'DEMO1');
    const rows: TicTrace[] = [];
    for (const { trace } of traceDemo({ maps: listMaps(wad), load: (map) => loadLevel(wad, map), textureheight: (name) => textures.heightOf(name) }, recording)) rows.push(trace);
    const { length } = rows;

    await open(page);
    await run(page, TITLE_TICS);
    expect(await demo(page)).toBeNull();
    let tic = 0;
    for (const until of [1, 1000, length]) {
      await run(page, until - tic);
      tic = until;
      const { x, y, health } = rows[until - 1]!;
      expect(await demo(page)).toEqual({ tic: until, length });
      expect(await page.evaluate(() => window.__mcpDoom!.player()), `tic ${until}`).toMatchObject({ x, y });
      expect(await page.evaluate(() => window.__mcpDoom!.stats()!.health)).toBe(health);
      if (until === 1000) await shoot(page, 'demo-playing');
    }
    expect(await page.evaluate(() => [window.__mcpDoom!.map(), window.__mcpDoom!.view().view])).toEqual(['MAP03', '3d']);
    await shoot(page, 'demo-last-tic');
    await run(page, 1);
    expect(await demo(page)).toBeNull();
    expect(await page.evaluate(() => window.__mcpDoom!.gamestate().gamestate)).toBe('demoscreen');
  });

  test('a key brings up the menu over the demo, and a new game takes over', async ({ page }) => {
    await open(page);
    await run(page, TITLE_TICS + 100);
    await page.keyboard.press('ArrowUp');
    expect(await page.evaluate(() => window.__mcpDoom!.menu())).toMatchObject({ menu: 'main' });
    await run(page, 10);
    expect(await demo(page)).toMatchObject({ tic: 110 });
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await run(page, 5);
    expect(await demo(page)).toBeNull();
    expect(await page.evaluate(() => window.__mcpDoom!.map())).toBe('MAP01');
  });

  test('a click doesn’t take the mouse from somebody watching', async ({ page }) => {
    await open(page);
    await run(page, TITLE_TICS + 100);
    await page.locator('canvas').click();
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.__mcpDoom!.mouseLocked())).toBe(false);
  });
});
