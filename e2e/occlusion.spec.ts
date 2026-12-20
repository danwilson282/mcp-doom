import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { pointInSubsector } from '../src/core/render/bsp';
import { drawClipOverlay, STATUS_BAR_COLOR } from '../src/core/render/debugViews';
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
import { spawnStaticThings } from '../src/core/sim/mapThingSprites';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Where to cut the walk short for the "half-built frame" check. */
const WALK_LIMIT = 20;

test.use({ viewport: { width: 1600, height: 1200 } });

// Lesson 20's screenshots (docs/lessons/img/20-occlusion-*.png) show walls
// as full-height bands. Since Lesson 21 walls have heights, so this spec no
// longer re-saves them; it still checks shell = core.
test.describe('occlusion with solid segs on MAP01', () => {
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

  /** The same frame in Node, at the MAP01 start, with the overlay: its hash and stats. */
  function simulate(maxSubsectors?: number): { hash: number; stats: FrameStats } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const player = game.player!;
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    const stats = renderer.renderFrame(level, view, fb, maxSubsectors === undefined ? {} : { maxSubsectors }, spawnStaticThings(level));
    const totals = { subsectors: level.subsectors.length, segs: level.segs.length };
    drawClipOverlay(fb, renderer.tables.viewheight, stats, totals, renderer.solidsegs, maxSubsectors);
    return { hash: fb.hash(), stats };
  }

  /** Opens the shell paused on the 3D view at the MAP01 start, with the clip overlay on. */
  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(() => window.__mcpDoom!.setClipOverlay(true));
  }

  test('no overdraw, and the walk stops when the screen is full', async ({ page }) => {
    await open(page);
    const expected = simulate();
    const stats = await page.evaluate(() => window.__mcpDoom!.frameStats());
    expect(stats).toEqual(expected.stats);
    expect(stats).toMatchObject({ full: true, columns: 320, subsectors: 56 }); // Lesson 19: 518 and 6013; Lesson 20: 94 (closed doors weren't solid yet)
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
  });

  test('cut short after 20 subsectors: only the nearest walls, the rest still open', async ({ page }) => {
    await open(page);
    await page.evaluate((n) => window.__mcpDoom!.setWalkLimit(n), WALK_LIMIT);
    const expected = simulate(WALK_LIMIT);
    const stats = await page.evaluate(() => window.__mcpDoom!.frameStats());
    expect(stats).toEqual(expected.stats);
    expect(stats).toMatchObject({ full: false, subsectors: WALK_LIMIT });
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);

    // Back to the whole walk: the same frame as before.
    await page.evaluate(() => window.__mcpDoom!.setWalkLimit(null));
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate().hash);
  });
});
