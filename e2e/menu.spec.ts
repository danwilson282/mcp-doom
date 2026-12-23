import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { emptyTicCmd, Game } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { playerSpritesView } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { type Font, loadFont } from '../src/core/ui/font';
import { loadMenuGraphics } from '../src/core/ui/menu';
import { loadStatusBar, type StatusBarGraphics } from '../src/core/ui/statusbar';
import { loadTitlePictures } from '../src/core/ui/title';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);
const FREEDOOM1 = join(import.meta.dirname, '..', 'wads', 'freedoom1.wad');

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the title and the menus', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  const font: Font | null = wad ? loadFont(wad) : null;
  const bar: StatusBarGraphics | null = wad ? loadStatusBar(wad) : null;

  const pictures = wad ? loadTitlePictures(wad) : null;
  const menuGraphics = wad ? loadMenuGraphics(wad) : null;

  /** What the shell draws: the title, or the level with its bar and messages; then the menu. */
  function frameHash(game: Game): number {
    const fb = new Framebuffer();
    if (game.gamestate === 'demoscreen') game.title.drawer(fb, pictures!);
    else {
      const player = game.player!;
      fb.clear(STATUS_BAR_COLOR);
      renderer!.skytexture = skyTextureNum(renderer!.textures!, game.map!);
      renderer!.renderFrame(game.level!, setupFrame(player.mo, player.viewz), fb, {
        extralight: player.extralight,
        fixedcolormap: player.fixedcolormap,
        player: playerSpritesView(player),
      });
      game.statusbar.drawer(fb, bar!, player);
      game.hud.drawer(fb, font!, false);
    }
    game.menu.drawer(fb, menuGraphics!);
    return fb.hash();
  }

  /** The same boot in Node: at the title. */
  function boot(): Game {
    const game = new Game();
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.levels = { maps: listMaps(wad!), load: (map) => loadLevel(wad!, map) };
    game.startTitle();
    return game;
  }

  async function open(page: Page, query = ''): Promise<void> {
    await page.goto(`/?paused=1${query}`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  /** Runs `keys` then `tics` in both, and checks they show the same. */
  async function step(page: Page, game: Game, name: string, keys: readonly (readonly [browser: string, core: string])[], tics: number, picture = false): Promise<void> {
    for (const [browser, core] of keys) {
      await page.keyboard.press(browser);
      game.responder({ type: 'keydown', key: core });
    }
    for (let i = 0; i < tics; i++) game.tick(emptyTicCmd());
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
    expect(await page.evaluate(() => window.__mcpDoom!.gamestate().gamestate), name).toBe(game.gamestate);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(frameHash(game));
    if (picture) await page.locator('canvas').screenshot({ path: `docs/lessons/img/51a-${name}.png`, style: HIDE_OVERLAYS });
  }
  const ENTER = ['Enter', 'enter'] as const;
  const ESCAPE = ['Escape', 'escape'] as const;
  const DOWN = ['ArrowDown', 'down'] as const;

  test('boots to the title; New Game → Ultra-violence plays; quit comes back', async ({ page }) => {
    const game = boot();
    await open(page);
    await step(page, game, 'title', [], 1, true);
    await step(page, game, 'main-menu', [['x', 'x']], 1, true);
    await step(page, game, 'skill-menu', [ENTER, DOWN], 1, true);
    expect(await page.evaluate(() => window.__mcpDoom!.menu())).toEqual({ menu: 'skill', item: 3, message: null });
    await step(page, game, 'started', [ENTER], 20);
    expect(await page.evaluate(() => [window.__mcpDoom!.view().view, window.__mcpDoom!.map(), window.__mcpDoom!.world()!.skill])).toEqual(['3d', 'MAP01', 3]);
    await step(page, game, 'paused', [ESCAPE], 30, true);
    expect(game.leveltime).toBe(20); // the level waited
    await step(page, game, 'quit', [['q', 'q'], ENTER], 1, true);
    await step(page, game, 'title-again', [['y', 'y']], 1);
    expect(game.gamestate).toBe('demoscreen');
  });

  test('nightmare asks first, and n means no', async ({ page }) => {
    const game = boot();
    await open(page);
    await step(page, game, 'nightmare', [['x', 'x'], ENTER, ['n', 'n'], ENTER], 1, true);
    await step(page, game, 'refused', [['n', 'n']], 1);
    await step(page, game, 'accepted', [['x', 'x'], ENTER, ENTER, ['y', 'y']], 1);
    expect(await page.evaluate(() => window.__mcpDoom!.world()!.skill)).toBe(4);
  });

  test('the arrows move the skull, not the player; Tab is the automap', async ({ page }) => {
    await open(page, '&map=MAP01&view=3d');
    const player = () => page.evaluate(() => window.__mcpDoom!.player());
    await page.evaluate(() => window.__mcpDoom!.runTics(10));
    const before = await player();
    await page.keyboard.press('Escape');
    await page.keyboard.down('ArrowUp');
    await page.evaluate(() => window.__mcpDoom!.runTics(10));
    await page.keyboard.up('ArrowUp');
    expect(await player()).toEqual(before);
    expect(await page.evaluate(() => window.__mcpDoom!.menu())).toMatchObject({ menu: 'main', item: 1 });
    await page.keyboard.press('v'); // no debug keys behind a menu
    await page.keyboard.press('Escape');
    const view = () => page.evaluate(() => window.__mcpDoom!.view().view);
    expect(await view()).toBe('3d');
    await page.keyboard.press('Tab');
    expect(await view()).toBe('automap');
    await page.keyboard.press('Tab');
    expect(await view()).toBe('3d');
  });

  test('a WAD with episodes asks which one', async ({ page }) => {
    test.skip(!existsSync(FREEDOOM1), 'wads/freedoom1.wad not present (see wads/README.md)');
    await open(page, '&wad=freedoom1.wad');
    for (const key of ['x', 'Enter', '2']) await page.keyboard.press(key);
    expect(await page.evaluate(() => window.__mcpDoom!.menu())).toEqual({ menu: 'episode', item: 1, message: null });
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/51a-episode-menu.png', style: HIDE_OVERLAYS });
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    expect(await page.evaluate(() => window.__mcpDoom!.map())).toBe('E2M1');
  });
});
