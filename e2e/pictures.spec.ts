import { expect, test } from '@playwright/test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HeadlessGame } from '../src/agent/HeadlessGame';
import { drawnEveryTic, type Picture } from '../src/agent/pictures';
import { MemoryRunStore } from '../src/agent/runStore';
import { emptyTicCmd, type GameKeys, sk_medium } from '../src/core/game';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { createAutomapView, drawAutomap, followPlayer } from '../src/core/ui/automap';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom
import { openHost } from '../src/platform/mcp/server';
import { encodePng } from '../src/platform/node/png';
import { MAP, SCRIPT, scriptCmds } from '../tools/headless-demo';

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const readWad = (): ArrayBuffer => new Uint8Array(readFileSync(FREEDOOM2)).buffer;

/** The browser keys for the script's. */
const KEYS: Partial<Record<keyof GameKeys, string>> = { forward: 'ArrowUp', turnLeft: 'ArrowLeft', turnRight: 'ArrowRight', speed: 'ShiftLeft', fire: 'ControlLeft' };

test.describe('pictures for an agent', () => {
  test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');

  test('the agent has seen just the walls a player at the browser has', async ({ page }) => {
    const headless = new HeadlessGame({ wad: readWad(), map: MAP });
    const playable = drawnEveryTic(headless);
    await page.goto(`/?map=${MAP}&view=3d&paused=1&hud=0&reveal=0`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard

    const cmds = scriptCmds(SCRIPT);
    for (const [i, { keys, tics }] of SCRIPT.entries()) {
      const codes = keys.map((key) => KEYS[key]!);
      for (const code of codes) await page.keyboard.down(code);
      // One at a time: the browser draws after each call, not each tic.
      await page.evaluate((n) => {
        for (let t = 0; t < n; t++) window.__mcpDoom!.runTics(1);
      }, tics);
      for (const code of codes) await page.keyboard.up(code);
      for (const cmd of cmds[i]!) playable.tick(cmd);
    }
    // One tic on the map, for it to find the player. It isn't drawn in 3D, in either.
    await page.evaluate(() => {
      window.__mcpDoom!.setView('automap');
      window.__mcpDoom!.runTics(1);
    });
    headless.tick(emptyTicCmd());

    const { level, player } = headless.game;
    const fb = new Framebuffer();
    const view = createAutomapView(level!, fb.width, fb.height);
    followPlayer(view, player!.mo);
    drawAutomap(fb, level!, view, player!.mo, false);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(fb.hash());
    expect(new Set(fb.pixels).size).toBeGreaterThan(3); // and it isn't blank
  });

  test('one moment of a run, three ways', async () => {
    const host = openHost({ wad: readWad(), store: new MemoryRunStore() });
    await host.start('MAP01', sk_medium);
    for (const slip of ['forward 30', 'forward 30', 'use, wait 30', 'forward 30', 'right 25']) await host.play(slip);
    const { screenshot, mapPicture } = host.table!;
    const save = (name: string, picture: Picture, scale: number): void => writeFileSync(`docs/lessons/img/66-${name}.png`, encodePng(picture, picture.palette, scale));
    save('original', screenshot('original'), 3); // enlarged to look at: the agent gets them as they are
    save('small', screenshot('small'), 6);
    save('map', mapPicture().picture, 3);
  });
});
