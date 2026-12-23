import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG90 } from '../src/core/math/angle';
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
import { am_cell, am_misl, giveWeapon, Mobj, placePlayer, type Player, playerSpritesView, states, wp_missile, wp_plasma } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * Two scripts on MAP01, played in Node and in the browser from the same
 * spot: the player 1 start, facing north, where the wall is about 220
 * units ahead. The weapon is given before the first tic (picked up, as off
 * the floor: 2 clips of its ammo and a switch to it), so the pistol comes up,
 * goes down again and the new weapon is ready on tic 45. Fire is held for
 * that one tic.
 *
 * - rocket: `A_GunFlash` on tic 45, the rocket 8 tics later (53), out at a
 *   hair under 20 units a tic; by the check on tic 56 it's 70 units out; it
 *   bursts on the wall on tic 63 and is in its fireball on 64.
 * - plasma: the ball on tic 45 itself, at 25 a tic; mid-flight on 48,
 *   burst by 52.
 *
 * Each check reads the world before that tic runs.
 */
const SCENES = {
  rocket: { weapon: wp_missile, missile: 'MT_ROCKET', checks: { flying: 56, boom: 64 } },
  plasma: { weapon: wp_plasma, missile: 'MT_PLASMA', checks: { flying: 48, boom: 53 } },
} as const;
type SceneName = keyof typeof SCENES;
const START = { x: -192, y: -192, angle: ANG90 };
const FIRE_AT = 45;

interface Check {
  hash: number;
  /** The missile's state name, or null if there's none (yet, or any more). */
  missile: string | null;
  /** Its distance north of the player, in whole map units. */
  ahead: number | null;
  rockets: number;
  cells: number;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('missiles on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** What the shell draws for the player: the world, then the weapon in hand. */
  function frameHash(level: ReturnType<typeof loadLevel>, player: Player): number {
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.renderFrame(level, setupFrame(player.mo, player.viewz), fb, {
      extralight: player.extralight,
      fixedcolormap: player.fixedcolormap,
      player: playerSpritesView(player),
    });
    return fb.hash();
  }

  /** A scene's script in Node: what each check sees. */
  function simulate(scene: SceneName): Record<string, Check> {
    const { weapon, missile, checks } = SCENES[scene];
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core, from fresh tables.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    placePlayer(level, player, START.x * FRACUNIT, START.y * FRACUNIT, START.angle);
    giveWeapon(game.world!, player, weapon, false);
    const builder = new TicCmdBuilder();
    const out: Record<string, Check> = {};
    const last = Math.max(...Object.values(checks));
    for (let tic = 0; tic <= last; tic++) {
      for (const [name, when] of Object.entries(checks)) {
        if (when !== tic) continue;
        const mo = [...game.world!.thinkers].find((t): t is Mobj => t instanceof Mobj && !t.removed && t.info.name === missile);
        out[name] = {
          hash: frameHash(level, player),
          missile: mo ? states[mo.state]!.name : null,
          ahead: mo ? Math.round((mo.y - player.mo.y) / FRACUNIT) : null,
          rockets: player.ammo[am_misl]!,
          cells: player.ammo[am_cell]!,
        };
      }
      const keys: GameKeys = { ...noKeys(), fire: tic === FIRE_AT };
      game.tick(builder.build(keys));
    }
    return out;
  }

  async function open(page: Page, scene: SceneName): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [START.x, START.y, START.angle] as const);
    await page.evaluate((weapon) => window.__mcpDoom!.giveWeapon(weapon), SCENES[scene].weapon);
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  /** Runs tics from `from` up to (not including) `to` in the browser, holding Ctrl on the firing tic. */
  async function play(page: Page, from: number, to: number): Promise<void> {
    for (let tic = from; tic < to; tic++) {
      if (tic === FIRE_AT) await page.keyboard.down('Control');
      else await page.keyboard.up('Control');
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
    }
    await page.keyboard.up('Control');
  }

  test('core: a rocket flies north at 20 a tic and bursts on the wall', () => {
    const run = simulate('rocket');
    console.log(Object.entries(run).map(([name, r]) => `${name.padEnd(6)} ${r.missile} ahead ${r.ahead}  rockets ${r.rockets}`).join('\n'));
    // A check sees the world before its tic runs. Tic 53 leaves the rocket
    // 30 units out (the half step from the barrel, then its first move), and
    // tics 54 and 55 add 20 each.
    expect(run.flying).toMatchObject({ missile: 'S_ROCKET', ahead: 70, rockets: 1 });
    expect(run.boom!.missile).toMatch(/^S_EXPLODE/);
    expect(run.boom!.ahead).toBe(210);
  });

  test('core: a plasma ball flies at 25 a tic and bursts on the same wall', () => {
    const run = simulate('plasma');
    console.log(Object.entries(run).map(([name, r]) => `${name.padEnd(6)} ${r.missile} ahead ${r.ahead}  cells ${r.cells}`).join('\n'));
    expect(run.flying!.missile).toMatch(/^S_PLASBALL/);
    // Tic 45 leaves it 37.5 out (12.5 + 25), tics 46 and 47 add 25 each:
    // 87.5, less a hair (the table's sine of 90° is 65535, not 1), so 87.
    expect(run.flying!.ahead).toBe(87);
    expect(run.flying!.cells).toBe(39);
    expect(run.boom!.missile).toMatch(/^S_PLASEXP/);
  });

  for (const scene of Object.keys(SCENES) as SceneName[]) {
    test(`${scene}: the browser shows the same frames as core`, async ({ page }) => {
      const run = simulate(scene);
      await open(page, scene);
      let tic = 0;
      for (const [name, when] of Object.entries(SCENES[scene].checks)) {
        await play(page, tic, when);
        tic = when;
        expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name]!.hash);
        if (scene === 'rocket') {
          const what = name === 'flying' ? 'flying' : 'explodes';
          await page.locator('canvas').screenshot({ path: `docs/lessons/img/43a-rocket-${what}.png`, style: HIDE_OVERLAYS });
        }
      }
    });
  }
});
