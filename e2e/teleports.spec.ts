import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG180 } from '../src/core/math/angle';
import { FRACUNIT } from '../src/core/math/fixed';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { placePlayer } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** 32 units east of MAP01's north-east teleport pad (lines 492/553/596/629, WR 97, tag 3), facing west at it. */
const SPOT = { x: 1376, y: 1120, angle: ANG180 };
/** Tics forward is held: the pad’s edge is crossed on tic 9 (counting from 0). */
const WALK = 10;
/**
 * Tics at which the browser's frame is checked against core's: before, just
 * landed (fog in front), frozen, free (the fog still playing), and after the
 * fog's 12 frames of 6 tics have run out.
 */
const CHECKS = [0, 10, 20, 40, 90];
/** The checks screenshotted for the lesson notes. */
const SHOTS: Record<number, string> = { 0: 'before', 10: 'fog', 90: 'after' };

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('walking into MAP01’s teleporter', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same tics in Node: forward held for WALK tics, then nothing. The frame hash and player position at each check. */
  function simulate(): { hashes: number[]; spots: string[] } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    placePlayer(level, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle); // what setPlayer does
    const builder = new TicCmdBuilder();
    const hashes: number[] = [];
    const spots: string[] = [];
    for (let tic = 0; tic <= CHECKS.at(-1)!; tic++) {
      if (CHECKS.includes(tic)) {
        const fb = new Framebuffer();
        fb.clear(STATUS_BAR_COLOR);
        renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
        hashes.push(fb.hash());
        const { x, y, reactiontime } = game.player!.mo;
        spots.push(`(${Math.round(x / FRACUNIT)}, ${Math.round(y / FRACUNIT)}) frozen ${reactiontime}`);
      }
      game.tick(builder.build({ ...noKeys(), forward: tic < WALK }));
    }
    return { hashes, spots };
  }

  async function openAtSpot(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), SPOT);
  }

  test('core: walking onto the pad lands you on the southern pad, frozen for 18 tics', () => {
    const { hashes, spots } = simulate();
    console.log(CHECKS.map((tic, i) => `tic ${String(tic).padStart(2)}  ${spots[i]}`).join('\n'));
    // Landed on the 10th tic (tic 9), so after 10 tics the freeze hasn't started counting yet.
    expect(spots).toEqual(['(1376, 1120) frozen 0', '(544, -608) frozen 18', '(544, -608) frozen 8', '(544, -608) frozen 0', '(544, -608) frozen 0']);
    expect(new Set(hashes).size).toBe(5); // before, the fog animating in front of you, then gone: all different
  });

  test('walking forward in the browser shows the same frames as core', async ({ page }) => {
    const { hashes } = simulate();
    await openAtSpot(page);
    let at = 0;
    for (const [i, tic] of CHECKS.entries()) {
      if (at === 0 && tic > 0) {
        // The first WALK tics run with the up arrow held. Then let go.
        await page.keyboard.down('ArrowUp');
        await page.evaluate((n) => window.__mcpDoom!.runTics(n), WALK);
        await page.keyboard.up('ArrowUp');
        at = WALK;
      }
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tic - at);
      at = tic;
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(hashes[i]);
      const what = SHOTS[tic];
      if (what) await page.locator('canvas').screenshot({ path: `docs/lessons/img/38e-${what}-teleport.png`, style: HIDE_OVERLAYS });
    }
  });
});
