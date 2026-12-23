import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG270 } from '../src/core/math/angle';
import { FRACUNIT } from '../src/core/math/fixed';
import { pointToAngle2 } from '../src/core/math/pointToAngle';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { Mobj, placePlayer, type Player, playerSpritesView, states } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** The barrel the second scene shoots at, in map units (THINGS on freedoom2's MAP01). */
const BARREL = { x: 872, y: 40 };

/**
 * Two scripts on MAP01, each played in Node and in the browser from the same
 * spot: the pistol comes up (ready on tic 15), fire is held from tic 20 for
 * `fireTics` tics (a shot 4 tics into each 14-tic cycle), and the frame is
 * compared at each check.
 *
 * - wall: at the start, facing south: the wall is 92 units ahead. One shot
 *   on tic 24; its puff is up on tic 26 and gone by tic 50.
 * - barrels: in the barrel room, facing the nearest barrel: shots on tics
 *   24, 38, 52 and 66 knock it back; 30 damage by the third kills it, and by
 *   tic 70 it's in its fourth exploding frame (the fourth shot flies through
 *   what's no longer shootable).
 */
const SCENES = {
  // The weapon hidden (?weapon=0): the first shot is dead centre, behind the gun and its flash.
  wall: { at: { x: -192, y: -192, angle: ANG270 }, weapon: false, fireTics: 1, checks: { shot: 26, gone: 50 } },
  barrels: {
    at: { x: 780, y: 60, angle: pointToAngle2(780 * FRACUNIT, 60 * FRACUNIT, BARREL.x * FRACUNIT, BARREL.y * FRACUNIT) },
    weapon: true,
    fireTics: 14 * 3 + 6,
    checks: { first: 26, boom: 70 },
  },
} as const;
type SceneName = keyof typeof SCENES;
const FIRE_FROM = 20;
const firing = (scene: SceneName, tic: number): boolean => tic >= FIRE_FROM && tic < FIRE_FROM + SCENES[scene].fireTics;

interface Check {
  hash: number;
  puffs: number;
  blood: number;
  bullets: number;
  /** The shot-at barrel's health and state name, or null once it's gone. */
  barrel: { health: number; state: string } | null;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('hitscan on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** What the shell draws for the player: the world (puffs and all), then their weapon unless hidden. */
  function frameHash(level: ReturnType<typeof loadLevel>, player: Player, weapon: boolean): number {
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.renderFrame(level, setupFrame(player.mo, player.viewz), fb, {
      extralight: player.extralight,
      fixedcolormap: player.fixedcolormap,
      ...(weapon ? { player: playerSpritesView(player) } : {}),
    });
    return fb.hash();
  }

  /** A scene's script in Node: what each check sees. */
  function simulate(scene: SceneName): Record<string, Check> {
    const { at, checks, weapon } = SCENES[scene];
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core, from fresh tables.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    placePlayer(level, player, at.x * FRACUNIT, at.y * FRACUNIT, at.angle);
    const mobjs = () => [...game.world!.thinkers].filter((t): t is Mobj => t instanceof Mobj && !t.removed);
    const barrel = mobjs().find((m) => m.info.name === 'MT_BARREL' && m.x === BARREL.x * FRACUNIT && m.y === BARREL.y * FRACUNIT)!;
    const builder = new TicCmdBuilder();
    const out: Record<string, Check> = {};
    const last = Math.max(...Object.values(checks));
    for (let tic = 0; tic <= last; tic++) {
      for (const [name, when] of Object.entries(checks)) {
        if (when !== tic) continue;
        const now = mobjs();
        out[name] = {
          hash: frameHash(level, player, weapon),
          puffs: now.filter((m) => m.info.name === 'MT_PUFF').length,
          blood: now.filter((m) => m.info.name === 'MT_BLOOD').length,
          bullets: player.ammo[0]!,
          barrel: barrel.removed ? null : { health: barrel.health, state: states[barrel.state]!.name },
        };
      }
      const keys: GameKeys = { ...noKeys(), fire: firing(scene, tic) };
      game.tick(builder.build(keys));
    }
    return out;
  }

  async function open(page: Page, scene: SceneName): Promise<void> {
    const { at: { x, y, angle }, weapon } = SCENES[scene];
    await page.goto(`/?paused=1&hud=0&view=3d${weapon ? '' : '&weapon=0'}`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [x, y, angle] as const);
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  /** Runs tics from `from` up to (not including) `to` in the browser, holding Ctrl while the script fires. */
  async function play(page: Page, scene: SceneName, from: number, to: number): Promise<void> {
    for (let tic = from; tic < to; tic++) {
      if (firing(scene, tic)) await page.keyboard.down('Control');
      else await page.keyboard.up('Control');
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
    }
    await page.keyboard.up('Control');
  }

  test('core: a shot puffs the wall ahead, and the puff floats off and fades', () => {
    const run = simulate('wall');
    console.log(Object.entries(run).map(([name, r]) => `${name.padEnd(6)} puffs ${r.puffs}  bullets ${r.bullets}`).join('\n'));
    expect(run.shot).toMatchObject({ puffs: 1, blood: 0, bullets: 49 });
    expect(run.gone).toMatchObject({ puffs: 0, blood: 0, bullets: 49 });
  });

  test('core: shots puff a barrel (it doesn’t bleed), knock it back and kill it', () => {
    const run = simulate('barrels');
    console.log(Object.entries(run).map(([name, r]) => `${name.padEnd(6)} puffs ${r.puffs}  blood ${r.blood}  barrel ${JSON.stringify(r.barrel)}`).join('\n'));
    expect(run.first!.puffs).toBe(1);
    expect(run.first!.blood).toBe(0);
    expect(run.first!.barrel!.health).toBeLessThan(20);
    expect(run.boom!.barrel!.health).toBeLessThanOrEqual(0);
    expect(run.boom!.barrel!.state).toMatch(/^S_BEXP/);
    expect(run.boom!.bullets).toBe(50 - 4);
  });

  for (const scene of Object.keys(SCENES) as SceneName[]) {
    test(`${scene}: the browser shows the same frames as core`, async ({ page }) => {
      const run = simulate(scene);
      await open(page, scene);
      let tic = 0;
      for (const [name, when] of Object.entries(SCENES[scene].checks)) {
        await play(page, scene, tic, when);
        tic = when;
        expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name]!.hash);
        if (scene === 'wall' && name === 'shot') {
          await page.locator('canvas').screenshot({ path: 'docs/lessons/img/42b-puff.png', style: HIDE_OVERLAYS });
        }
        if (scene === 'barrels' && name === 'boom') {
          await page.locator('canvas').screenshot({ path: 'docs/lessons/img/42b-barrel.png', style: HIDE_OVERLAYS });
        }
      }
    });
  }
});
