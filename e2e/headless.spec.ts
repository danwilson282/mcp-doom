import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GameKeys } from '../src/core/game';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom
import { createSession } from '../src/platform/node/Session';
import { MAP, SCRIPT, scriptCmds } from '../tools/headless-demo';

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** The browser keys for the script's. */
const KEYS: Partial<Record<keyof GameKeys, string>> = {
  forward: 'ArrowUp',
  turnLeft: 'ArrowLeft',
  turnRight: 'ArrowRight',
  speed: 'ShiftLeft',
  fire: 'ControlLeft',
};

test.describe('the headless session', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  test('the same keys give the same game and the same picture as the browser, to the pixel', async ({ page }) => {
    const session = createSession({ wad: new Uint8Array(readFileSync(FREEDOOM2)).buffer, map: MAP });
    await page.goto(`/?map=${MAP}&view=3d&paused=1`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard

    const cmds = scriptCmds(SCRIPT);
    const palettes = new Set<number>();
    for (const [i, { name, keys, tics }] of SCRIPT.entries()) {
      const codes = keys.map((key) => KEYS[key]!);
      for (const code of codes) await page.keyboard.down(code);
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), tics);
      for (const code of codes) await page.keyboard.up(code);

      const seen = session.step(cmds[i]!);
      palettes.add(seen.palette);
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toEqual(seen.stats);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(session.screenHash());
      // The file, decoded by the browser, against its own canvas.
      const png = Buffer.from(session.screenshot()).toString('base64');
      const different = await page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const ours = ctx.getImageData(0, 0, image.width, image.height).data;
        const shell = document.querySelector('canvas')!;
        const theirs = shell.getContext('2d')!.getImageData(0, 0, shell.width, shell.height).data;
        if (ours.length !== theirs.length) return -1;
        return ours.reduce((n, byte, at) => n + (byte === theirs[at] ? 0 : 1), 0);
      }, png);
      expect(different, name).toBe(0);
    }
    expect(palettes.size).toBeGreaterThan(1); // the pickup's flash: the palette is checked too
  });
});
