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
import { giveWeapon, Mobj, placePlayer, type Player, playerSpritesView, states, wp_missile } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** A whole-degree angle as BAM. */
const bam = (deg: number): number => Math.round((deg / 360) * 2 ** 32) >>> 0;

/**
 * MAP01's barrel room: three barrels, at (864, 88) "north", (872, 40) and
 * (912, 24), all within 54 units of each other. A rocket straight into them
 * would catch all three in its own blast at once; this one doesn't.
 *
 * With -nomonsters (`?nomonsters=1`): since Lesson 45 the zombies here wake
 * and walk about, and a rocket's path would depend on where they wander.
 *
 * The player stands at (800, −160) facing 111° and fires on tic 45 (the
 * rocket launcher, given before tic 0, is ready then). The rocket, out on
 * tic 53, bursts on the wall at (750, −29) on tic 60: 117 − 10 = 107 units
 * from the north barrel, 21 damage, which kills it (20 health). The middle
 * barrel, 112 units off, takes 16 and lives; the east one is out of reach.
 * 14 tics later (S_BEXP, S_BEXP2, S_BEXP3) the north barrel's own A_Explode
 * kills the other two at once (tic 74), and they burst on tics 86 and 89.
 *
 * On tic 56, with the rocket out, the player turns to face the barrels
 * (72°), so the screenshots show the chain. Each check reads the world
 * before that tic runs.
 */
const START = { x: 800, y: -160, angle: bam(111) };
const TURN = { at: 56, angle: bam(72) };
const FIRE_AT = 45;
const CHECKS = { first: 62, chain: 76 } as const;
/** The script runs on past the checks until the last barrel has gone off. */
const LAST_TIC = 90;
const BARRELS = { north: [864, 88], middle: [872, 40], east: [912, 24] } as const;
type BarrelName = keyof typeof BARRELS;

interface Run {
  hashes: Record<keyof typeof CHECKS, number>;
  /** The tic each barrel died on, and the tic its A_Explode ran (it entered S_BEXP4). */
  died: Record<BarrelName, number>;
  exploded: Record<BarrelName, number>;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('splash damage on MAP01: a rocket sets off the barrels', () => {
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

  /** The script in Node. */
  function simulate(): Run {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.nomonsters = true;
    // The shell animates walls and floors (Lesson 39a): so does core, from fresh tables.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    placePlayer(level, player, START.x * FRACUNIT, START.y * FRACUNIT, START.angle);
    giveWeapon(game.world!, player, wp_missile, false);

    const barrels = {} as Record<BarrelName, Mobj>;
    for (const [name, [x, y]] of Object.entries(BARRELS) as [BarrelName, readonly [number, number]][]) {
      barrels[name] = [...game.world!.thinkers].find((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_BARREL' && t.x === x * FRACUNIT && t.y === y * FRACUNIT)!;
    }
    const run: Run = { hashes: { first: 0, chain: 0 }, died: { north: -1, middle: -1, east: -1 }, exploded: { north: -1, middle: -1, east: -1 } };
    const builder = new TicCmdBuilder();
    for (let tic = 0; tic <= LAST_TIC; tic++) {
      for (const [name, when] of Object.entries(CHECKS) as [keyof typeof CHECKS, number][]) {
        if (when === tic) run.hashes[name] = frameHash(level, player);
      }
      for (const [name, mo] of Object.entries(barrels) as [BarrelName, Mobj][]) {
        if (run.died[name] < 0 && mo.health <= 0) run.died[name] = tic;
        if (run.exploded[name] < 0 && states[mo.state]!.name === 'S_BEXP4') run.exploded[name] = tic;
      }
      if (tic === TURN.at) {
        // Firing doesn't move you: the turn is on the spot.
        expect([player.mo.x, player.mo.y]).toEqual([START.x * FRACUNIT, START.y * FRACUNIT]);
        placePlayer(level, player, START.x * FRACUNIT, START.y * FRACUNIT, TURN.angle);
      }
      const keys: GameKeys = { ...noKeys(), fire: tic === FIRE_AT };
      game.tick(builder.build(keys));
    }
    return run;
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&nomonsters=1');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [START.x, START.y, START.angle] as const);
    await page.evaluate((weapon) => window.__mcpDoom!.giveWeapon(weapon), wp_missile);
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  /** Runs tics from `from` up to (not including) `to` in the browser: Ctrl on the firing tic, the turn on its tic. */
  async function play(page: Page, from: number, to: number): Promise<void> {
    for (let tic = from; tic < to; tic++) {
      if (tic === TURN.at) {
        await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [START.x, START.y, TURN.angle] as const);
      }
      if (tic === FIRE_AT) await page.keyboard.down('Control');
      else await page.keyboard.up('Control');
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
    }
    await page.keyboard.up('Control');
  }

  test('core: the rocket kills one barrel, and that barrel’s blast kills the other two', () => {
    const run = simulate();
    console.log((Object.keys(BARRELS) as BarrelName[]).map((b) => `${b.padEnd(6)} died ${run.died[b]}  A_Explode ${run.exploded[b]}`).join('\n'));
    // The rocket bursts on tic 60 and kills only the north barrel.
    expect(run.died.north).toBe(60);
    // 14 tics later (one roll of 0–3 off S_BEXP: 1 this time) it goes off...
    expect(run.exploded.north).toBe(74);
    // ...and that's what kills the other two, the same tic.
    expect(run.died.middle).toBe(74);
    expect(run.died.east).toBe(74);
    // They go off in their turn, their death frames' rolls apart.
    expect([run.exploded.middle, run.exploded.east].sort()).toEqual([86, 89]);
  });

  test('the browser shows the same frames as core', async ({ page }) => {
    const run = simulate();
    await open(page);
    let tic = 0;
    for (const [name, when] of Object.entries(CHECKS) as [keyof typeof CHECKS, number][]) {
      await play(page, tic, when);
      tic = when;
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run.hashes[name]);
      await page.locator('canvas').screenshot({ path: `docs/lessons/img/43b-barrels-${name}.png`, style: HIDE_OVERLAYS });
    }
  });
});
