import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { emptyTicCmd, Game, sk_medium } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { initViewTables, setupFrame } from '../src/core/render/view';
import { drawViewBorder, loadViewBorder, viewWindow } from '../src/core/render/viewWindow';
import { playerSpritesView } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { type Font, loadFont } from '../src/core/ui/font';
import { loadMenuGraphics } from '../src/core/ui/menu';
import { loadStatusBar, type StatusBarGraphics } from '../src/core/ui/statusbar';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the options menu', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  const font: Font | null = wad ? loadFont(wad) : null;
  const bar: StatusBarGraphics | null = wad ? loadStatusBar(wad) : null;

  const border = wad ? loadViewBorder(wad, true) : null;
  const menuGraphics = wad ? loadMenuGraphics(wad) : null;

  /** What the shell draws: the view at its size, the bar and messages, then the menu. */
  function frameHash(game: Game): number {
    const fb = new Framebuffer();
    const player = game.player!;
    const { screenblocks } = game.options;
    const at = viewWindow(screenblocks);
    fb.clear(STATUS_BAR_COLOR);
    drawViewBorder(fb, border!, at);
    const sized = renderer!.resized(initViewTables(at.width, at.height));
    sized.skytexture = skyTextureNum(sized.textures!, game.map!);
    sized.renderFrame(game.level!, setupFrame(player.mo, player.viewz), fb.subview(at.x, at.y), {
      extralight: player.extralight,
      fixedcolormap: player.fixedcolormap,
      player: playerSpritesView(player),
    });
    if (screenblocks < 11) game.statusbar.drawer(fb, bar!, player);
    game.hud.drawer(fb, font!, false);
    game.menu.drawer(fb, menuGraphics!);
    return fb.hash();
  }

  /** The same start in Node: on MAP01. */
  function boot(): Game {
    const game = new Game();
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.levels = { maps: listMaps(wad!), load: (map) => loadLevel(wad!, map) };
    game.initNew(sk_medium, 'MAP01');
    return game;
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&map=MAP01&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
  }
  const options = (page: Page) => page.evaluate(() => window.__mcpDoom!.options());
  const picture = (page: Page, name: string) =>
    page.locator('canvas').screenshot({ path: `docs/lessons/img/51b-${name}.png`, style: HIDE_OVERLAYS });

  test('the view’s size, and messages, change from the menu during play', async ({ page }) => {
    const game = boot();
    await open(page);
    const KEYS = { ArrowLeft: 'left', ArrowRight: 'right', Escape: 'escape', Enter: 'enter', o: 'o', s: 's', m: 'm' } as const;
    /** Presses the keys and runs a tic in both, and checks they show the same. */
    const step = async (name: string, ...keys: (keyof typeof KEYS)[]): Promise<void> => {
      for (const key of keys) {
        await page.keyboard.press(key);
        game.responder({ type: 'keydown', key: KEYS[key] });
      }
      game.tick(emptyTicCmd());
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
      expect(await options(page), name).toEqual(game.options);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(frameHash(game));
    };
    await step('start');
    await step('the options', 'Escape', 'o', 'Enter');
    await picture(page, 'options');
    await step('two sizes down', 's', 'ArrowLeft', 'ArrowLeft');
    await picture(page, 'options-small');
    await step('closed', 'Escape');
    for (let i = 0; i < 40; i++) game.tick(emptyTicCmd()); // the pistol comes up
    await page.evaluate(() => window.__mcpDoom!.runTics(40));
    await step('small, playing');
    await picture(page, 'small-view');
    await step('smallest', 'Escape', 'Enter', 's', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft');
    expect(game.options.screenblocks).toBe(3);
    await step('the whole screen', ...Array<'ArrowRight'>(9).fill('ArrowRight'), 'Escape');
    expect(game.options.screenblocks).toBe(11);
    await picture(page, 'full-screen');
    await step('messages off', 'Escape', 'Enter', 'm', 'm', 'Enter', 'Escape');
    expect(await page.evaluate(() => window.__mcpDoom!.message())).toBe('Messages OFF');
  });
});
