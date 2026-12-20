import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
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
import { placePlayer, type Player } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { spawnStaticThings } from '../src/core/sim/mapThingSprites';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * The top of the staircase east of the MAP01 start room, facing east down
 * it: floor 0 here, then 16-unit steps down to −16 (from x = −32), −32
 * (from 64) and −48 (from 160).
 */
const TOP = { x: -96, y: -128, angle: 0 };

/** The walk: down for 30 tics, turn round (gliding on, ~90 units, to the −48 floor), back up for 60. */
const WALK: [tics: number, keys: Partial<GameKeys>][] = [
  [30, { forward: true }],
  [54, { turnLeft: true }],  // 6 × 320 + 48 × 640 BAM / 65536: 179.3°
  [60, { forward: true }],
];
const keysAt = (tic: number): GameKeys => {
  let t = tic;
  for (const [n, keys] of WALK) {
    if (t < n) return { ...noKeys(), ...keys };
    t -= n;
  }
  throw new Error(`tic ${tic} is past the walk`);
};
const TICS = WALK.reduce((n, [tics]) => n + tics, 0);
/** Where the turn ends: at the bottom, looking back up. */
const BOTTOM_TIC = WALK[0]![0] + WALK[1]![0];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('steps, falls and the view bob on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same walk in Node: the player after each tic. */
  function simulate(): Player[] {
    const game = new Game();
    const level = loadLevel(wad!, 'MAP01');
    game.loadLevel(level);
    // What the shell's setPlayer does: teleport onto the floor there, at rest.
    Object.assign(game.player!, placePlayer(level, TOP.x * FRACUNIT, TOP.y * FRACUNIT, TOP.angle));
    const builder = new TicCmdBuilder();
    const after: Player[] = [];
    for (let tic = 0; tic < TICS; tic++) {
      game.tick(builder.build(keysAt(tic)));
      after.push({ ...game.player! });
    }
    return after;
  }

  /** The 3D frame from where `player`'s eyes are, as the shell draws it. */
  function frameHash(player: Player): number {
    const level = loadLevel(wad!, 'MAP01');
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.renderFrame(level, setupFrame(player, player.viewz), fb, {}, spawnStaticThings(level));
    return fb.hash();
  }

  async function openAtTop(page: Page): Promise<void> {
    await page.goto('/?paused=1&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), TOP);
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  const KEY_CODES: Partial<Record<keyof GameKeys, string>> = { forward: 'ArrowUp', turnLeft: 'ArrowLeft' };

  test('walks down the stairs and back up, bobbing, exactly as core does', async ({ page }) => {
    const expected = simulate();

    // Core first. Down every step and back up them…
    const floors = expected.map((p) => p.floorz / FRACUNIT);
    expect(floors.filter((f, i) => f !== floors[i - 1])).toEqual([0, -16, -32, -48, -32, -16, 0]);
    // …the eyes bob while walking: back on the top floor at full speed, close
    // to ±8 around 41 above the feet…
    const eyes = expected
      .filter((p, i) => i > BOTTOM_TIC && p.floorz === 0 && p.viewheight === 41 * FRACUNIT)
      .map((p) => (p.viewz - p.z) / FRACUNIT);
    expect(eyes.length).toBeGreaterThan(15);
    expect(Math.max(...eyes)).toBeGreaterThan(47);
    expect(Math.min(...eyes)).toBeLessThan(35);
    expect(Math.max(...eyes)).toBeLessThanOrEqual(49);
    expect(Math.min(...eyes)).toBeGreaterThanOrEqual(33);
    // …and the eyes never jump: no tic moves them more than the feet fall in a tic, plus the bob.
    for (let i = 1; i < TICS; i++) expect(Math.abs(expected[i]!.viewz - expected[i - 1]!.viewz)).toBeLessThan(12 * FRACUNIT);

    await openAtTop(page);
    expect(await page.evaluate(() => window.__mcpDoom!.player()!.viewz)).toBe(41 * FRACUNIT);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/34-top-of-stairs.png', style: HIDE_OVERLAYS });

    // Drive the keyboard, one tic at a time, reading the player after each.
    const seen: Player[] = [];
    let held: string[] = [];
    for (let tic = 0; tic < TICS; tic++) {
      const keys = keysAt(tic);
      const want = (Object.keys(KEY_CODES) as (keyof GameKeys)[]).filter((k) => keys[k]).map((k) => KEY_CODES[k]!);
      for (const code of held.filter((c) => !want.includes(c))) await page.keyboard.up(code);
      for (const code of want.filter((c) => !held.includes(c))) await page.keyboard.down(code);
      held = want;
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
      seen.push((await page.evaluate(() => window.__mcpDoom!.player()))!);
      if (tic + 1 === BOTTOM_TIC) {
        expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(frameHash(expected[tic]!));
        await page.locator('canvas').screenshot({ path: 'docs/lessons/img/34-bottom-looking-up.png', style: HIDE_OVERLAYS });
      }
    }
    for (const code of held) await page.keyboard.up(code);

    const changed = (i: number): boolean => i > 0 && i < seen.length && seen[i]!.floorz !== seen[i - 1]!.floorz;
    const shown = (i: number): boolean => i < 12 || [-1, 0, 1, 2, 3, 4, 5, 6].some((d) => changed(i - d)) || i === TICS - 1;
    console.log(
      'tic   x        z        floorz   momz     eyes     viewz (units; eyes = viewz − z)\n' +
        seen
          .map((p, i) =>
            [i + 1, p.x / FRACUNIT, p.z / FRACUNIT, p.floorz / FRACUNIT, p.momz / FRACUNIT, (p.viewz - p.z) / FRACUNIT, p.viewz / FRACUNIT]
              .map((v, j) => (j === 0 ? String(v) : v.toFixed(2)).padEnd(j === 0 ? 6 : 9))
              .join(''),
          )
          .filter((_, i) => shown(i))
          .join('\n'),
    );

    expect(seen).toEqual(expected);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(frameHash(expected.at(-1)!));
  });
});
