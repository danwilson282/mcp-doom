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
import { placePlayer, type Player, playerSpritesView, playerState, type PlayerState, playerStats, type PlayerStats, giveWeapon } from '../src/core/sim';
import { wp_shotgun } from '../src/core/sim/items';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { createAutomapView, drawAutomap } from '../src/core/ui/automap';
import { type Font, loadFont } from '../src/core/ui/font';
import { FACE_LUMPS, loadStatusBar, ST_Y, type StatusBarGraphics } from '../src/core/ui/statusbar';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * MAP01, medium skill. The player is given a shotgun and walks onto two
 * armour bonuses: a new weapon and a pickup, so the face grins. Then they're
 * put in front of an imp, facing away, and do nothing until it has killed
 * them. The script is one row per stretch of tics.
 */
const BONUSES = { x: -120, y: -928, angle: 0x80000000 };
const IMP = { x: -48, y: -1184, angle: 0xc0000000 };
const SCRIPT = [
  { name: 'fresh', at: BONUSES, tics: 1, forward: true },
  { name: 'bonuses', at: null, tics: 7, forward: true },
  { name: 'grin', at: null, tics: 42, forward: false },
  { name: 'hurt', at: IMP, tics: 50, forward: false },
  { name: 'worse', at: null, tics: 60, forward: false },
  { name: 'nearly-dead', at: null, tics: 60, forward: false },
  { name: 'dead', at: null, tics: 20, forward: false },
] as const;
type Step = (typeof SCRIPT)[number]['name'];
/** The steps worth a picture for the lesson notes. */
const PICTURES: readonly Step[] = ['grin', 'worse', 'dead'];

interface Check {
  hash: number;
  face: string;
  player: PlayerState;
  stats: PlayerStats;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the status bar on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  const font: Font | null = wad ? loadFont(wad) : null;
  const bar: StatusBarGraphics | null = wad ? loadStatusBar(wad) : null;

  /** What the shell draws for the player: the world, the weapon in hand, the status bar, then the HUD. */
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
    game.statusbar.drawer(fb, bar!, player);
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
    giveWeapon(game.world!, game.player!, wp_shotgun, false);
    const builder = new TicCmdBuilder();
    const out = {} as Record<Step, Check>;
    for (const { name, at, tics, forward } of SCRIPT) {
      if (at) placePlayer(game.level!, game.player!, at.x * FRACUNIT, at.y * FRACUNIT, at.angle);
      for (let i = 0; i < tics; i++) game.tick(builder.build({ ...noKeys(), forward }));
      out[name] = { hash: frameHash(game), face: FACE_LUMPS[game.statusbar.faceindex]!, player: playerState(game.player!), stats: playerStats(game.player!) };
    }
    return out;
  }

  async function open(page: Page, query = ''): Promise<void> {
    await page.goto(`/?paused=1&map=MAP01${query}`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  test('core: a grin, then bloodier with every claw, then dead (printed)', () => {
    const run = simulate();
    console.log(
      Object.entries(run)
        .map(([name, { face, stats }]) => `${name.padEnd(11)}  ${face.padEnd(8)}  health ${String(stats.health).padStart(3)}%  armour ${stats.armorpoints}%  bullets ${stats.ammo[0]}  shells ${stats.ammo[1]}`)
        .join('\n'),
    );
    expect(SCRIPT.map(({ name }) => run[name].face).slice(2)).toEqual(['STFEVL0', 'STFTR00', 'STFTR20', 'STFTR40', 'STFDEAD0']);
  });

  test('the browser draws the same bar at every step', async ({ page }) => {
    const run = simulate();
    await open(page, '&view=3d');
    await page.evaluate((w) => window.__mcpDoom!.giveWeapon(w), wp_shotgun);
    for (const { name, at, tics, forward } of SCRIPT) {
      if (at) await page.evaluate(({ x, y, angle }) => window.__mcpDoom!.setPlayer(x, y, angle), at);
      if (forward) await page.keyboard.down('ArrowUp');
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
      if (forward) await page.keyboard.up('ArrowUp');
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toEqual(run[name].stats);
      expect(await page.evaluate(() => window.__mcpDoom!.player()), name).toEqual(run[name].player);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      if (PICTURES.includes(name)) {
        await page.evaluate(() => window.__mcpDoom!.setPalette(0)); // without the red flash
        await page.locator('canvas').screenshot({ path: `docs/lessons/img/50-statusbar-${name}.png`, style: HIDE_OVERLAYS });
      }
    }
  });

  test('the automap ends where the bar starts', async ({ page }) => {
    const game = new Game();
    game.loadLevel(loadLevel(wad!, 'MAP01'));
    const fb = new Framebuffer();
    drawAutomap(fb, game.level!, createAutomapView(game.level!, fb.width, ST_Y), game.player!.mo);
    game.statusbar.drawer(fb, bar!, game.player!);
    game.hud.drawer(fb, font!, true);
    await open(page);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(fb.hash());
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/50-statusbar-automap.png', style: HIDE_OVERLAYS });
  });
});
