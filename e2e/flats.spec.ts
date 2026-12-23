import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLevel } from '../src/core/map/Level';
import { ANG45 } from '../src/core/math/angle';
import { FRACUNIT } from '../src/core/math/fixed';
import { pointInSubsector } from '../src/core/render/bsp';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { VIEWHEIGHT } from '../src/core/sim';
import { initSprites } from '../src/core/render/sprites';
import { sprnames } from '../src/core/sim/info';
import { Wad } from '../src/core/wad/Wad';
import { sk_medium } from '../src/core/game/skill';
import { withMapThings } from '../test/helpers/spawnThings';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);


/** Where the player stands (whole map units) and faces (BAM). */
interface Spot {
  name: string;
  at: { x: number; y: number; angle: number };
}

const START: Spot = { name: 'start', at: { x: -192, y: -192, angle: 0 } };
const SPOTS: Spot[] = [
  // The MAP01 start: compare with img/25-lighting-start.png and img/26-visplanes-start.png.
  START,
  // The same place, turned 45° left: the floor swings round with the view.
  { name: 'turned', at: { ...START.at, angle: ANG45 } },
  // Lesson 26's busy spot: 80 visplanes, now drawn with their flats.
  { name: 'busy', at: { x: 600, y: 400, angle: (7 * ANG45) >>> 0 } },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('textured floors and ceilings on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  // The shell's sky for MAP01 (Lesson 28).
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  // The shell's things (Lesson 30).
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same view in Node: the frame the shell must show. */
  function simulate(at: Spot['at']): number {
    const level = loadLevel(wad!, 'MAP01');
    const player = { x: at.x * FRACUNIT, y: at.y * FRACUNIT, angle: at.angle };
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.renderFrame(withMapThings(level, sk_medium, player), view, fb);
    return fb.hash();
  }

  /** Opens the shell paused on the 3D view, standing at `at`. */
  async function goTo(page: Page, at: Spot['at']): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), at);
  }

  for (const spot of SPOTS) {
    test(`${spot.name}: the shell draws the same floors and ceilings as core`, async ({ page }) => {
      await goTo(page, spot.at);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(spot.at));
    });
  }

  test('walking a step and turning redraw the floor to match core', async ({ page }) => {
    await goTo(page, START.at);
    const before = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    // Half a flat east, then a whole flat east: the walls move either way,
    // and the floor slides under you to match.
    for (const dx of [32, 64]) {
      const at = { ...START.at, x: START.at.x + dx };
      await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), at);
      const hash = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
      expect(hash).toBe(simulate(at));
      expect(hash).not.toBe(before);
    }
  });
});
