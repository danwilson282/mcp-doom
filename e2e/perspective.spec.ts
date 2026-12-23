import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { loadColormap } from '../src/core/render/palette';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { initSprites } from '../src/core/render/sprites';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** One scripted step: hold these keys (Playwright names → our game keys) for n tics. */
interface Step {
  keys: [playwright: string, game: keyof GameKeys][];
  tics: number;
}

/** The fixed views this lesson checks and photographs. */
const VIEWS: { name: string; script: Step[] }[] = [
  { name: 'start', script: [] },
  // The same third of a turn as Lessons 17–19.
  { name: 'turned', script: [{ keys: [['ArrowLeft', 'turnLeft']], tics: 14 }] },
  // A few steps forward, then a quarter turn right: down the room's length.
  {
    name: 'walked',
    script: [
      { keys: [['ArrowUp', 'forward']], tics: 12 },
      { keys: [['ArrowRight', 'turnRight']], tics: 10 },
    ],
  },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('wall heights in perspective on MAP01', () => {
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

  /** The same game in Node: play the script, then the frame the shell must show. */
  function simulate(script: Step[]): number {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core.
    game.pics = initPicAnimation(renderer.textures, renderer.flats);
    renderer.translation = game.pics.translation;
    game.loadLevel(level); // spawns the player and the map's things (Lesson 35a)
    const builder = new TicCmdBuilder();
    for (const step of script) {
      const keys = noKeys();
      for (const [, key] of step.keys) keys[key] = true;
      for (let i = 0; i < step.tics; i++) game.tick(builder.build(keys));
    }
    const player = game.player!;
    const view = setupFrame(player.mo, player.viewz);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer.renderFrame(level, view, fb);
    return fb.hash();
  }

  /** Opens the shell paused on the 3D view and plays the script through real key presses. */
  async function play(page: Page, script: Step[]): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    for (const step of script) {
      for (const [key] of step.keys) await page.keyboard.down(key);
      await page.evaluate((t) => window.__mcpDoom!.runTics(t), step.tics);
      for (const [key] of step.keys) await page.keyboard.up(key);
    }
  }

  for (const { name, script } of VIEWS) {
    test(`${name}: the shell draws the same frame as core`, async ({ page }) => {
      await play(page, script);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(script));
      // Lesson 21's screenshots (docs/lessons/img/21-perspective-*.png) show
      // the walls before uppers and lowers; they're no longer re-saved.
    });
  }

  test('the views differ from each other', () => {
    const hashes = VIEWS.map(({ script }) => simulate(script));
    expect(new Set(hashes).size).toBe(VIEWS.length);
  });
});
