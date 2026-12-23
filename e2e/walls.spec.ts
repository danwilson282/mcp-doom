import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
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
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** How long to hold the turn-left key: the same third of a turn as Lessons 17 and 18. */
const TURN_TICS = 14;

test.use({ viewport: { width: 1600, height: 1200 } });

// Lesson 19's screenshots (docs/lessons/img/19-walls-*.png) show the walls
// before occlusion, with overdraw. Since Lesson 20 the renderer occludes,
// so this spec no longer re-saves them; it still checks shell = core.
test.describe('the first walls on MAP01', () => {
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

  /** The same game in Node: turn left for `turnTics`, then the frame the shell must show. */
  function simulate(turnTics: number): number {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core.
    game.pics = initPicAnimation(renderer.textures, renderer.flats);
    renderer.translation = game.pics.translation;
    game.loadLevel(level); // spawns the player and the map's things (Lesson 35a)
    const builder = new TicCmdBuilder();
    const keys = { ...noKeys(), turnLeft: true };
    for (let i = 0; i < turnTics; i++) game.tick(builder.build(keys));
    const player = game.player!.mo;
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer.renderFrame(level, view, fb);
    return fb.hash();
  }

  /** Opens the shell paused on the 3D view, turning left for `turnTics` first. */
  async function play(page: Page, turnTics: number): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    if (turnTics > 0) {
      await page.keyboard.down('ArrowLeft');
      await page.evaluate((t) => window.__mcpDoom!.runTics(t), turnTics);
      await page.keyboard.up('ArrowLeft');
    }
  }

  test('at the start: the shell draws the same walls as core', async ({ page }) => {
    await play(page, 0);
    expect(await page.evaluate(() => window.__mcpDoom!.view().view)).toBe('3d');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(0));
  });

  test('after turning left on the spot: the bands have moved, and still match core', async ({ page }) => {
    await play(page, TURN_TICS);
    const hash = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    expect(hash).toBe(simulate(TURN_TICS));
    expect(hash).not.toBe(simulate(0));
  });
});
