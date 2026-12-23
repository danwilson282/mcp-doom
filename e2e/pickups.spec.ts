import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ANG180 } from '../src/core/math/angle';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * East of the first two of MAP01's row of armour bonuses (at (-192, -928) and
 * (-192, -960), in the strip south-west of the start), facing west at them.
 */
const SPOT = { x: -120, y: -928, angle: ANG180 };
/** Tics forward is held. Coasting on, the box reaches both bonuses on tic 11 (counting from 0). */
const WALK = 8;
const TOUCHED = 12;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('picking up MAP01’s armour bonuses', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  test('walking into two at once: both counted, the overlay updated, the screen flashed gold', async ({ page }) => {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), SPOT);
    const overlay = page.locator('#tics');

    expect(await page.evaluate(() => window.__mcpDoom!.stats())).toMatchObject({ health: 100, armorpoints: 0, itemcount: 0 });
    await expect(overlay).toContainText('health    100   armour 0   items 0/32');

    await page.keyboard.down('ArrowUp');
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), WALK);
    await page.keyboard.up('ArrowUp');
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), TOUCHED - WALK);

    // Two bonuses: +2 armour (green), 2 items, 2 × BONUSADD of flash, so the second gold palette.
    expect(await page.evaluate(() => window.__mcpDoom!.stats())).toMatchObject({ armorpoints: 2, armortype: 1, itemcount: 2, bonuscount: 12 });
    expect(await page.evaluate(() => window.__mcpDoom!.view().palette)).toBe(11);
    await expect(overlay).toContainText('health    100   armour 2   items 2/32');
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/40a-bonus-flash.png', style: HIDE_OVERLAYS });

    // Four tics on, 8 left: down to the faintest gold the flash shows (10); twelve on, gone.
    await page.evaluate(() => window.__mcpDoom!.runTics(4));
    expect(await page.evaluate(() => window.__mcpDoom!.view().palette)).toBe(10);
    await page.evaluate(() => window.__mcpDoom!.runTics(8));
    expect(await page.evaluate(() => window.__mcpDoom!.view().palette)).toBe(0);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/40a-after-flash.png', style: HIDE_OVERLAYS });
  });
});
