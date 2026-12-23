import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLevel } from '../src/core/map/Level';
import { ANG90, ANG180 } from '../src/core/math/angle';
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
  /** The light level of the sector the player stands in. */
  light: number;
}

/** The fixed MAP01 views this lesson checks and photographs. */
const SPOTS: Spot[] = [
  // The MAP01 start, light 144: compare with Lesson 24's full-bright shot.
  { name: 'start', at: { x: -192, y: -192, angle: 0 }, light: 144 },
  // Sector 38, light 255: full bright, near and far.
  { name: 'bright', at: { x: 1000, y: -192, angle: 0 }, light: 255 },
  // Sector 8, light 112: the dim room east of the start, looking south.
  { name: 'dark', at: { x: 16, y: -32, angle: (ANG180 + ANG90) >>> 0 }, light: 112 },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('lit walls on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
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

  /** The same view in Node, lit or full bright: the frame the shell must show. */
  function simulate(spot: Spot, lit = true): number {
    const level = loadLevel(wad!, 'MAP01');
    const player = { x: spot.at.x * FRACUNIT, y: spot.at.y * FRACUNIT, angle: spot.at.angle };
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    const r = new Renderer(renderer.tables, renderer.textures, lit ? renderer.colormaps : null, renderer.flats);
    r.skytexture = renderer.skytexture;
    r.sprites = renderer.sprites;
    r.renderFrame(withMapThings(level, sk_medium, player), view, fb);
    return fb.hash();
  }

  /** Opens the shell paused on the 3D view, standing at the spot. */
  async function goTo(page: Page, spot: Spot): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((at) => window.__mcpDoom!.setPlayer(at.x, at.y, at.angle), spot.at);
  }

  test('the spots stand in a bright and a dark sector', () => {
    const level = loadLevel(wad!, 'MAP01');
    for (const spot of SPOTS) {
      const sector = pointInSubsector(level, spot.at.x * FRACUNIT, spot.at.y * FRACUNIT).sector;
      expect([spot.name, sector.lightlevel]).toEqual([spot.name, spot.light]);
    }
  });

  for (const spot of SPOTS) {
    test(`${spot.name}: the shell draws the same lit frame as core`, async ({ page }) => {
      await goTo(page, spot);
      const hash = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
      expect(hash).toBe(simulate(spot));
      // Lesson 25's screenshots stay as they were taken: no floors or ceilings.
    });
  }

  test('lighting changes the frame: each spot differs from its full-bright render', () => {
    for (const spot of SPOTS) expect([spot.name, simulate(spot)]).not.toEqual([spot.name, simulate(spot, false)]);
  });
});
