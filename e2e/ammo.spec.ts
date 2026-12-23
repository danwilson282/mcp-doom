import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ANG90, ANG180 } from '../src/core/math/angle';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** South of MAP01's two clips at (-80, -816) and (-96, -864), in the strip south-west of the start, facing north at them. */
const CLIPS = { x: -100, y: -910, angle: ANG90 };
/** East of the shotgun at (1536, -160), on the higher floor beside it, facing west. */
const SHOTGUN = { x: 1590, y: -160, angle: ANG180 };

test.describe('picking up MAP01’s ammo and a weapon', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  test.beforeEach(async ({ page }) => {
    await page.goto('/?paused=1&hud=0&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
  });

  /** Holds forward for `walk` tics, then lets go and coasts for `coast` more. */
  async function walk(page: import('@playwright/test').Page, walk: number, coast: number): Promise<void> {
    await page.keyboard.down('ArrowUp');
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), walk);
    await page.keyboard.up('ArrowUp');
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), coast);
  }

  test('a fresh player has a fist, a pistol and 50 bullets, shown in the overlay', async ({ page }) => {
    expect(await page.evaluate(() => window.__mcpDoom!.stats())).toMatchObject({
      ammo: [50, 0, 0, 0],
      maxammo: [200, 50, 300, 50],
      weaponowned: [true, true, false, false, false, false, false, false, false],
    });
    await expect(page.locator('#tics')).toContainText('ammo      bullets 50/200   shells 0/50   cells 0/300   rockets 0/50');
    await expect(page.locator('#tics')).toContainText('weapons   fist pistol');
  });

  test('walking north over the two clips: 10 bullets each', async ({ page }) => {
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), CLIPS);
    // The first is touched within 5 tics, the second after about 16 (forward is let go at 10: it coasts on).
    await walk(page, 10, 0);
    expect(await page.evaluate(() => window.__mcpDoom!.stats()!.ammo)).toEqual([60, 0, 0, 0]);
    await walk(page, 0, 8);
    expect(await page.evaluate(() => window.__mcpDoom!.stats()!.ammo)).toEqual([70, 0, 0, 0]);
    await expect(page.locator('#tics')).toContainText('bullets 70/200');
  });

  test('walking west onto the shotgun: owned, lined up to switch to, and 8 shells with it', async ({ page }) => {
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), SHOTGUN);
    await walk(page, 6, 4);
    expect(await page.evaluate(() => window.__mcpDoom!.stats())).toMatchObject({
      ammo: [50, 8, 0, 0],
      weaponowned: [true, true, true, false, false, false, false, false, false],
      pendingweapon: 2, // wp_shotgun: switching is Lesson 42's
      bonuscount: 4, // touched on the 8th tic: 6, less one a tic since
    });
    await expect(page.locator('#tics')).toContainText('shells 8/50');
    await expect(page.locator('#tics')).toContainText('weapons   fist pistol shotgun');
  });
});
