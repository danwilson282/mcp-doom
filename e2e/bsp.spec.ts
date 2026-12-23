import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { pointInSubsector } from '../src/core/render/bsp';
import { Framebuffer } from '../src/core/render/Framebuffer';
import {
  automapTicker,
  createAutomapView,
  drawAutomap,
  M_ZOOMIN,
  NO_CONTROLS,
  toggleSubsectorHighlight,
} from '../src/core/ui/automap';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** How long to hold the zoom key: enough to see the subsector clearly. */
const ZOOM_TICS = 40;

async function openPaused(page: Page): Promise<void> {
  await page.goto('/?paused=1&hud=0&view=automap');
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
  await page.locator('canvas').click(); // focus the page for the keyboard
}

const runTics = (page: Page, n: number): Promise<void> => page.evaluate((t) => window.__mcpDoom!.runTics(t), n);

/** Hold these keys (Playwright names → our game keys) for n tics. */
interface Step {
  keys: [playwright: string, game: keyof GameKeys][];
  tics: number;
}

/** Walk out of the start room: forward, then a turn and a run. Ends in a different sector. */
const WALK: Step[] = [
  { keys: [['ArrowUp', 'forward']], tics: 30 },
  { keys: [['ArrowLeft', 'turnLeft']], tics: 8 },
  {
    keys: [
      ['ArrowUp', 'forward'],
      ['ShiftLeft', 'speed'],
    ],
    tics: 25,
  },
  { keys: [], tics: 20 },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the subsector highlight on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;

  /** The same game in Node: the subsector and sector the shell must report, and the frame it must draw. */
  function simulate(script: Step[]) {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const view = createAutomapView(level, 320, 200);
    const builder = new TicCmdBuilder();
    for (const step of script) {
      const keys = noKeys();
      for (const [, k] of step.keys) keys[k] = true;
      for (let i = 0; i < step.tics; i++) {
        game.tick(builder.build(keys));
        automapTicker(view, game.player!.mo, NO_CONTROLS);
      }
    }
    toggleSubsectorHighlight(view);
    // The zoom tics are game tics too: the player may still be gliding.
    for (let i = 0; i < ZOOM_TICS; i++) {
      game.tick(builder.build(noKeys()));
      automapTicker(view, game.player!.mo, { ...NO_CONTROLS, zoomMul: M_ZOOMIN });
    }
    const fb = new Framebuffer();
    drawAutomap(fb, level, view, game.player!.mo);
    const sub = pointInSubsector(level, game.player!.mo.x, game.player!.mo.y);
    return {
      where: { subsector: level.subsectors.indexOf(sub), sector: level.sectors.indexOf(sub.sector) },
      hash: fb.hash(),
    };
  }

  /** Plays the script in the browser, turns the highlight on (B) and zooms in. */
  async function play(page: Page, script: Step[]): Promise<void> {
    await openPaused(page);
    for (const step of script) {
      for (const [key] of step.keys) await page.keyboard.down(key);
      await runTics(page, step.tics);
      for (const [key] of step.keys) await page.keyboard.up(key);
    }
    await page.keyboard.press('KeyB');
    await page.keyboard.down('Equal');
    await runTics(page, ZOOM_TICS);
    await page.keyboard.up('Equal');
  }

  test('at the start: the shell finds the same subsector and sector as core, and draws them', async ({ page }) => {
    await play(page, []);
    const expected = simulate([]);
    expect(await page.evaluate(() => window.__mcpDoom!.subsector())).toEqual(expected.where);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/16-subsector-start.png', style: HIDE_OVERLAYS });
  });

  test('after walking: the highlight has moved to the new subsector', async ({ page }) => {
    await play(page, WALK);
    const expected = simulate(WALK);
    const where = await page.evaluate(() => window.__mcpDoom!.subsector());
    expect(where).toEqual(expected.where);
    expect(where).not.toEqual(simulate([]).where); // it really moved
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
    // Lesson 16's screenshot (docs/lessons/img/16-subsector-walked.png) shows
    // this walk before heights: from Lesson 34 the player falls down a step on
    // the way and ends somewhere else, so it's no longer re-saved.
  });

  test('B again turns the highlight off', async ({ page }) => {
    await openPaused(page);
    const before = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    await page.keyboard.press('KeyB');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).not.toBe(before);
    await page.keyboard.press('KeyB');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(before);
  });
});
