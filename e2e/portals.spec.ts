import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLevel } from '../src/core/map/Level';
import { ANG180 } from '../src/core/math/angle';
import { FRACUNIT } from '../src/core/math/fixed';
import { pointInSubsector } from '../src/core/render/bsp';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { type FrameStats, Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { loadColormap } from '../src/core/render/palette';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { VIEWHEIGHT } from '../src/core/sim';
import { initSprites } from '../src/core/render/sprites';
import { sprnames } from '../src/core/sim/info';
import { Wad } from '../src/core/wad/Wad';
import { sk_medium } from '../src/core/game/skill';
import { playerStart, withMapThings } from '../test/helpers/spawnThings';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Where the player stands (whole map units) and faces (BAM); null: the map's start. */
interface Spot {
  name: string;
  at: { x: number; y: number; angle: number } | null;
}

/** The fixed MAP01 views this lesson checks and photographs. */
const SPOTS: Spot[] = [
  // Lesson 21's start view: the steps and lintels between rooms now drawn.
  { name: 'start', at: null },
  // At the foot of the staircase east of the start, looking back up it
  // (west): five risers, each 16 high, under a lintel where the ceiling
  // drops from 128 to 64.
  { name: 'stairs-up', at: { x: 400, y: -128, angle: ANG180 } },
  // A staircase climbing east (floors −48 → 16), from its foot.
  { name: 'stairs-east', at: { x: 1440, y: -80, angle: 0 } },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('two-sided lines on MAP01: uppers, lowers and windows', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  // The shell draws with the WAD's textures (Lesson 24), so Node does too.
  const renderer = new Renderer(
    undefined,
    wad ? loadTextures(wad) : null,
    wad ? loadColormap(wad.getLump('COLORMAP')) : null,
    wad ? loadFlats(wad) : null,
  );
  // The shell's sky for MAP01 (Lesson 28).
  if (renderer.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  // The shell's things (Lesson 30).
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same view in Node: the frame the shell must show, and its stats. */
  function simulate(spot: Spot): { hash: number; stats: FrameStats } {
    const level = loadLevel(wad!, 'MAP01');
    const player = spot.at
      ? { x: spot.at.x * FRACUNIT, y: spot.at.y * FRACUNIT, angle: spot.at.angle }
      : playerStart(level);
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    const stats = renderer.renderFrame(withMapThings(level, sk_medium, player), view, fb);
    return { hash: fb.hash(), stats };
  }

  /** Opens the shell paused on the 3D view, standing at the spot. */
  async function goTo(page: Page, spot: Spot): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    if (spot.at) await page.evaluate((at) => window.__mcpDoom!.setPlayer(at.x, at.y, at.angle), spot.at);
  }

  for (const spot of SPOTS) {
    test(`${spot.name}: the shell draws the same frame as core`, async ({ page }) => {
      await goTo(page, spot);
      const { hash, stats } = simulate(spot);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(hash);
      expect(await page.evaluate(() => window.__mcpDoom!.frameStats())).toEqual(stats);
      // Lesson 22's screenshots (docs/lessons/img/22-portals-*.png) show
      // flat-coloured walls; since Lesson 24 they're textured, so they're
      // no longer re-saved.
    });
  }

  test('every view draws lowers (steps) and uppers (lintels)', () => {
    for (const spot of SPOTS) {
      const { stats } = simulate(spot);
      expect([spot.name, stats.lowers > 0, stats.uppers > 0, stats.full]).toEqual([spot.name, true, true, true]);
    }
  });
});
