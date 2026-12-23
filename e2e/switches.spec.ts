import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG270 } from '../src/core/math/angle';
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

/** 40 units north of MAP01's computer switch (line 839, S1 103, y = −616), facing south at it. */
const SPOT = { x: 216, y: -576, angle: ANG270 };
/** Tics at which the browser's frame is checked against core's: before the press, just after, and a while later. */
const CHECKS = [0, 1, 40];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('using a switch on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same tics in Node: use held for the first tic, then nothing. The frame hash and the switch's texture at each check. */
  function simulate(): { hashes: number[]; textures: string[] } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    game.tick(new TicCmdBuilder().build(noKeys())); // a tic with no keys first: a new player's use counts as already held (Lesson 47)
    placePlayer(level, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle); // what setPlayer does
    const side = level.sides[level.lines[839]!.sidenum[0]]!;
    const builder = new TicCmdBuilder();
    const hashes: number[] = [];
    const textures: string[] = [];
    for (let tic = 0; tic <= CHECKS.at(-1)!; tic++) {
      if (CHECKS.includes(tic)) {
        const fb = new Framebuffer();
        fb.clear(STATUS_BAR_COLOR);
        renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
        hashes.push(fb.hash());
        textures.push(side.bottomtexture);
      }
      game.tick(builder.build({ ...noKeys(), use: tic === 0 }));
    }
    return { hashes, textures };
  }

  async function openAtSpot(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate(() => window.__mcpDoom!.runTics(1)); // the tic with no keys
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), SPOT);
  }

  test('core: the switch flips from SW2COMP to SW1COMP and stays (S1)', () => {
    const { hashes, textures } = simulate();
    console.log(CHECKS.map((tic, i) => `tic ${String(tic).padStart(2)}  switch ${textures[i]}`).join('\n'));
    expect(textures).toEqual(['SW2COMP', 'SW1COMP', 'SW1COMP']);
    expect(hashes[1]).not.toBe(hashes[0]); // you can see it flip
    // (It doesn't flip back: the textures say so. Since Lesson 39b the frame
    // at tic 40 differs anyway: the pit below, sector 151, glows.)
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
      if (tic === 0 || tic === 1) {
        const what = tic === 0 ? 'before' : 'after';
        await page.locator('canvas').screenshot({ path: `docs/lessons/img/38b-switch-${what}.png`, style: HIDE_OVERLAYS });
      }
    }
  });
});
