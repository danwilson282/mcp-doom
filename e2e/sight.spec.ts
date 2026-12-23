import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { FRACUNIT } from '../src/core/math/fixed';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { placePlayer } from '../src/core/sim';
import {
  automapTicker,
  createAutomapView,
  drawAutomap,
  NO_CONTROLS,
  sightLines,
  toggleSightOverlay,
  zoomOutFull,
} from '../src/core/ui/automap';
import { Wad } from '../src/core/wad/Wad';
import type { SightShown } from '../src/platform/browser/debugHook'; // also types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * Near the middle of MAP01, facing east: six of the level's eighteen
 * monsters (medium skill) can see this spot. One tic lets the automap
 * follow the player there; 0 then zooms out round them.
 */
const SPOT = { x: 1040, y: -352, angle: 0 };

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the sight overlay on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;

  /** The same scene in Node: who sees the player, and the whole-map automap with the overlay on. */
  function core(): { sight: SightShown[]; hash: number } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const mo = game.player!.mo;
    placePlayer(level, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle);
    const view = createAutomapView(level, 320, 200);
    game.tick(new TicCmdBuilder().build(noKeys()));
    automapTicker(view, mo, NO_CONTROLS);
    zoomOutFull(view);
    toggleSightOverlay(view);
    const fb = new Framebuffer();
    drawAutomap(fb, level, view, mo);
    const sight = sightLines(level, mo).map(({ monster, sees }) => ({
      type: monster.type,
      x: monster.x / FRACUNIT,
      y: monster.y / FRACUNIT,
      sees,
    }));
    return { sight, hash: fb.hash() };
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&map=MAP01');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
  }

  test('colours every monster by whether it sees the player, exactly as core does', async ({ page }) => {
    const expected = core();
    // Every monster on the level is listed; some see the spot, most don't.
    expect(expected.sight).toHaveLength(18);
    expect(expected.sight.filter((s) => s.sees)).toHaveLength(6);
    console.table(expected.sight);

    await open(page);
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), SPOT);
    await page.evaluate(() => window.__mcpDoom!.setView('automap'));
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.keyboard.press('Digit0'); // the whole map
    await page.keyboard.press('KeyS');

    expect(await page.evaluate(() => window.__mcpDoom!.sight())).toEqual(expected.sight);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/44-sight-overlay.png', style: HIDE_OVERLAYS });

    // S again, or the hook, turns it off.
    await page.evaluate(() => window.__mcpDoom!.setSightOverlay(false));
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).not.toBe(expected.hash);
  });
});
