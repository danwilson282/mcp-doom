import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, type GameState, noKeys, sk_medium, TicCmdBuilder } from '../src/core/game';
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
import { giveWeapon } from '../src/core/sim';
import { wp_shotgun } from '../src/core/sim/items';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { loadIntermission } from '../src/core/ui/intermission';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * MAP01, medium skill. The player is given a shotgun and stands in front of
 * the exit switch (line 774, special 11). The script is one row per stretch
 * of tics: the key held, and for how many.
 *
 * Space on the switch ends the level on the next tic. The intermission wants
 * two new presses (Lesson 52b), then takes ten tics; the tic after that, MAP02 starts. 40 tics later the shotgun
 * is up.
 */
const SPOT = { x: 216, y: -672, angle: 0x40000000 };
const SCRIPT = [
  { name: 'ready', tics: 40, use: false }, // the shotgun comes up
  { name: 'pressed', tics: 1, use: true },
  { name: 'finished', tics: 1, use: false },
  { name: 'counted', tics: 1, use: true },
  { name: 'waiting', tics: 1, use: false },
  { name: 'moving-on', tics: 10, use: true },
  { name: 'arrived', tics: 2, use: false },
  { name: 'next', tics: 40, use: false },
] as const;
type Step = (typeof SCRIPT)[number]['name'];
/** The steps worth a picture for the lesson notes. */
const PICTURES: readonly Step[] = ['ready', 'pressed', 'next'];

interface Check {
  hash: number;
  map: string | null;
  gamestate: GameState;
  next: string | null;
  player: PlayerState;
  stats: PlayerStats;
  monsters: MonsterStatus[];
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('leaving MAP01 for MAP02', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  const intermission = wad ? loadIntermission(wad) : null;

  /** What the shell draws for the player: the world, then the weapon in hand. */
  function frameHash(game: Game): number {
    const player: Player = game.player!;
    const fb = new Framebuffer();
    if (game.gamestate === 'intermission') {
      game.intermission.drawer(fb, intermission!);
      return fb.hash();
    }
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
    game.initNew(sk_medium, 'MAP01');
    placePlayer(game.level!, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle);
    giveWeapon(game.world!, game.player!, wp_shotgun, false);
    const builder = new TicCmdBuilder();
    const tic = (keys: Partial<GameKeys>): void => game.tick(builder.build({ ...noKeys(), ...keys }));
    const out = {} as Record<Step, Check>;
    for (const { name, tics, use } of SCRIPT) {
      for (let i = 0; i < tics; i++) tic({ use });
      out[name] = {
        hash: frameHash(game),
        map: game.map,
        gamestate: game.gamestate,
        next: game.next,
        player: playerState(game.player!),
        stats: playerStats(game.player!),
        monsters: monsterStatus(game.world!.thinkers),
      };
    }
    return out;
  }

  test('core: the switch, the wait, and MAP02 with the shotgun in hand', () => {
    const run = simulate();
    console.log(
      Object.entries(run)
        .map(([name, { map, gamestate, next, stats }]) =>
          `${name.padEnd(9)}  ${map}  ${gamestate.padEnd(12)}  next ${String(next).padEnd(5)}  health ${stats.health}  weapon ${stats.readyweapon}  shells ${stats.ammo[1]}`)
        .join('\n'),
    );
    expect(Object.values(run).map(({ map, gamestate }) => `${map} ${gamestate}`)).toEqual([
      'MAP01 level',
      'MAP01 level',
      'MAP01 intermission',
      'MAP01 intermission',
      'MAP01 intermission',
      'MAP01 intermission',
      'MAP02 level',
      'MAP02 level',
    ]);
    expect(run.finished.next).toBe('MAP02');
    expect(run.next.stats).toMatchObject({ health: run.ready.stats.health, readyweapon: wp_shotgun, ammo: run.ready.stats.ammo });
  });

  test('the browser goes the same way, and its views follow', async ({ page }) => {
    const run = simulate();
    await page.goto('/?paused=1&hud=0&map=MAP01&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [SPOT.x, SPOT.y, SPOT.angle] as const);
    await page.evaluate((w) => window.__mcpDoom!.giveWeapon(w), wp_shotgun);
    for (const { name, tics, use } of SCRIPT) {
      if (use) await page.keyboard.down('Space');
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
      if (use) await page.keyboard.up('Space');
      const { map, gamestate, next } = run[name];
      expect(await page.evaluate(() => window.__mcpDoom!.map()), name).toBe(map);
      expect(await page.evaluate(() => window.__mcpDoom!.gamestate()), name).toEqual({ gamestate, next });
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toEqual(run[name].stats);
      expect(await page.evaluate(() => window.__mcpDoom!.player()), name).toEqual(run[name].player);
      expect(await page.evaluate(() => window.__mcpDoom!.monsters()), name).toEqual(run[name].monsters);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      if (name === 'finished') await expect(page.locator('#status')).toContainText('MAP01 finished: next, MAP02');
      if (PICTURES.includes(name)) await page.locator('canvas').screenshot({ path: `docs/lessons/img/48a-exit-${name}.png`, style: HIDE_OVERLAYS });
    }
    await expect(page.locator('#map')).toHaveValue('MAP02');
  });
});
