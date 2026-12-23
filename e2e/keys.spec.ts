import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder, type GameKeys } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG180 } from '../src/core/math/angle';
import { FRACUNIT } from '../src/core/math/fixed';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { placePlayer } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** 38 units west of MAP04's blue door (special 26, lines 417/418, x = −32..−16), facing east at it. */
const DOOR = { x: -70, y: 640, angle: 0 };
/** Further back, 168 units from the door, where the screenshots are taken: the doorway in its frame. */
const VIEW = { x: -200, y: 640, angle: 0 };
/** East of the blue keycard at (−524, 948), on the floor below its ledge, facing west: 13 tics of walking reach it. */
const KEY = { x: -440, y: 948, angle: ANG180 };
/** Tics of walking from KEY, and of waiting after the second use (the door takes 46 to open). */
const WALK = 14;
const OPEN = 50;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('MAP04’s blue door and the blue keycard', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP04');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The whole visit in Node: use the shut door, walk over the key, use it again and wait. The frame hash from VIEW after each use. */
  function simulate(): { shut: number; open: number } {
    const level = loadLevel(wad!, 'MAP04');
    const game = new Game();
    game.loadLevel(level);
    const player = game.player!;
    const builder = new TicCmdBuilder();
    const tic = (keys: Partial<GameKeys> = {}) => game.tick(builder.build({ ...noKeys(), ...keys }));
    const hash = () => {
      const fb = new Framebuffer();
      fb.clear(STATUS_BAR_COLOR);
      renderer!.renderFrame(level, setupFrame(player.mo, player.viewz), fb);
      return fb.hash();
    };
    const place = (s: typeof DOOR) => placePlayer(level, player, s.x * FRACUNIT, s.y * FRACUNIT, s.angle); // what setPlayer does

    tic(); // a tic with no keys first: a new player's use counts as already held (Lesson 47)
    place(DOOR);
    tic({ use: true });
    tic();
    place(VIEW);
    const shut = hash();
    place(KEY);
    for (let i = 0; i < WALK; i++) tic({ forward: true });
    place(DOOR);
    tic({ use: true });
    for (let i = 0; i < OPEN; i++) tic();
    place(VIEW);
    return { shut, open: hash() };
  }

  async function runTics(page: Page, n: number): Promise<void> {
    await page.evaluate((k) => window.__mcpDoom!.runTics(k), n);
  }

  /** One tic with `key` held, as a press. */
  async function press(page: Page, key: string): Promise<void> {
    await page.keyboard.down(key);
    await runTics(page, 1);
    await page.keyboard.up(key);
  }

  test('refused without the key, open with it: the same frames as core', async ({ page }) => {
    const { shut, open } = simulate();
    await page.goto('/?paused=1&view=3d&weapon=0&map=MAP04');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await expect(page.locator('#tics')).toContainText('keys      none');

    await runTics(page, 1); // the tic with no keys
    // Use the door with no key: it stays shut, and the player is told why.
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), DOOR);
    await press(page, 'Space');
    await runTics(page, 1);
    expect(await page.evaluate(() => window.__mcpDoom!.stats()!.message)).toBe('You need a blue key to open this door');
    await expect(page.locator('#tics')).toContainText('message   You need a blue key to open this door');
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), VIEW);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(shut);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/40c-blue-door-shut.png', style: HIDE_OVERLAYS });

    // Walk west up onto the keycard's ledge.
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), KEY);
    await page.keyboard.down('ArrowUp');
    await runTics(page, WALK);
    await page.keyboard.up('ArrowUp');
    expect(await page.evaluate(() => window.__mcpDoom!.stats()!.cards)).toEqual([true, false, false, false, false, false]);
    await expect(page.locator('#tics')).toContainText('keys      blue card');

    // Back to the door: now it opens.
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), DOOR);
    await press(page, 'Space');
    await runTics(page, OPEN);
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), VIEW);
    const hash = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    expect(hash).toBe(open);
    expect(hash).not.toBe(shut);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/40c-blue-door-open.png', style: HIDE_OVERLAYS });
  });
});
