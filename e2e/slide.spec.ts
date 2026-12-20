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

/**
 * The MAP01 start, turned to 67.5° (north-north-east, an exact BAM angle):
 * walking, the player meets the wall at y = 32 (line 60, one-sided) at a
 * slant, slides east along it, and ends in the corner it makes with the wall
 * at x = −32.
 */
const START = { x: -192, y: -192, angle: 0x30000000 };
const TICS = 70;
/** The wall is at y = 32 and the player's box reaches 16 north of the centre. */
const WALL_Y = 32;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('wall sliding on MAP01', () => {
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

  test('walking at a slant into a wall slides along it, exactly as core does', async ({ page }) => {
    const expected = simulate();
    const xs = expected.map((p) => p.x / FRACUNIT);
    const ys = expected.map((p) => p.y / FRACUNIT);

    // Core first. The player reaches the wall (centre 16 short of it)…
    const hit = ys.findIndex((y) => y > WALL_Y - 16 - 0.5);
    expect(hit).toBeGreaterThan(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(WALL_Y - 16);
    // …loses the push into it (momy 0) but keeps going east along it…
    const stopped = xs.findIndex((x, i) => i > hit && xs.slice(i).every((later) => later === x));
    expect(stopped).toBeGreaterThan(hit + 10);
    for (let i = hit + 1; i < stopped; i++) {
      expect(xs[i]!).toBeGreaterThan(xs[i - 1]!);
      expect(expected[i]!.momy).toBe(0);
    }
    expect(xs[stopped]! - xs[hit]!).toBeGreaterThan(40);
    // …until the box meets the wall at x = −32 and it's wedged in the corner.
    expect(xs.at(-1)).toBeLessThanOrEqual(-32 - 16);
    expect(xs.at(-1)).toBeGreaterThan(-32 - 16 - 0.5);

    await openAtStart(page);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/33-heading-for-wall.png', style: HIDE_OVERLAYS });

    // Hold ↑, one tic at a time, reading the player after each.
    await page.keyboard.down('ArrowUp');
    const seen: Player[] = [];
    for (let tic = 0; tic < TICS; tic++) {
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
      seen.push((await page.evaluate(() => window.__mcpDoom!.player()))!);
    }
    await page.keyboard.up('ArrowUp');

    const shown = (i: number): boolean =>
      i < 2 || (i >= hit - 2 && i <= hit + 2) || (i > hit && i < stopped && (i - hit) % 5 === 0) || i === stopped || i === TICS - 1;
    console.log(
      'tic   x        y        momx     momy (units)\n' +
        seen
          .map((p, i) =>
            [i + 1, p.x / FRACUNIT, p.y / FRACUNIT, p.momx / FRACUNIT, p.momy / FRACUNIT]
              .map((v, j) => (j === 0 ? String(v) : v.toFixed(2)).padEnd(j === 0 ? 6 : 9))
              .join(''),
          )
          .filter((_, i) => shown(i))
          .join('\n'),
    );

    expect(seen).toEqual(expected);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(frameHash(expected.at(-1)!));
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/33-slid-into-corner.png', style: HIDE_OVERLAYS });
  });
});
