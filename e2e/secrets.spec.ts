import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Spots in two of MAP01's three secret sectors (special 9): 130 and 175. */
const SECRETS = [
  { x: 1087, y: 472 },
  { x: 472, y: -1352 },
];

test.describe('MAP01’s secrets in the tic overlay', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  test('walking into a secret counts it, once, in the world and in the overlay', async ({ page }) => {
    await page.goto('/?paused=1&hud=0&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    const overlay = page.locator('#tics');

    expect(await page.evaluate(() => window.__mcpDoom!.world())).toMatchObject({ totalsecret: 3, secretcount: 0 });
    await expect(overlay).toContainText('secrets   0/3');

    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, 0), SECRETS[0]!);
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    expect(await page.evaluate(() => window.__mcpDoom!.world()?.secretcount)).toBe(1);
    await expect(overlay).toContainText('secrets   1/3');

    // Standing in it longer, or coming back, counts nothing more.
    await page.evaluate(() => window.__mcpDoom!.runTics(10));
    expect(await page.evaluate(() => window.__mcpDoom!.world()?.secretcount)).toBe(1);

    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, 0), SECRETS[1]!);
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    await expect(overlay).toContainText('secrets   2/3');
  });
});
