import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLevel } from '../src/core/map/Level';
import { ANG45, ANG90 } from '../src/core/math/angle';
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

/** A MAP01 courtyard by the stairs, facing north-east: the sky over the walls. */
const COURTYARD: Spot = { name: 'courtyard', at: { x: 840, y: -840, angle: ANG45 } };
const SPOTS: Spot[] = [
  COURTYARD,
  // The same place turned 45° left: the clouds slide right by 128 sky columns.
  { name: 'turned', at: { ...COURTYARD.at, angle: ANG90 } },
  // 34 units forward, down into a pit 144 units deep: the walls tower over you, the sky stays put.
  { name: 'stepped', at: { ...COURTYARD.at, x: 864, y: -816 } },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the sky on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  // The shell's things (Lesson 30).
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same view in Node: the frame the shell must show. */
  function simulate(at: Spot['at']): Framebuffer {
    const level = loadLevel(wad!, 'MAP01');
    const player = { x: at.x * FRACUNIT, y: at.y * FRACUNIT, angle: at.angle };
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.renderFrame(withMapThings(level, sk_medium, player), view, fb);
    return fb;
  }

  /** Opens the shell paused on the 3D view, standing at `at`. */
  async function goTo(page: Page, at: Spot['at']): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), at);
  }

  for (const spot of SPOTS) {
    test(`${spot.name}: the shell draws the same sky as core`, async ({ page }) => {
      await goTo(page, spot.at);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(spot.at).hash());
    });
  }

  test('core: stepping leaves every pixel that is sky in both views alone; turning moves them', () => {
    /** The frame, and which of its pixels are the sky plane's. */
    const skyOf = (at: Spot['at']) => {
      const fb = simulate(at);
      const sky = new Set<number>();
      for (const pl of renderer!.visplanes.planes()) {
        if (pl.picnum !== 'F_SKY1') continue;
        for (let x = pl.minx; x <= pl.maxx; x++) for (let y = pl.top[x]!; y <= pl.bottom[x]! && pl.top[x] !== 0xff; y++) sky.add(y * 320 + x);
      }
      return { fb, sky };
    };
    const [here, turned, stepped] = SPOTS.map((s) => skyOf(s.at));
    const shared = (a: typeof here, b: typeof here) => [...a!.sky].filter((i) => b!.sky.has(i));
    const step = shared(here, stepped);
    expect(step.length).toBeGreaterThan(2000); // the step drops the eye 144 units, so the walls move a lot
    expect(step.filter((i) => stepped!.fb.pixels[i] !== here!.fb.pixels[i])).toEqual([]);
    const turn = shared(here, turned);
    expect(turn.filter((i) => turned!.fb.pixels[i] !== here!.fb.pixels[i]).length).toBeGreaterThan(turn.length / 2);
  });
});
