import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, sk_medium, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { FRACUNIT } from '../src/core/math/fixed';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { giveWeapon, placePlayer } from '../src/core/sim';
import { wp_shotgun } from '../src/core/sim/items';
import { loadIntermission } from '../src/core/ui/intermission';
import { listMaps } from '../src/core/wad';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const wadPath = (name: string): string => join(import.meta.dirname, '..', 'wads', name);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** The keys the script holds, and what they're called in each place. */
const KEYS = { fire: 'ControlLeft', forward: 'ArrowUp', use: 'Space' } as const satisfies Partial<Record<keyof GameKeys, string>>;
type Key = keyof typeof KEYS;

const [EAST, NORTH, WEST] = [0, 0x40000000, 0x80000000] as const;
/** Where to stand, which way to face, what to hold and for how many tics. */
type Stop = readonly [x: number, y: number, angle: number, key: Key | null, tics: number];

/** MAP01 in six seconds: three monsters shot, two items, all three secrets, and the exit switch. */
const MAP01_TOUR: readonly Stop[] = [
  [288, 224, EAST, 'fire', 60],
  [312, 112, WEST, 'forward', 12],
  [1328, -160, EAST, 'fire', 60],
  [1136, -256, EAST, 'forward', 12],
  [848, 784, EAST, 'fire', 60],
  [624, -608, EAST, null, 1],
  [1088, 475, EAST, null, 1],
  [472, -1352, EAST, null, 1],
  [216, -672, NORTH, null, 12],
];
const E1M1_EXIT: Stop = [-368, 1296, WEST, null, 1];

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
    giveWeapon(this.game.world!, this.game.player!, wp_shotgun, false);
  }

  async open(): Promise<void> {
    await this.page.goto(`/?paused=1&view=3d&wad=${this.file}&map=${this.map}`);
    await this.page.waitForFunction(() => window.__mcpDoom !== undefined);
    await this.page.evaluate(() => window.__mcpDoom!.whenReady());
    await this.page.locator('canvas').click(); // focus the page for the keyboard
    await this.page.evaluate((w) => window.__mcpDoom!.giveWeapon(w), wp_shotgun);
  }

  async tics(n: number, key: Key | null = null): Promise<void> {
    for (let i = 0; i < n; i++) this.game.tick(this.builder.build({ ...noKeys(), ...(key ? { [key]: true } : {}) }));
    if (key) await this.page.keyboard.down(KEYS[key]);
    await this.page.evaluate((count) => window.__mcpDoom!.runTics(count), n);
    if (key) await this.page.keyboard.up(KEYS[key]);
  }

  async visit([x, y, angle, key, tics]: Stop): Promise<void> {
    placePlayer(this.game.level!, this.game.player!, x * FRACUNIT, y * FRACUNIT, angle);
    await this.page.evaluate((at) => window.__mcpDoom!.setPlayer(...at), [x, y, angle] as const);
    await this.tics(tics, key);
  }

  /** Uses the switch, and lets go: the next tic starts the intermission. */
  async exit(): Promise<void> {
    await this.tics(1, 'use');
    await this.tics(1);
    expect(this.game.gamestate).toBe('intermission');
  }

  /** The page shows the same intermission as core draws. Saves a picture if it has a name. */
  async same(what: string, picture?: string): Promise<void> {
    const fb = new Framebuffer();
    this.game.intermission.drawer(fb, loadIntermission(this.wad));
    expect(await this.page.evaluate(() => window.__mcpDoom!.gamestate()), what).toEqual({ gamestate: 'intermission', next: this.game.next });
    expect(await this.page.evaluate(() => window.__mcpDoom!.framebufferHash()), what).toBe(fb.hash());
    if (picture) await this.page.locator('canvas').screenshot({ path: `docs/lessons/img/52b-${picture}.png`, style: HIDE_OVERLAYS });
  }
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the intermission', () => {
  test('MAP01: the figures count up, a press finishes them, another goes on to MAP02', async ({ page }) => {
    test.skip(!existsSync(wadPath('freedoom2.wad')), 'wads/freedoom2.wad not present (see wads/README.md)');
    const both = new Both(page, 'freedoom2.wad', 'MAP01');
    const { game } = both;
    await both.open();
    for (const stop of MAP01_TOUR) await both.visit(stop);
    await both.exit();
    await both.same('nothing counted yet');
    await expect(page.locator('#status')).toContainText('MAP01 finished: next, MAP02');
    await both.tics(150);
    expect(game.intermission.counts).toEqual({ stage: 6, kills: 16, items: 6, secrets: expect.any(Number), time: -1, par: -1 });
    await both.same('secrets climbing', 'counting');
    await both.tics(1, 'use');
    expect(game.intermission.counts).toEqual({ stage: 10, kills: 16, items: 6, secrets: 100, time: 6, par: 30 });
    await both.same('all in', 'stats');
    await both.tics(100);
    await both.same('it waits');
    await both.tics(1, 'use');
    await both.same('entering', 'entering');
    await both.tics(11);
    expect([game.gamestate, game.map]).toEqual(['level', 'MAP02']);
    expect(await page.evaluate(() => [window.__mcpDoom!.gamestate().gamestate, window.__mcpDoom!.map()])).toEqual(['level', 'MAP02']);
  });

  test('E1M1: the episode’s map comes between', async ({ page }) => {
    test.skip(!existsSync(wadPath('freedoom1.wad')), 'wads/freedoom1.wad not present (see wads/README.md)');
    const both = new Both(page, 'freedoom1.wad', 'E1M1');
    const { game } = both;
    await both.open();
    await both.visit(E1M1_EXIT);
    await both.exit();
    await both.tics(1, 'use');
    await both.same('stats', 'e1m1-stats');
    await both.tics(1);
    await both.tics(1, 'use');
    expect(game.intermission.screen).toBe('map');
    await both.same('the map');
    await both.tics(140 + 11);
    expect([game.gamestate, game.map]).toEqual(['level', 'E1M2']);
    expect(await page.evaluate(() => window.__mcpDoom!.map())).toBe('E1M2');
  });

  test('finishing a level from the automap: the next one starts in the 3D view', async ({ page }) => {
    test.skip(!existsSync(wadPath('freedoom2.wad')), 'wads/freedoom2.wad not present (see wads/README.md)');
    const both = new Both(page, 'freedoom2.wad', 'MAP01');
    await both.open();
    await both.visit(MAP01_TOUR.at(-1)!);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => window.__mcpDoom!.view().view)).toBe('automap');
    await both.exit();
    await page.keyboard.press('Tab'); // there's no map to look at now
    expect(await page.evaluate(() => window.__mcpDoom!.view().view)).toBe('3d');
    await both.same('the figures');
  });
});
