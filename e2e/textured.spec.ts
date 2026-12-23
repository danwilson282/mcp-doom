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
import { Renderer } from '../src/core/render/Renderer';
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
  { name: 'start', at: null },
  // A closed door: its texture hangs up from the floor-level "ceiling".
  { name: 'door', at: { x: 500, y: -160, angle: 0 } },
  // Lesson 22's staircase, from its foot looking back up it (west): each
  // riser starts at the top of its texture.
  { name: 'stairs', at: { x: 400, y: -128, angle: ANG180 } },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('textured walls on MAP01', () => {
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

  /** The same view in Node: the frame the shell must show. */
  function simulate(spot: Spot): number {
    const level = loadLevel(wad!, 'MAP01');
    const player = spot.at
      ? { x: spot.at.x * FRACUNIT, y: spot.at.y * FRACUNIT, angle: spot.at.angle }
      : playerStart(level);
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer.renderFrame(withMapThings(level, sk_medium, player), view, fb);
    return fb.hash();
  }

  /** Opens the shell paused on the 3D view, standing at the spot. */
  async function goTo(page: Page, spot: Spot): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    if (spot.at) await page.evaluate((at) => window.__mcpDoom!.setPlayer(at.x, at.y, at.angle), spot.at);
  }

  for (const spot of SPOTS) {
    test(`${spot.name}: the shell draws the same textured (and lit) frame as core`, async ({ page }) => {
      await goTo(page, spot);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(spot));
      // Lesson 24's screenshots stay as they were taken: full bright.
    });
  }

  test('textures change the frame: the start view differs from the flat-coloured one', () => {
    const level = loadLevel(wad!, 'MAP01');
    const start = playerStart(level);
    const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);
    const flat = new Framebuffer();
    new Renderer().renderFrame(level, view, flat);
    const textured = new Framebuffer();
    renderer.renderFrame(level, view, textured);
    expect(textured.hash()).not.toBe(flat.hash());
  });
});
