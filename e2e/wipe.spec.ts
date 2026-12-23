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
import { Wipe } from '../src/core/ui/wipe';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the screen melt', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  const font: Font | null = wad ? loadFont(wad) : null;
  const bar: StatusBarGraphics | null = wad ? loadStatusBar(wad) : null;

  const pictures = wad ? loadTitlePictures(wad) : null;
  const menuGraphics = wad ? loadMenuGraphics(wad) : null;

  /** What the shell draws when it isn't melting: the title, or the level with its bar and messages. */
  function drawGame(game: Game, fb: Framebuffer): void {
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

  /** The shell in Node: a screen, the game and the melt, a tic and a frame at a time. */
  class Shell {
    readonly game = boot();
    readonly fb = new Framebuffer();
    wipe: Wipe | null = null;

    render(): void {
      const { game, fb } = this;
      if (!this.wipe) {
        const start = game.wipes ? new Framebuffer(320, 200, fb.pixels.slice()) : null;
        drawGame(game, fb);
        game.wiped();
        if (start) this.wipe = new Wipe(start, fb, game.rng);
      }
      this.wipe?.drawer(fb);
      game.menu.drawer(fb, menuGraphics!);
    }

    tics(n: number): void {
      for (let i = 0; i < n; i++) {
        if (!this.wipe) this.game.tick(emptyTicCmd());
        else if (this.wipe.ticker()) this.wipe = null;
      }
      this.render();
    }
  }

  test('the title melts to the level, which waits; quitting melts back', async ({ page }) => {
    const shell = new Shell();
    shell.render();
    await page.goto('/?paused=1&wipe=1');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    const KEYS = { x: 'x', Enter: 'enter', Escape: 'escape', q: 'q', y: 'y' } as const;
    /** Presses keys then runs tics in both, and checks they show the same. */
    const step = async (name: string, keys: (keyof typeof KEYS)[], tics: number, picture = false): Promise<void> => {
      for (const key of keys) {
        await page.keyboard.press(key);
        shell.game.responder({ type: 'keydown', key: KEYS[key] });
        shell.render();
      }
      shell.tics(tics);
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
      expect(await page.evaluate(() => window.__mcpDoom!.melting()), name).toBe(shell.wipe !== null);
      expect(await page.evaluate(() => window.__mcpDoom!.gametic()), name).toBe(shell.game.gametic);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(shell.fb.hash());
      if (picture) await page.locator('canvas').screenshot({ path: `docs/lessons/img/52a-melt-${name}.png`, style: HIDE_OVERLAYS });
    };
    await step('title', [], 1);
    expect(shell.wipe).toBeNull(); // the first picture just appears
    await step('begins', ['x', 'Enter', 'Enter'], 1);
    expect([shell.wipe !== null, shell.game.leveltime]).toEqual([true, 1]);
    await step('early', [], 14, true);
    await step('halfway', [], 10, true);
    await step('nearly', [], 10);
    expect(shell.game.leveltime).toBe(1); // the level hasn't moved
    await step('over', [], 12);
    expect(shell.wipe).toBeNull();
    expect(shell.game.leveltime).toBeGreaterThan(1);
    await step('playing', [], 30);
    await step('quits', ['Escape', 'q', 'Enter', 'y'], 20, true);
    expect([shell.wipe !== null, shell.game.gamestate]).toEqual([true, 'demoscreen']);
    await step('title again', [], 30);
    expect(shell.wipe).toBeNull();
  });

  test('played normally, it melts by itself; ?wipe=0 stops it', async ({ page }) => {
    /** Starts a game, and says whether the screen was melting right after. */
    const melts = async (query: string): Promise<boolean> => {
      await page.goto(`/${query}`);
      await page.waitForFunction(() => window.__mcpDoom !== undefined);
      await page.evaluate(() => window.__mcpDoom!.whenReady());
      return page.evaluate(() => {
        window.__mcpDoom!.loadMap('MAP01');
        return window.__mcpDoom!.melting();
      });
    };
    expect(await melts('')).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__mcpDoom!.melting())).toBe(false);
    expect(await melts('?wipe=0')).toBe(false);
    expect(await melts('?paused=1')).toBe(false);
  });
});
