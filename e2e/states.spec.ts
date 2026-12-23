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
import { Mobj, placePlayer, states } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * South of MAP01's four health bonuses (BON1, pulsing A B C D C B, 6 tics a
 * frame), facing north towards them and two zombiemen (POSS A ↔ B, 10 tics).
 */
const SPOT = { x: 352, y: 16, angle: ANG90 };
/** The things in view: four health bonuses (MT_MISC2) and two zombiemen (MT_POSSESSED), in map units. */
const WATCHED = [[248, 112], [248, 176], [456, 176], [456, 112], [352, 224], [416, 176]];
/** Tics at which the browser's frame is checked against core's. */
const CHECKS = [0, 6, 12, 20, 35];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('things animate through their states on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same tics in Node, standing still: the frame hash at each check, and each watched thing's state and tics left. */
  function simulate(): { hashes: number[]; pictures: string[][] } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    placePlayer(level, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle); // what setPlayer does
    const watched = [...game.world!.thinkers].filter(
      (t): t is Mobj => t instanceof Mobj && WATCHED.some(([x, y]) => t.x === x * FRACUNIT && t.y === y * FRACUNIT),
    );
    const builder = new TicCmdBuilder();
    const hashes: number[] = [];
    const pictures: string[][] = [];
    for (let tic = 0; tic <= CHECKS.at(-1)!; tic++) {
      if (CHECKS.includes(tic)) {
        const fb = new Framebuffer();
        fb.clear(STATUS_BAR_COLOR);
        renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
        hashes.push(fb.hash());
        pictures.push(watched.map((mo) => `${states[mo.state]!.name}:${mo.tics}`));
      }
      game.tick(builder.build(noKeys()));
    }
    return { hashes, pictures };
  }

  async function openAtSpot(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), SPOT);
  }

  test('core: the bonuses pulse and the zombiemen shuffle, each from its own random start', () => {
    const { hashes, pictures } = simulate();
    console.log(CHECKS.map((tic, i) => `tic ${String(tic).padStart(2)}  ${pictures[i]!.join('  ')}`).join('\n'));
    expect(pictures[0]).toHaveLength(WATCHED.length);
    // Every check shows a different frame: things are moving.
    expect(new Set(hashes).size).toBe(CHECKS.length);
    // Each thing changes state at least once in the second.
    for (let i = 0; i < pictures[0]!.length; i++) {
      expect(new Set(pictures.map((p) => p[i]!.split(':')[0])).size).toBeGreaterThan(1);
    }
  });

  test('the browser shows the same frames as core at each check', async ({ page }) => {
    const { hashes } = simulate();
    await openAtSpot(page);
    let at = 0;
    for (const [i, tic] of CHECKS.entries()) {
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tic - at);
      at = tic;
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(hashes[i]);
      if (tic === 0 || tic === 12) {
        await page.locator('canvas').screenshot({ path: `docs/lessons/img/36-animated-tic${tic}.png`, style: HIDE_OVERLAYS });
      }
    }
  });
});
