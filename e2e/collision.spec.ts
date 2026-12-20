import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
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
import { type Player, VIEWHEIGHT } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { spawnStaticThings } from '../src/core/sim/mapThingSprites';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

const ANG90 = 0x40000000;
/** The MAP01 start, turned to face north: 224 units short of the wall at y = 32 (line 60, one-sided). */
const START = { x: -192, y: -192, angle: ANG90 };
/** Long enough to reach the wall walking (~8 units a tic) and push against it for a while. */
const TICS = 45;
/** The wall is at y = 32 and the player's box reaches 16 north of the centre. */
const WALL_Y = 32;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('blockmap collision on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same walk in Node: the player after each tic of holding forward. */
  function simulate(): Player[] {
    const game = new Game();
    game.loadLevel(loadLevel(wad!, 'MAP01'));
    // What the shell's setPlayer does: teleport, at rest.
    Object.assign(game.player!, { x: START.x * FRACUNIT, y: START.y * FRACUNIT, angle: START.angle, momx: 0, momy: 0 });
    const keys = { ...noKeys(), forward: true };
    const builder = new TicCmdBuilder();
    const after: Player[] = [];
    for (let tic = 0; tic < TICS; tic++) {
      game.tick(builder.build(keys));
      after.push({ ...game.player! });
    }
    return after;
  }

  /** The 3D frame from where `player` stands, as the shell draws it. */
  function frameHash(player: Player): number {
    const level = loadLevel(wad!, 'MAP01');
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.renderFrame(level, view, fb, {}, spawnStaticThings(level));
    return fb.hash();
  }

  async function openAtStart(page: Page): Promise<void> {
    await page.goto('/?paused=1&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), START);
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  test('walking into a wall stops the player dead, exactly as core does', async ({ page }) => {
    const expected = simulate();
    // Core first. The walk is blocked once with momentum to spare (stopped
    // dead: momy 0), creeps closer on the next tics' fresh thrust, and then
    // settles: every later step would cross the wall, so none is taken.
    const ys = expected.map((p) => p.y / FRACUNIT);
    const firstBlock = expected.findIndex((p) => p.momy === 0);
    const settled = ys.findIndex((y, i) => ys.slice(i).every((later) => later === y));
    expect(firstBlock).toBeGreaterThan(0);
    expect(settled).toBeGreaterThan(firstBlock);
    expect(settled).toBeLessThan(TICS - 5);
    expect(Math.max(...ys)).toBeLessThanOrEqual(WALL_Y - 16);
    expect(ys.at(-1)).toBeGreaterThan(WALL_Y - 16 - 1); // under one tic's thrust short of touching

    await openAtStart(page);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/32-facing-wall.png', style: HIDE_OVERLAYS });

    // Hold ↑, one tic at a time, reading the player after each.
    await page.keyboard.down('ArrowUp');
    const seen: Player[] = [];
    for (let tic = 0; tic < TICS; tic++) {
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
      seen.push((await page.evaluate(() => window.__mcpDoom!.player()))!);
    }
    await page.keyboard.up('ArrowUp');

    console.log(
      'tic   x        y        momy (units)\n' +
        seen
          .map((p, i) =>
            [i + 1, p.x / FRACUNIT, p.y / FRACUNIT, p.momy / FRACUNIT]
              .map((v, j) => (j === 0 ? String(v) : v.toFixed(2)).padEnd(j === 0 ? 6 : 9))
              .join(''),
          )
          .filter((_, i) => i < 3 || (i >= firstBlock - 2 && i <= settled + 1) || i === TICS - 1)
          .join('\n'),
    );

    expect(seen).toEqual(expected);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(frameHash(expected.at(-1)!));
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/32-stopped-at-wall.png', style: HIDE_OVERLAYS });
  });
});
