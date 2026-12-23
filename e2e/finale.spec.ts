import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, sk_medium, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { FRACUNIT } from '../src/core/math/fixed';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { placePlayer } from '../src/core/sim';
import { loadFinale } from '../src/core/ui/finale';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const wadPath = (name: string): string => join(import.meta.dirname, '..', 'wads', name);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** The keys the script holds, and what they're called in each place. */
const KEYS = { forward: 'ArrowUp', use: 'Space' } as const satisfies Partial<Record<keyof GameKeys, string>>;
type Key = keyof typeof KEYS;

/** Facing the line that ends each level, a few steps short of it. */
const SOUTH = 0xc0000000;
const E1M8_EXIT = [992, 416, SOUTH] as const;
const MAP06_EXIT = [672, 1632, SOUTH] as const;

/** The game in Node and the page, given the same tics. */
class Both {
  readonly game = new Game();
  private readonly builder = new TicCmdBuilder();
  private readonly wad: Wad;

  constructor(
    private readonly page: Page,
    private readonly file: string,
    private readonly map: string,
  ) {
    this.wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath(file))).buffer);
    this.game.levels = { maps: listMaps(this.wad), load: (name) => loadLevel(this.wad, name) };
    this.game.initNew(sk_medium, map);
  }

  async open(): Promise<void> {
    await this.page.goto(`/?paused=1&view=3d&wad=${this.file}&map=${this.map}`);
    await this.page.waitForFunction(() => window.__mcpDoom !== undefined);
    await this.page.evaluate(() => window.__mcpDoom!.whenReady());
    await this.page.locator('canvas').click(); // focus the page for the keyboard
  }

  async tics(n: number, key: Key | null = null): Promise<void> {
    for (let i = 0; i < n; i++) this.game.tick(this.builder.build({ ...noKeys(), ...(key ? { [key]: true } : {}) }));
    if (key) await this.page.keyboard.down(KEYS[key]);
    await this.page.evaluate((count) => window.__mcpDoom!.runTics(count), n);
    if (key) await this.page.keyboard.up(KEYS[key]);
  }

  /** Walks over the line that ends the level. */
  async exit([x, y, angle]: readonly [x: number, y: number, angle: number]): Promise<void> {
    placePlayer(this.game.level!, this.game.player!, x * FRACUNIT, y * FRACUNIT, angle);
    await this.page.evaluate((at) => window.__mcpDoom!.setPlayer(...at), [x, y, angle] as const);
    for (let i = 0; i < 35 && this.game.gamestate === 'level'; i++) await this.tics(1, 'forward');
    expect(this.game.gamestate).not.toBe('level');
  }

  /** The page shows the same finale as core draws. Saves a picture if it has a name. */
  async same(what: string, picture?: string): Promise<void> {
    const fb = new Framebuffer();
    this.game.finale.drawer(fb, loadFinale(this.wad));
    expect(await this.page.evaluate(() => window.__mcpDoom!.gamestate()), what).toEqual({ gamestate: 'finale', next: this.game.next });
    expect(await this.page.evaluate(() => window.__mcpDoom!.framebufferHash()), what).toBe(fb.hash());
    if (picture) await this.page.locator('canvas').screenshot({ path: `docs/lessons/img/52c-${picture}.png`, style: HIDE_OVERLAYS });
  }
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the finale', () => {
  test('E1M8: the text types itself out, then the picture; it stays until the menu', async ({ page }) => {
    test.skip(!existsSync(wadPath('freedoom1.wad')), 'wads/freedoom1.wad not present (see wads/README.md)');
    const both = new Both(page, 'freedoom1.wad', 'E1M8');
    const { finale } = both.game;
    await both.open();
    await both.exit(E1M8_EXIT);
    await both.same('nothing typed yet');
    await expect(page.locator('#status')).toContainText('E1M8 finished: next, the end');
    await both.tics(600);
    await both.same('part-way', 'typing');
    await both.tics(100, 'use');
    expect(finale.stage).toBe('text'); // it can't be hurried
    await both.tics(1400);
    expect(finale.stage).toBe('picture');
    await both.same('the picture', 'picture');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.__mcpDoom!.menu())).not.toBeNull();
  });

  test('MAP06: a text on the way to MAP07', async ({ page }) => {
    test.skip(!existsSync(wadPath('freedoom2.wad')), 'wads/freedoom2.wad not present (see wads/README.md)');
    const both = new Both(page, 'freedoom2.wad', 'MAP06');
    const { game } = both;
    await both.open();
    await both.exit(MAP06_EXIT);
    for (const n of [1, 10]) {
      await both.tics(1);
      await both.tics(n, 'use');
    }
    expect(game.gamestate).toBe('intermission');
    await both.tics(2);
    await both.same('it begins');
    await expect(page.locator('#status')).toContainText('MAP06 finished: next, MAP07');
    await both.tics(1000);
    await both.same('all typed', 'map06');
    await both.tics(2, 'use');
    expect([game.gamestate, game.map]).toEqual(['level', 'MAP07']);
    expect(await page.evaluate(() => [window.__mcpDoom!.gamestate().gamestate, window.__mcpDoom!.map()])).toEqual(['level', 'MAP07']);
  });
});
