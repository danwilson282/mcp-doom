import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { renderBspNode } from '../src/core/render/bsp';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { automapTicker, createAutomapView, drawAutomap, NO_CONTROLS, toggleVisitOrder } from '../src/core/ui/automap';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** How long to hold the turn-left key: about a third of a turn, from a standing start. */
const TURN_TICS = 14;

async function openPaused(page: Page): Promise<void> {
  await page.goto('/?paused=1&hud=0&view=automap');
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
  await page.locator('canvas').click(); // focus the page for the keyboard
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the visit-order heatmap on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;

  /** The same game in Node: turn left for `turnTics`, then the order and frame the shell must show. */
  function simulate(turnTics: number) {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const view = createAutomapView(level, 320, 200);
    const builder = new TicCmdBuilder();
    const keys = { ...noKeys(), turnLeft: true };
    for (let i = 0; i < turnTics; i++) {
      game.tick(builder.build(keys));
      automapTicker(view, game.player!.mo, NO_CONTROLS);
    }
    toggleVisitOrder(view);
    const fb = new Framebuffer();
    drawAutomap(fb, level, view, game.player!.mo);
    const order: number[] = [];
    renderBspNode(level, game.player!.mo, (s) => order.push(s));
    return { order, hash: fb.hash() };
  }

  /** Turns left in the browser for `turnTics`, then turns the heatmap on (O). */
  async function play(page: Page, turnTics: number): Promise<void> {
    await openPaused(page);
    if (turnTics > 0) {
      await page.keyboard.down('ArrowLeft');
      await page.evaluate((t) => window.__mcpDoom!.runTics(t), turnTics);
      await page.keyboard.up('ArrowLeft');
    }
    await page.keyboard.press('KeyO');
  }

  test('at the start: the shell walks the tree in the same order as core, and draws it', async ({ page }) => {
    await play(page, 0);
    const expected = simulate(0);
    expect(await page.evaluate(() => window.__mcpDoom!.visitOrder())).toEqual(expected.order);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/17-order-start.png', style: HIDE_OVERLAYS });
  });

  test('after turning on the spot: a different order and a different set culled', async ({ page }) => {
    await play(page, TURN_TICS);
    const expected = simulate(TURN_TICS);
    const order = await page.evaluate(() => window.__mcpDoom!.visitOrder());
    expect(order).toEqual(expected.order);
    expect(order![0]).toBe(simulate(0).order[0]); // still standing in the same subsector
    expect(new Set(order)).not.toEqual(new Set(simulate(0).order)); // but seeing a different part of the map
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/17-order-turned.png', style: HIDE_OVERLAYS });
  });

  test('O again turns the heatmap off', async ({ page }) => {
    await openPaused(page);
    const before = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    await page.keyboard.press('KeyO');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).not.toBe(before);
    await page.keyboard.press('KeyO');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(before);
  });
});
