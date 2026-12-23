import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLevel } from '../src/core/map/Level';
import { ANG45 } from '../src/core/math/angle';
import { FRACUNIT } from '../src/core/math/fixed';
import { pointInSubsector } from '../src/core/render/bsp';
import { drawPlaneOverlay, STATUS_BAR_COLOR } from '../src/core/render/debugViews';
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
  /** Visplanes the view uses. */
  visplanes: number;
}

const SPOTS: Spot[] = [
  // The MAP01 start: compare with Lesson 25's img/25-lighting-start.png.
  { name: 'start', at: { x: -192, y: -192, angle: 0 }, visplanes: 44 },
  // Sector 39, facing south-east: the busiest of the views we tried, 80 planes.
  { name: 'busy', at: { x: 600, y: 400, angle: (7 * ANG45) >>> 0 }, visplanes: 80 },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('visplanes on MAP01', () => {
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

  /** The same view in Node, planes filled and the overlay drawn: the frame the shell must show. */
  function simulate(spot: Spot) {
    const level = loadLevel(wad!, 'MAP01');
    const player = { x: spot.at.x * FRACUNIT, y: spot.at.y * FRACUNIT, angle: spot.at.angle };
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    const stats = renderer.renderFrame(withMapThings(level, sk_medium, player), view, fb, { visplanes: true });
    drawPlaneOverlay(fb, renderer.tables.viewheight, stats);
    return { hash: fb.hash(), stats };
  }

  /** Opens the shell paused on the 3D view, standing at the spot. */
  async function goTo(page: Page, spot: Spot, query = ''): Promise<void> {
    await page.goto(`/?paused=1&hud=0&view=3d&weapon=0${query}`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((at) => window.__mcpDoom!.setPlayer(at.x, at.y, at.angle), spot.at);
  }

  for (const spot of SPOTS) {
    test(`${spot.name}: the shell fills the same visplanes as core`, async ({ page }) => {
      await goTo(page, spot);
      await page.evaluate(() => window.__mcpDoom!.setPlanes(true));
      const { hash, stats } = simulate(spot);
      expect(stats.visplanes).toBe(spot.visplanes);
      expect(await page.evaluate(() => window.__mcpDoom!.frameStats()?.visplanes)).toBe(spot.visplanes);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(hash);
    });
  }

  test('L toggles the fill, and ?planes=1 starts with it on', async ({ page }) => {
    const spot = SPOTS[0]!;
    await goTo(page, spot);
    const off = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    await page.keyboard.press('KeyL');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(spot).hash);
    await page.keyboard.press('KeyL');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(off);

    await goTo(page, spot, '&planes=1');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(spot).hash);
  });
});
