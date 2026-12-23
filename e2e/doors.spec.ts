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

/** 40 units east of MAP01's blazing door (special 117, lines 165/167, x = 704..720), facing west at it. */
const SPOT = { x: 760, y: -160, angle: ANG180 };
/** Tics at which the browser's frame is checked against core's: shut, half open, open, waiting, closing, shut. */
const CHECKS = [0, 6, 12, 100, 168, 175];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('using a door on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same tics in Node: use held for the first tic, then nothing. The frame hash and door height at each check. */
  function simulate(): { hashes: number[]; heights: number[] } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    game.tick(new TicCmdBuilder().build(noKeys())); // a tic with no keys first: a new player's use counts as already held (Lesson 47)
    placePlayer(level, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle); // what setPlayer does
    const door = level.lines[165]!.backsector!;
    const builder = new TicCmdBuilder();
    const hashes: number[] = [];
    const heights: number[] = [];
    for (let tic = 0; tic <= CHECKS.at(-1)!; tic++) {
      if (CHECKS.includes(tic)) {
        const fb = new Framebuffer();
        fb.clear(STATUS_BAR_COLOR);
        renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
        hashes.push(fb.hash());
        heights.push((door.ceilingheight - door.floorheight) / FRACUNIT);
      }
      game.tick(builder.build({ ...noKeys(), use: tic === 0 }));
    }
    return { hashes, heights };
  }

  async function openAtSpot(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate(() => window.__mcpDoom!.runTics(1)); // the tic with no keys
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), SPOT);
  }

  test('core: the door opens 8 units a tic, waits, and shuts again', () => {
    const { hashes, heights } = simulate();
    console.log(CHECKS.map((tic, i) => `tic ${String(tic).padStart(3)}  door open ${heights[i]} units`).join('\n'));
    // Up on tics 1–12 (the 12th snaps to the top), waiting 13–162, down from 163.
    expect(heights).toEqual([0, 48, 92, 92, 44, 0]);
    expect(new Set(hashes.slice(0, 3)).size).toBe(3); // shut, half open and open all look different
  });

  test('pressing Space in the browser shows the same frames as core', async ({ page }) => {
    const { hashes } = simulate();
    await openAtSpot(page);
    let at = 0;
    for (const [i, tic] of CHECKS.entries()) {
      if (at === 0 && tic > 0) {
        // The first tic runs with Space held: the press. Then let go.
        await page.keyboard.down('Space');
        await page.evaluate(() => window.__mcpDoom!.runTics(1));
        await page.keyboard.up('Space');
        at = 1;
      }
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tic - at);
      at = tic;
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(hashes[i]);
      if (tic === 0 || tic === 6) {
        const what = tic === 0 ? 'shut' : 'half-open';
        await page.locator('canvas').screenshot({ path: `docs/lessons/img/37-door-${what}.png`, style: HIDE_OVERLAYS });
      }
    }
  });
});
