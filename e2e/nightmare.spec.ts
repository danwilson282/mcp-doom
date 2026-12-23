import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, sk_nightmare, TicCmdBuilder } from '../src/core/game';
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
import { monsterStatus, type MonsterStatus, placePlayer, type Player, playerSpritesView, playerState, type PlayerState, playerStats, type PlayerStats } from '../src/core/sim';
import { giveWeapon, toggleGodMode } from '../src/core/sim';
import { Mobj } from '../src/core/sim/Mobj';
import { MF_COUNTKILL } from '../src/core/sim/mobjFlags';
import { wp_shotgun } from '../src/core/sim/items';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * MAP01, nightmare. The player, in god mode, stands at (664, -528) facing
 * south, 128 units from where a zombie starts, and shoots it with a shotgun.
 * Then they stand still. The body lies there for 12 seconds, starts rolling
 * its dice, and a new zombie appears where the first one started. The script
 * is one row per stretch of tics: whether fire is held, and for how many.
 */
const SPOT = { x: 664, y: -528, angle: 0xc0000000 };
const SCRIPT = [
  { name: 'ready', tics: 1, fire: false },
  { name: 'killed', tics: 47, fire: true }, // the shotgun comes up, and fires
  { name: 'body', tics: 452, fire: false },
  { name: 'flash', tics: 30, fire: false }, // it's back at tic 513
  { name: 'back', tics: 60, fire: false },
] as const;
type Step = (typeof SCRIPT)[number]['name'];
/** The steps worth a picture for the lesson notes. */
const PICTURES: readonly Step[] = ['body', 'flash', 'back'];

interface Check {
  hash: number;
  gametic: number;
  alive: number;
  bodies: number;
  fogs: number;
  player: PlayerState;
  stats: PlayerStats;
  monsters: MonsterStatus[];
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('nightmare respawning on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** What the shell draws for the player: the world, then the weapon in hand. */
  function frameHash(game: Game): number {
    const player: Player = game.player!;
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.skytexture = skyTextureNum(renderer!.textures!, game.map!);
    renderer!.renderFrame(game.level!, setupFrame(player.mo, player.viewz), fb, {
      extralight: player.extralight,
      fixedcolormap: player.fixedcolormap,
      player: playerSpritesView(player),
    });
    return fb.hash();
  }

  /** The script in Node: what each step ends with. */
  function simulate(): Record<Step, Check> {
    const game = new Game();
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.levels = { maps: listMaps(wad!), load: (map) => loadLevel(wad!, map) };
    game.initNew(sk_nightmare, 'MAP01');
    placePlayer(game.level!, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle);
    giveWeapon(game.world!, game.player!, wp_shotgun, false);
    toggleGodMode(game.player!);
    const builder = new TicCmdBuilder();
    const tic = (keys: Partial<GameKeys>): void => game.tick(builder.build({ ...noKeys(), ...keys }));
    const out = {} as Record<Step, Check>;
    for (const { name, tics, fire } of SCRIPT) {
      for (let i = 0; i < tics; i++) tic({ fire });
      const mobjs = [...game.world!.thinkers].filter((t): t is Mobj => t instanceof Mobj && !t.removed);
      const monsters = monsterStatus(game.world!.thinkers);
      out[name] = {
        hash: frameHash(game),
        gametic: game.gametic,
        alive: monsters.length,
        bodies: mobjs.filter((mo) => mo.flags & MF_COUNTKILL && mo.health <= 0).length,
        fogs: mobjs.filter((mo) => mo.info.name === 'MT_TFOG').length,
        player: playerState(game.player!),
        stats: playerStats(game.player!),
        monsters,
      };
    }
    return out;
  }

  test('core: a zombie is shot, lies dead for 13 seconds, and a new one stands where it started', () => {
    const run = simulate();
    console.log(
      Object.entries(run)
        .map(([name, { gametic, alive, bodies, fogs }]) => `${name.padEnd(6)}  tic ${String(gametic).padStart(3)}  monsters alive ${alive}  bodies ${bodies}  fogs ${fogs}`)
        .join('\n'),
    );
    const { ready, killed, body, flash, back } = run;
    expect([killed, body, flash, back].map((c) => ready.alive - c.alive)).toEqual([1, 1, 0, 0]);
    expect([ready, body, flash, back].map((c) => c.bodies)).toEqual([0, 1, 0, 0]);
    expect([body, flash, back].map((c) => c.fogs)).toEqual([0, 2, 0]); // one where the body lay, one where it started
  });

  test('the browser goes the same way', async ({ page }) => {
    const run = simulate();
    await page.goto('/?paused=1&hud=0&map=MAP01&view=3d&skill=5');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [SPOT.x, SPOT.y, SPOT.angle] as const);
    await page.evaluate((w) => window.__mcpDoom!.giveWeapon(w), wp_shotgun);
    await page.evaluate(() => window.__mcpDoom!.setGodMode(true));
    for (const { name, tics, fire } of SCRIPT) {
      if (fire) await page.keyboard.down('Control');
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
      if (fire) await page.keyboard.up('Control');
      expect(await page.evaluate(() => window.__mcpDoom!.gametic()), name).toBe(run[name].gametic);
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toEqual(run[name].stats);
      expect(await page.evaluate(() => window.__mcpDoom!.player()), name).toEqual(run[name].player);
      expect(await page.evaluate(() => window.__mcpDoom!.monsters()), name).toEqual(run[name].monsters);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      if (PICTURES.includes(name)) await page.locator('canvas').screenshot({ path: `docs/lessons/img/48b-nightmare-${name}.png`, style: HIDE_OVERLAYS });
    }
  });
});
