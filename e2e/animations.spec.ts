import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game } from '../src/core/game';
import { emptyTicCmd } from '../src/core/game/ticcmd';
import { loadLevel } from '../src/core/map/Level';
import { ANG90, ANG180 } from '../src/core/math/angle';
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
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** Where to stand: facing MAP01's U of scrolling waterfalls (lines 103–105), and across its water (sector 47). */
const SPOTS = {
  waterfall: { x: 352, y: -10, angle: ANG90 },
  water: { x: 860, y: -600, angle: ANG180 },
} as const;
/**
 * Tics run before each check. After 1 tic (leveltime 0) every run shows its
 * first step; after 9 (leveltime 8) the next, and the scrolling walls have
 * slid 8 units further.
 */
const CHECKS = [1, 9];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('animated pictures on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const textures = wad ? loadTextures(wad) : null;
  const flats = wad ? loadFlats(wad) : null;
  const renderer = wad ? new Renderer(undefined, textures, loadColormap(wad.getLump('COLORMAP')), flats) : null;
  if (renderer && textures) renderer.skytexture = skyTextureNum(textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /**
   * The same tics in Node, standing still at `spot`: the frame hash at each
   * check. Without `animate`, no pictures animate (the walls still scroll).
   */
  function simulate(spot: (typeof SPOTS)[keyof typeof SPOTS], animate = true): number[] {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.pics = animate ? initPicAnimation(textures, flats) : null; // what the shell does when the WAD loads
    renderer!.translation = game.pics?.translation ?? null;
    game.loadLevel(level);
    placePlayer(level, game.player!, spot.x * FRACUNIT, spot.y * FRACUNIT, spot.angle); // what setPlayer does
    const hashes: number[] = [];
    for (let tic = 1; tic <= CHECKS.at(-1)!; tic++) {
      game.tick(emptyTicCmd());
      if (CHECKS.includes(tic)) {
        const fb = new Framebuffer();
        fb.clear(STATUS_BAR_COLOR);
        renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
        hashes.push(fb.hash());
      }
    }
    return hashes;
  }

  async function openAt(page: Page, spot: (typeof SPOTS)[keyof typeof SPOTS]): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), spot);
  }

  test('core: the animated pictures change the view (the monsters idling aside)', () => {
    for (const [name, spot] of Object.entries(SPOTS)) {
      const hashes = simulate(spot);
      const still = simulate(spot, false);
      const row = (h: number[]) => CHECKS.map((tic, i) => `tic ${tic}: ${h[i]}`).join('  ');
      console.log(`${name}\n  animated  ${row(hashes)}\n  still     ${row(still)}`);
      expect(hashes[1]).not.toBe(still[1]);
    }
  });

  for (const [name, spot] of Object.entries(SPOTS)) {
    test(`the browser shows core’s frames: ${name}`, async ({ page }) => {
      const hashes = simulate(spot);
      await openAt(page, spot);
      let at = 0;
      for (const [i, tic] of CHECKS.entries()) {
        await page.evaluate((n) => window.__mcpDoom!.runTics(n), tic - at);
        at = tic;
        expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(hashes[i]);
        await page.locator('canvas').screenshot({ path: `docs/lessons/img/39a-${name}-tic${tic}.png`, style: HIDE_OVERLAYS });
      }
    });
  }
});
