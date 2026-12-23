import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { FRACUNIT } from '../src/core/math/fixed';
import { pointInSubsector } from '../src/core/render/bsp';
import { drawProjection } from '../src/core/render/debugViews';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { initViewTables, pointToX, setupFrame } from '../src/core/render/view';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** How long to hold the turn-left key: the same third of a turn as Lesson 17's screenshots. */
const TURN_TICS = 14;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the projection view on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const tables = initViewTables();

  /** The same game in Node: turn left for `turnTics`, then the frame the shell must show. */
  function simulate(turnTics: number) {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const builder = new TicCmdBuilder();
    const keys = { ...noKeys(), turnLeft: true };
    for (let i = 0; i < turnTics; i++) game.tick(builder.build(keys));
    const view = setupFrame(game.player!.mo, 0); // the markers don't use viewz
    const room = pointInSubsector(level, game.player!.mo.x, game.player!.mo.y).sector;
    const fb = new Framebuffer();
    drawProjection(fb, tables, view, level, room);
    return { hash: fb.hash(), level, view };
  }

  /** Opens the shell paused on the projection view, turning left for `turnTics` first. */
  async function play(page: Page, turnTics: number): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=projection');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
    if (turnTics > 0) {
      await page.keyboard.down('ArrowLeft');
      await page.evaluate((t) => window.__mcpDoom!.runTics(t), turnTics);
      await page.keyboard.up('ArrowLeft');
    }
  }

  test('at the start: the shell draws the same markers as core', async ({ page }) => {
    await play(page, 0);
    expect(await page.evaluate(() => window.__mcpDoom!.view().view)).toBe('projection');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(0).hash);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/18-projection-start.png', style: HIDE_OVERLAYS });
  });

  test('after turning left on the spot: the markers have moved, and still match core', async ({ page }) => {
    await play(page, TURN_TICS);
    const expected = simulate(TURN_TICS);
    const hash = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    expect(hash).toBe(expected.hash);
    expect(hash).not.toBe(simulate(0).hash);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/18-projection-turned.png', style: HIDE_OVERLAYS });
  });

  test('columnOf(x, y) gives the column of any map point, as core does', async ({ page }) => {
    await play(page, 0);
    const { level, view } = simulate(0);
    for (const v of level.vertexes.slice(0, 200)) {
      const x = v.x / FRACUNIT;
      const y = v.y / FRACUNIT;
      const column = await page.evaluate(([px, py]) => window.__mcpDoom!.columnOf(px!, py!), [x, y]);
      expect(column).toBe(pointToX(tables, view, v.x, v.y));
    }
  });
});
