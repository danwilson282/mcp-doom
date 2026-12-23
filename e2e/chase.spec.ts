import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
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
import { monsterStatus, type MonsterStatus, placePlayer, type Player, playerSpritesView } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * MAP01, medium skill. The player stands at (1680, −80), where no monster
 * can see them, and fires the pistol once, east, on tic 20 (it's up by
 * then). The shot floods the sectors joined to the player's by open lines,
 * and four zombies hear it (the noise is the press, not the bullet). Three walk towards the player; the fourth, at
 * (1392, −160), is an ambush (deaf) zombie: it heard, but can't see the
 * player, so it stays put.
 *
 * On tic 30, the bullet gone (it leaves 4 tics after the press: tic 24),
 * the player turns round to face west, the way the nearest one will come
 * (facing doesn't matter to the monsters: they look, the player doesn't). It starts at (1232, 192), round a corner to the north-west,
 * comes south, and turns the corner into view on tic 250.
 *
 * Since Lesson 46a it shoots, too. It fires its first bullet on tic 333
 * (3 damage) from about 180 units, walks closer, and on tic 410 fires again
 * from 80 units (15 damage): the player is on 82. Each check reads the
 * world before that tic runs, so tic 411's frame shows the muzzle flash.
 */
const SPOT = { x: 1680, y: -80, angle: 0 };
const TURN = { at: 30, angle: ANG180 };
const FIRE_AT = 20;
const CHECKS = { fired: FIRE_AT, corner: 250, shoots: 411 } as const;
type CheckName = keyof typeof CHECKS;
/** The checks whose frames go in the lesson notes (Lesson 45's later shots are no longer re-saved: the zombie now stops to fire). */
const SHOTS: Partial<Record<CheckName, string>> = { corner: '45-chase-corner.png', shoots: '46a-zombie-shoots.png' };

interface Check {
  hash: number;
  monsters: MonsterStatus[];
  /** Player 1's health. */
  health: number;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('monsters hear a shot, chase and shoot on MAP01', () => {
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

  /** The script in Node: what each check sees. */
  function simulate(): Record<CheckName, Check> {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core, from fresh tables.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    placePlayer(level, player, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle);
    const out = {} as Record<CheckName, Check>;
    const builder = new TicCmdBuilder();
    for (let tic = 0; tic <= CHECKS.shoots; tic++) {
      for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
        if (when === tic) out[name] = { hash: frameHash(level, player), monsters: monsterStatus(game.world!.thinkers), health: player.health };
      }
      if (tic === TURN.at) placePlayer(level, player, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, TURN.angle);
      const keys: GameKeys = { ...noKeys(), fire: tic === FIRE_AT };
      game.tick(builder.build(keys));
    }
    return out;
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [SPOT.x, SPOT.y, SPOT.angle] as const);
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  /** Runs tics from `from` up to (not including) `to` in the browser: Ctrl for the firing tic, the turn on its tic. */
  async function play(page: Page, from: number, to: number): Promise<void> {
    for (let tic = from; tic < to; ) {
      if (tic === TURN.at) {
        await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [SPOT.x, SPOT.y, TURN.angle] as const);
      }
      if (tic === FIRE_AT) {
        await page.keyboard.down('Control');
        await page.evaluate(() => window.__mcpDoom!.runTics(1));
        await page.keyboard.up('Control');
        tic++;
        continue;
      }
      // Run up to the next tic something happens on, or the end.
      const next = Math.min(to, ...[FIRE_AT, TURN.at].filter((t) => t > tic));
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), next - tic);
      tic = next;
    }
  }

  test('core: the shot wakes four; three come for the player, one round the corner, and it shoots', () => {
    const run = simulate();
    const was = run.fired.monsters;
    const rows = run.shoots.monsters.flatMap((m, i) =>
      m.awake || m.x !== was[i]!.x || m.y !== was[i]!.y
        ? [`${m.type.padEnd(13)} (${was[i]!.x}, ${was[i]!.y}) → (${m.x.toFixed(0)}, ${m.y.toFixed(0)})  ${m.state.padEnd(12)} ${m.awake ? 'awake' : 'asleep'}`]
        : [],
    );
    console.log(['monster       before          at tic 411'].concat(rows, [`player health ${run.shoots.health}`]).join('\n'));

    expect(was.filter((m) => m.awake)).toEqual([]);
    const moved = run.shoots.monsters.filter((m, i) => m.x !== was[i]!.x || m.y !== was[i]!.y);
    expect(moved.map((m) => m.type)).toEqual(['MT_POSSESSED', 'MT_POSSESSED', 'MT_POSSESSED']);
    expect(moved.every((m) => m.awake)).toBe(true);
    expect(run.corner.health).toBe(100);
    // The one from (1232, 192), 80 units in front of the player, mid-shot; two bullets have hit (3, then 15).
    const near = run.shoots.monsters.find((m, i) => was[i]!.x === 1232 && was[i]!.y === 192)!;
    expect([Math.round(near.x), Math.round(near.y), near.state]).toEqual([1603, -87, 'S_POSS_ATK2']);
    expect(run.shoots.health).toBe(82);
  });

  test('the browser wakes, moves and fires the same monsters, and draws the same frames', async ({ page }) => {
    const run = simulate();
    await open(page);
    let tic = 0;
    for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
      await play(page, tic, when);
      tic = when;
      expect(await page.evaluate(() => window.__mcpDoom!.monsters()), name).toEqual(run[name].monsters);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      expect(await page.evaluate(() => window.__mcpDoom!.stats()?.health), name).toBe(run[name].health);
      const shot = SHOTS[name];
      if (shot) await page.locator('canvas').screenshot({ path: `docs/lessons/img/${shot}`, style: HIDE_OVERLAYS });
    }
  });
});
