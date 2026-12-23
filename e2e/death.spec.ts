import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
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
import { monsterStatus, type MonsterStatus, placePlayer, type Player, playerSpritesView, playerState, type PlayerState, playerStats, type PlayerStats, states } from '../src/core/sim';
import { PST_DEAD, PST_LIVE, PST_REBORN } from '../src/core/sim/player';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { playerPalette } from '../src/core/ui/screenFlash';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * MAP01, medium skill. The player stands at (-48, -1184) with their back to
 * an imp and does nothing. The numbers are tics run:
 *
 * - 268: the imp's last claw: dead;
 * - 288: halfway down, turning round;
 * - 328: on the floor, facing the imp, the red faded;
 * - then use is held for two tics: the first asks to be reborn, the second
 *   loads the level again and runs its first tic.
 */
const SPOT = { x: -48, y: -1184, angle: 0xc0000000 };
const CHECKS = { killed: 268, falling: 288, fallen: 328, asked: 329, reborn: 330 } as const;
type CheckName = keyof typeof CHECKS;
/** The checks worth a picture for the lesson notes. */
const PICTURES: readonly CheckName[] = ['killed', 'falling', 'fallen', 'reborn'];

interface Check {
  hash: number;
  palette: number;
  player: PlayerState;
  stats: PlayerStats;
  monsters: MonsterStatus[];
  body: string;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('dying on MAP01 and starting again', () => {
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
    const game = new Game();
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.levels = { maps: ['MAP01'], load: (map) => loadLevel(wad!, map) };
    game.loadLevel(game.levels.load('MAP01'));
    placePlayer(game.level!, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle);
    const out = {} as Record<CheckName, Check>;
    const builder = new TicCmdBuilder();
    for (let tic = 1; tic <= CHECKS.reborn; tic++) {
      game.tick(builder.build({ ...noKeys(), use: tic > CHECKS.fallen }));
      for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
        if (when !== tic) continue;
        const player = game.player!;
        out[name] = {
          hash: frameHash(game.level!, player),
          palette: playerPalette(player),
          player: playerState(player),
          stats: playerStats(player),
          monsters: monsterStatus(game.world!.thinkers),
          body: states[player.mo.state]!.name,
        };
      }
    }
    return out;
  }

  test('core: the view sinks and turns to the imp, and use starts the level again', () => {
    const run = simulate();
    console.log(
      Object.entries(run)
        .map(([name, { player, stats, palette, body }]) =>
          `${String(CHECKS[name as CheckName]).padStart(4)} ${name.padEnd(7)}  health ${String(stats.health).padStart(3)}  eyes ${String(player.viewheight / FRACUNIT).padStart(2)} up  facing ${String(Math.round((player.angle / 2 ** 32) * 360)).padStart(3)}°  palette ${palette}  ${body}`)
        .join('\n'),
    );
    expect(run.killed.stats).toMatchObject({ health: 0, playerstate: PST_DEAD });
    expect(run.killed.palette).toBeGreaterThan(0);
    expect(run.falling.player.viewheight).toBe(21 * FRACUNIT);
    expect(run.fallen.player.viewheight).toBe(6 * FRACUNIT);
    expect(run.fallen.palette).toBe(0);
    expect(run.fallen.body).toBe('S_PLAY_DIE7');
    expect(run.asked.stats.playerstate).toBe(PST_REBORN);

    const fresh = new Game();
    fresh.loadLevel(loadLevel(wad!, 'MAP01'));
    expect(run.reborn.stats).toMatchObject({ health: 100, playerstate: PST_LIVE, killcount: 0 });
    const { x, y } = playerState(fresh.player!);
    expect(run.reborn.player).toMatchObject({ x, y });
    expect(run.reborn.monsters.length).toBe(monsterStatus(fresh.world!.thinkers).length);
  });

  async function open(page: Page, query: string): Promise<void> {
    await page.goto(`/?paused=1&hud=0&map=MAP01&${query}`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [SPOT.x, SPOT.y, SPOT.angle] as const);
  }

  test('the browser shows the same death and restart', async ({ page }) => {
    const run = simulate();
    await open(page, 'view=3d');
    let tic = 0;
    for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
      if (name === 'asked') await page.keyboard.down('Space');
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), when - tic);
      tic = when;
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toEqual(run[name].stats);
      expect(await page.evaluate(() => window.__mcpDoom!.player()), name).toEqual(run[name].player);
      expect(await page.evaluate(() => window.__mcpDoom!.monsters()), name).toEqual(run[name].monsters);
      expect(await page.evaluate(() => window.__mcpDoom!.view().palette), name).toBe(run[name].palette);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      if (PICTURES.includes(name)) await page.locator('canvas').screenshot({ path: `docs/lessons/img/47-death-${name}.png`, style: HIDE_OVERLAYS });
    }
  });

  test('dying closes the automap; with god mode (G) you don’t die at all', async ({ page }) => {
    await open(page, 'view=automap');
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), CHECKS.killed - 1);
    expect(await page.evaluate(() => window.__mcpDoom!.view().view)).toBe('automap');
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    expect(await page.evaluate(() => window.__mcpDoom!.view().view)).toBe('3d');

    await open(page, 'view=3d');
    await page.keyboard.press('g');
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), CHECKS.killed);
    expect(await page.evaluate(() => window.__mcpDoom!.stats())).toMatchObject({ health: 100, godmode: true, damagecount: 0 });
  });
});
