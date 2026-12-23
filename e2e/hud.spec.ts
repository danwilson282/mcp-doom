import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, sk_medium, TicCmdBuilder } from '../src/core/game';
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
import { placePlayer, type Player, playerSpritesView, playerState, type PlayerState, playerStats, type PlayerStats } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { type Font, loadFont } from '../src/core/ui/font';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * MAP01, medium skill. The player stands east of two armour bonuses, facing
 * west, and walks onto them: both are taken in the 12th tic. Then they
 * stand still while the message runs out.
 */
const SPOT = { x: -120, y: -928, angle: ANG180 };
const BONUS = 'Picked up an armor bonus.';
const SCRIPT = [
  { name: 'walking', tics: 8, forward: true, message: null },
  { name: 'almost', tics: 3, forward: false, message: null },
  { name: 'taken', tics: 1, forward: false, message: BONUS },
  { name: 'last-tic', tics: 139, forward: false, message: BONUS }, // 140 tics in all
  { name: 'gone', tics: 1, forward: false, message: null },
] as const;
type Step = (typeof SCRIPT)[number]['name'];
/** The steps worth a picture for the lesson notes. */
const PICTURES: readonly Step[] = ['last-tic', 'gone'];

interface Check {
  hash: number;
  message: string | null;
  player: PlayerState;
  stats: PlayerStats;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the HUD’s message on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  const font: Font | null = wad ? loadFont(wad) : null;

  /** What the shell draws for the player: the world, the weapon in hand, then the HUD. */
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
    game.hud.drawer(fb, font!, false);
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
    const builder = new TicCmdBuilder();
    const out = {} as Record<Step, Check>;
    for (const { name, tics, forward } of SCRIPT) {
      for (let i = 0; i < tics; i++) game.tick(builder.build({ ...noKeys(), forward }));
      out[name] = { hash: frameHash(game), message: game.hud.message, player: playerState(game.player!), stats: playerStats(game.player!) };
    }
    return out;
  }

  async function open(page: Page, query = ''): Promise<void> {
    await page.goto(`/?paused=1&statusbar=0&map=MAP01${query}`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  test('a pickup’s message shows for 140 tics, the same frames as core', async ({ page }) => {
    const run = simulate();
    await open(page, '&view=3d');
    await page.evaluate(({ x, y, angle }) => window.__mcpDoom!.setPlayer(x, y, angle), SPOT);
    for (const { name, tics, forward, message } of SCRIPT) {
      if (forward) await page.keyboard.down('ArrowUp');
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
      if (forward) await page.keyboard.up('ArrowUp');
      expect(run[name].message, name).toBe(message);
      expect(await page.evaluate(() => window.__mcpDoom!.message()), name).toBe(message);
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toEqual(run[name].stats);
      expect(await page.evaluate(() => window.__mcpDoom!.player()), name).toEqual(run[name].player);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      if (PICTURES.includes(name)) await page.locator('canvas').screenshot({ path: `docs/lessons/img/49-hud-${name}.png`, style: HIDE_OVERLAYS });
    }
  });

  test('the automap shows the map’s title', async ({ page }) => {
    await open(page);
    const withTitle = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/49-hud-automap.png', style: HIDE_OVERLAYS });
    await open(page, '&hud=0');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).not.toBe(withTitle);
  });
});
