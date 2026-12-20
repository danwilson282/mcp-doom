import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawSpriteBrowser } from '../src/core/render/debugViews';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { initSprites } from '../src/core/render/sprites';
import { sprnames } from '../src/core/sim/info';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** The frames this lesson photographs: sprite, frame letter. */
const SHOTS = {
  imp: ['TROO', 'A'], // a monster's walking pose from all 8 sides, 3 of them mirrored
  'imp-attack': ['TROO', 'F'], // a later frame of the same set
  big: ['CYBR', 'A'], // too big for its box: shown shrunk
  barrel: ['BAR1', 'A'], // rotation 0: the same from every side
} as const;

async function openShell(page: Page, query: string): Promise<void> {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the sprite browser on freedoom2.wad', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const sprites = wad ? initSprites(wad, sprnames) : null;

  /** What core draws for sprite n, frame f: the frame the shell must show. */
  function expectedHash(n: number, f: number): number {
    const fb = new Framebuffer();
    drawSpriteBrowser(fb, sprites!, n, f);
    return fb.hash();
  }

  test('pages through every frame of every sprite, each matching core', async ({ page }) => {
    await openShell(page, '?view=sprites&paused=1');
    expect(await page.evaluate(() => window.__mcpDoom!.sprite())).toEqual({
      index: 0,
      name: 'TROO',
      frame: 0,
      numframes: 21,
      count: 138,
    });

    const hashes = await page.evaluate(() => {
      const hook = window.__mcpDoom!;
      const out: number[][] = [];
      for (let n = 0; n < hook.sprite()!.count; n++) {
        hook.setSprite(n, 0);
        out.push(
          Array.from({ length: hook.sprite()!.numframes }, (_, f) => {
            hook.setSprite(n, f);
            return hook.framebufferHash();
          }),
        );
      }
      return out;
    });
    expect(hashes.flat()).toHaveLength(628);
    expect(hashes).toEqual(sprites!.defs.map((d, n) => d.frames.map((_, f) => expectedHash(n, f))));
  });

  test('← → step through the sprites, ↑ ↓ through the frames, wrapping', async ({ page }) => {
    await openShell(page, '?view=sprites&paused=1');
    const shown = async () => {
      const s = (await page.evaluate(() => window.__mcpDoom!.sprite()))!;
      return [s.name, s.frame];
    };
    await page.keyboard.press('ArrowDown');
    expect(await shown()).toEqual(['TROO', 1]);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    expect(await shown()).toEqual(['TROO', 20]); // wrapped to frame U
    await page.keyboard.press('ArrowRight'); // a new sprite starts at frame A
    expect(await shown()).toEqual(['SHTG', 0]);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    expect(await shown()).toEqual(['TLP2', 0]); // wrapped to the last sprite
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expectedHash(137, 0));
    // The arrows browse; they don't reach the game. Hold ↑ through a tic: no forward move.
    await page.keyboard.down('ArrowUp');
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    expect(await page.evaluate(() => window.__mcpDoom!.ticcmd().forwardmove)).toBe(0);
    await page.keyboard.up('ArrowUp');
  });

  test('?sprite= and ?frame= open a frame by name; screenshots for the notes', async ({ page }) => {
    for (const [what, [name, letter]] of Object.entries(SHOTS)) {
      await openShell(page, `?view=sprites&paused=1&sprite=${name}&frame=${letter}`);
      const shown = (await page.evaluate(() => window.__mcpDoom!.sprite()))!;
      expect([shown.name, shown.frame]).toEqual([name, letter.charCodeAt(0) - 65]);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expectedHash(shown.index, shown.frame));
      await page.locator('canvas').screenshot({ path: `docs/lessons/img/29-sprite-${what}.png`, style: HIDE_OVERLAYS });
    }
  });
});
