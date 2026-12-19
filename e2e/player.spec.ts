import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { Framebuffer } from '../src/core/render/Framebuffer';
import {
  automapTicker,
  type AutomapControls,
  createAutomapView,
  drawAutomap,
  F_PANINC,
  M_ZOOMIN,
  NO_CONTROLS,
  toggleFollow,
} from '../src/core/ui/automap';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** Opens the shell paused at tic 0, so every tic in a test is one we asked for. */
async function openPaused(page: Page): Promise<void> {
  await page.goto('/?paused=1');
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
  await page.locator('canvas').click(); // focus the page for the keyboard
}

const runTics = (page: Page, n: number): Promise<void> => page.evaluate((t) => window.__mcpDoom!.runTics(t), n);

/** One scripted step: hold these keys (Playwright names → our game keys) for n tics. */
interface Step {
  keys: [playwright: string, game: keyof GameKeys][];
  tics: number;
}

/** Walk, run while turning, strafe, let go: ~2.5 s of play. */
const SCRIPT: Step[] = [
  { keys: [['ArrowUp', 'forward']], tics: 35 },
  {
    keys: [
      ['ArrowUp', 'forward'],
      ['ShiftLeft', 'speed'],
      ['ArrowLeft', 'turnLeft'],
    ],
    tics: 12,
  },
  {
    keys: [
      ['ArrowUp', 'forward'],
      ['ShiftLeft', 'speed'],
    ],
    tics: 20,
  },
  { keys: [['Period', 'strafeRight']], tics: 10 },
  { keys: [], tics: 10 },
];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the player on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const bytes = hasFreedoom2 ? readFileSync(FREEDOOM2) : Buffer.alloc(0);
  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(bytes).buffer) : null;

  /** The same game run here in Node: what the shell must show, bit for bit. */
  function simulate(script: Step[], controls: AutomapControls = NO_CONTROLS, follow = true) {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const view = createAutomapView(level, 320, 200);
    if (!follow) toggleFollow(view);
    const builder = new TicCmdBuilder();
    for (const step of script) {
      const keys = noKeys();
      for (const [, k] of step.keys) keys[k] = true;
      for (let i = 0; i < step.tics; i++) {
        game.tick(builder.build(keys));
        automapTicker(view, game.player, controls);
      }
    }
    const fb = new Framebuffer();
    drawAutomap(fb, level, view, game.player);
    return { player: game.player!, hash: fb.hash() };
  }

  test('starts on the player 1 start, arrow drawn, before any tic', async ({ page }) => {
    await openPaused(page);
    expect(await page.evaluate(() => window.__mcpDoom!.player())).toEqual(simulate([]).player);
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const fb = new Framebuffer();
    drawAutomap(fb, level, createAutomapView(level, 320, 200), game.player);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(fb.hash());
  });

  test('held keys drive the player to the exact position core computes, and the map follows', async ({ page }) => {
    await openPaused(page);
    for (const step of SCRIPT) {
      for (const [key] of step.keys) await page.keyboard.down(key);
      await runTics(page, step.tics);
      for (const [key] of step.keys) await page.keyboard.up(key);
    }
    const expected = simulate(SCRIPT);
    const player = await page.evaluate(() => window.__mcpDoom!.player());
    expect(player).toEqual(expected.player);
    expect(player!.x).not.toBe(simulate([]).player.x); // it really moved
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);

    // At the starting zoom the arrow is ~3 pixels long (as in vanilla): zoom in ×4 for the notes.
    await page.keyboard.down('Equal');
    await runTics(page, 70);
    await page.keyboard.up('Equal');
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/15-player-moved.png', style: HIDE_OVERLAYS });
  });

  test('with follow off (F), the arrows pan the map instead of moving the player', async ({ page }) => {
    await openPaused(page);
    await page.keyboard.press('KeyF');
    await page.keyboard.down('ArrowRight');
    await runTics(page, 10);
    await page.keyboard.up('ArrowRight');
    expect(await page.evaluate(() => window.__mcpDoom!.player())).toEqual(simulate([]).player);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(
      simulate([{ keys: [], tics: 10 }], { ...NO_CONTROLS, panX: F_PANINC }, false).hash,
    );
  });

  test('zoom keys zoom once per tic while held', async ({ page }) => {
    await openPaused(page);
    await page.keyboard.down('Equal');
    await runTics(page, 15);
    await page.keyboard.up('Equal');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(
      simulate([{ keys: [], tics: 15 }], { ...NO_CONTROLS, zoomMul: M_ZOOMIN }).hash,
    );
  });
});
