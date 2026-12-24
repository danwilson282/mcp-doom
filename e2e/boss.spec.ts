import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, sk_medium, TicCmdBuilder } from '../src/core/game';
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
import { wp_bfg } from '../src/core/sim/items';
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
 * MAP07, medium skill. The player, in god mode with a BFG and 300 cells,
 * stands at (2528, 300) facing south, over the pit with the level's four
 * mancubi. Taps of fire kill three at once, then the last. Then the player is
 * put in front of a wall far to the west (sector 176, tagged 666), just
 * before the last body lands. The script is one row per stretch of tics:
 * where to stand first, if it changes, whether fire is held, and how long.
 */
const PIT = { x: 2528, y: 300, angle: 0xc0000000 };
const WALL = { x: 1688, y: 1300, angle: 0x40000000 };
const SCRIPT = [
  { name: 'ready', at: PIT, tics: 49, fire: false }, // the BFG comes up
  { name: 'shot-1', at: null, tics: 5, fire: true },
  { name: 'flying', at: null, tics: 45, fire: false },
  { name: 'shot-2', at: null, tics: 5, fire: true },
  { name: 'three-dead', at: null, tics: 45, fire: false },
  { name: 'shot-3', at: null, tics: 5, fire: true },
  { name: 'waiting', at: null, tics: 45, fire: false },
  { name: 'shot-4', at: null, tics: 5, fire: true },
  { name: 'last-dead', at: null, tics: 50, fire: false },
  { name: 'wall', at: WALL, tics: 5, fire: false },
  { name: 'sinking', at: null, tics: 50, fire: false },
  { name: 'open', at: null, tics: 60, fire: false },
] as const;
type Step = (typeof SCRIPT)[number]['name'];
/** The steps worth a picture for the lesson notes. */
const PICTURES: readonly Step[] = ['three-dead', 'wall', 'sinking', 'open'];

interface Check {
  hash: number;
  gametic: number;
  mancubi: number;
  floor: number;
  player: PlayerState;
  stats: PlayerStats;
  monsters: MonsterStatus[];
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the last mancubus on MAP07', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;

  /** A fresh one for each simulation: the fuzz on a spectre carries on from the last frame drawn, so a used one draws another picture. */
  function newRenderer(): Renderer {
    const renderer = new Renderer(undefined, loadTextures(wad!), loadColormap(wad!.getLump('COLORMAP')), loadFlats(wad!));
    renderer.sprites = initSprites(wad!, sprnames);
    return renderer;
  }

  /** What the shell draws for the player: the world, then the weapon in hand. */
  function frameHash(renderer: Renderer, game: Game): number {
    const player: Player = game.player!;
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer.skytexture = skyTextureNum(renderer.textures!, game.map!);
    renderer.renderFrame(game.level!, setupFrame(player.mo, player.viewz), fb, {
      extralight: player.extralight,
      fixedcolormap: player.fixedcolormap,
      player: playerSpritesView(player),
    });
    return fb.hash();
  }

  /** The script in Node: what each step ends with. */
  function simulate(): Record<Step, Check> {
    const renderer = newRenderer();
    const game = new Game();
    game.pics = initPicAnimation(renderer.textures, renderer.flats);
    renderer.translation = game.pics.translation;
    game.levels = { maps: listMaps(wad!), load: (map) => loadLevel(wad!, map) };
    game.initNew(sk_medium, 'MAP07');
    for (let i = 0; i < 8; i++) giveWeapon(game.world!, game.player!, wp_bfg, false);
    toggleGodMode(game.player!);
    const builder = new TicCmdBuilder();
    const tic = (keys: Partial<GameKeys>): void => game.tick(builder.build({ ...noKeys(), ...keys }));
    const out = {} as Record<Step, Check>;
    for (const { name, at, tics, fire } of SCRIPT) {
      if (at) placePlayer(game.level!, game.player!, at.x * FRACUNIT, at.y * FRACUNIT, at.angle);
      for (let i = 0; i < tics; i++) tic({ fire });
      const monsters = monsterStatus(game.world!.thinkers);
      out[name] = {
        hash: frameHash(renderer, game),
        gametic: game.gametic,
        mancubi: monsters.filter((m) => m.type === 'MT_FATSO').length,
        floor: game.level!.sectors[176]!.floorheight / FRACUNIT,
        player: playerState(game.player!),
        stats: playerStats(game.player!),
        monsters,
      };
    }
    return out;
  }

  test('core: three dead change nothing; when the last one lands, the wall sinks', () => {
    const run = simulate();
    console.log(
      Object.entries(run)
        .map(([name, { gametic, mancubi, floor }]) => `${name.padEnd(10)}  tic ${String(gametic).padStart(3)}  mancubi alive ${mancubi}  wall top ${floor}`)
        .join('\n'),
    );
    expect([run.ready, run['three-dead'], run['last-dead']].map((c) => c.mancubi)).toEqual([4, 1, 0]);
    expect([run['three-dead'], run['last-dead'], run.wall].map((c) => c.floor)).toEqual([-200, -200, -200]);
    expect(run.sinking.floor).toBeLessThan(-200);
    expect(run.sinking.floor).toBeGreaterThan(-296);
    expect(run.open.floor).toBe(-296); // level with the floor around it
  });

  test('the browser goes the same way', async ({ page }) => {
    const run = simulate();
    await page.goto('/?paused=1&hud=0&map=MAP07&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate((w) => {
      for (let i = 0; i < 8; i++) window.__mcpDoom!.giveWeapon(w);
    }, wp_bfg);
    await page.evaluate(() => window.__mcpDoom!.setGodMode(true));
    for (const { name, at, tics, fire } of SCRIPT) {
      if (at) await page.evaluate(({ x, y, angle }) => window.__mcpDoom!.setPlayer(x, y, angle), at);
      if (fire) await page.keyboard.down('Control');
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
      if (fire) await page.keyboard.up('Control');
      expect(await page.evaluate(() => window.__mcpDoom!.gametic()), name).toBe(run[name].gametic);
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toEqual(run[name].stats);
      expect(await page.evaluate(() => window.__mcpDoom!.player()), name).toEqual(run[name].player);
      expect(await page.evaluate(() => window.__mcpDoom!.monsters()), name).toEqual(run[name].monsters);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      if (PICTURES.includes(name)) await page.locator('canvas').screenshot({ path: `docs/lessons/img/48c-boss-${name}.png`, style: HIDE_OVERLAYS });
    }
  });
});
