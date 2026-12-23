import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG90 } from '../src/core/math/angle';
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

/**
 * In the small room south of MAP01's lift (sector 114), facing north at it,
 * 10 units short of the walk-over line across the room (949, WR 120 at
 * y = 488).
 */
const SPOT = { x: 1088, y: 478, angle: ANG90 };
/** Tics forward is held: enough to cross the line (on tic 4) and drift towards the lift. */
const WALK = 6;
/** Tics at which the browser's frame is checked against core's: up, going down, down, waiting, coming up, back up. */
const CHECKS = [0, 12, 22, 100, 135, 150];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('walking onto MAP01’s lift', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same tics in Node: forward held for WALK tics, then nothing. The frame hash and lift floor at each check. */
  function simulate(): { hashes: number[]; floors: number[]; ys: number[] } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    placePlayer(level, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle); // what setPlayer does
    const lift = level.sectors[114]!;
    const builder = new TicCmdBuilder();
    const hashes: number[] = [];
    const floors: number[] = [];
    const ys: number[] = [];
    for (let tic = 0; tic <= CHECKS.at(-1)!; tic++) {
      if (CHECKS.includes(tic)) {
        const fb = new Framebuffer();
        fb.clear(STATUS_BAR_COLOR);
        renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
        hashes.push(fb.hash());
        floors.push(lift.floorheight / FRACUNIT);
        ys.push(Math.round(game.player!.mo.y / FRACUNIT));
      }
      game.tick(builder.build({ ...noKeys(), forward: tic < WALK }));
    }
    return { hashes, floors, ys };
  }

  async function openAtSpot(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), SPOT);
  }

  test('core: the lift drops 8 units a tic to the room’s floor, waits, and comes back up', () => {
    const { hashes, floors, ys } = simulate();
    console.log(CHECKS.map((tic, i) => `tic ${String(tic).padStart(3)}  player y ${ys[i]}  lift floor ${floors[i]}`).join('\n'));
    // Started on tic 4 (counting from 0): down 8 a tic on 4–20, arrived on 21,
    // waiting 22–126, up on 127–143, done on 144. So 8 moves in by tic 12, and
    // 8 back up by tic 135.
    expect(floors).toEqual([72, 8, -64, -64, 0, 72]);
    expect(new Set(hashes.slice(0, 3)).size).toBe(3); // up, going down and down all look different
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
      if (tic === 0 || tic === 22) {
        const what = tic === 0 ? 'up' : 'down';
        await page.locator('canvas').screenshot({ path: `docs/lessons/img/38a-lift-${what}.png`, style: HIDE_OVERLAYS });
      }
    }
  });
});
