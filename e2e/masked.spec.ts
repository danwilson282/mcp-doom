import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLevel } from '../src/core/map/Level';
import { FRACUNIT } from '../src/core/math/fixed';
import { pointInSubsector } from '../src/core/render/bsp';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { VIEWHEIGHT } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { Wad } from '../src/core/wad/Wad';
import { sk_medium } from '../src/core/game/skill';
import { withMapThings } from '../test/helpers/spawnThings';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Where the player stands (whole map units) and faces (BAM), and how many things and see-through walls the frame draws. */
interface Spot {
  name: string;
  at: { x: number; y: number; angle: number };
  vissprites: number;
  maskedsegs: number;
}

const ANG90 = 0x40000000;

// Counts are at skill 3 (Hurt me plenty), single player, since Lesson 35a;
// Lesson 31 had every skill's things (29, 55, 17, 31).
const SPOTS: Spot[] = [
  // Barrels ahead; the soldier behind the pillar is hidden, and those behind the barrier show from the waist up.
  { name: 'sprites-barrels', at: { x: 780, y: 60, angle: 0 }, vissprites: 23, maskedsegs: 0 },
  // The big room's doorway: the wall on the right no longer shows the things beyond it.
  { name: 'sprites-room', at: { x: 560, y: 80, angle: 0 }, vissprites: 39, maskedsegs: 0 },
  // The start: Lesson 31 projected 17 things, 13 behind walls; at skill 3 (Lesson 35a) 6 are spawned in view.
  { name: 'sprites-start', at: { x: -192, y: -192, angle: 0 }, vissprites: 6, maskedsegs: 0 },
  // Facing north at the railing round the courtyard: the room and a zombie seen between its bars.
  { name: 'masked-railing', at: { x: 1088, y: 800, angle: ANG90 }, vissprites: 23, maskedsegs: 3 },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('sprite clipping and masked mid-textures on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same view in Node: the frame the shell must show, and what it drew. */
  function simulate(at: Spot['at']): { hash: number; vissprites: number; maskedsegs: number } {
    const level = loadLevel(wad!, 'MAP01');
    const player = { x: at.x * FRACUNIT, y: at.y * FRACUNIT, angle: at.angle };
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    const { vissprites, maskedsegs } = renderer!.renderFrame(withMapThings(level, sk_medium, player), view, fb);
    return { hash: fb.hash(), vissprites, maskedsegs };
  }

  /** Opens the shell paused on the 3D view, standing at `at`. */
  async function goTo(page: Page, at: Spot['at']): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), at);
  }

  for (const spot of SPOTS) {
    test(`${spot.name}: the shell clips and draws the same as core`, async ({ page }) => {
      await goTo(page, spot.at);
      const expected = simulate(spot.at);
      expect([expected.vissprites, expected.maskedsegs]).toEqual([spot.vissprites, spot.maskedsegs]);
      const stats = await page.evaluate(() => window.__mcpDoom!.frameStats());
      expect([stats?.vissprites, stats?.maskedsegs]).toEqual([spot.vissprites, spot.maskedsegs]);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
      // Lesson 31's screenshots (docs/lessons/img/31-*.png) show every skill's
      // things; since Lesson 35a the shell spawns skill 3's only, so they're
      // no longer re-saved.
    });
  }
});
