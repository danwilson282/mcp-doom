import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawTextureBrowser } from '../src/core/render/debugViews';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadTextures } from '../src/core/render/textures';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** The textures this lesson photographs, by file name. */
const SHOTS = {
  multipatch: 'BIGDOOR1', // five patches: a door built from panels
  crates: 'CRATWIDE', // 21 patches: a wall of crates
  wide: 'COMPTALL', // 256 wide, nine patches
} as const;

async function openShell(page: Page, query: string): Promise<void> {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the texture browser on freedoom2.wad', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const textures = wad ? loadTextures(wad) : null;

  /** What core draws for texture n: the frame the shell must show. */
  function expectedHash(n: number): number {
    const fb = new Framebuffer();
    drawTextureBrowser(fb, textures!, n);
    return fb.hash();
  }

  test('pages through every wall texture, each frame matching core', async ({ page }) => {
    await openShell(page, '?view=textures&paused=1');
    expect(await page.evaluate(() => window.__mcpDoom!.texture())).toEqual({ index: 0, name: 'AASHITTY', count: 963 });

    const hashes = await page.evaluate(() => {
      const hook = window.__mcpDoom!;
      const count = hook.texture()!.count;
      return Array.from({ length: count }, (_, n) => {
        hook.setTexture(n);
        return hook.framebufferHash();
      });
    });
    expect(hashes).toHaveLength(963);
    expect(hashes).toEqual(textures!.textures.map((_, n) => expectedHash(n)));
  });

  test('← → step one texture, ↑ ↓ jump ten, wrapping at both ends', async ({ page }) => {
    await openShell(page, '?view=textures&paused=1');
    const index = async (): Promise<number> => (await page.evaluate(() => window.__mcpDoom!.texture()))!.index;
    await page.keyboard.press('ArrowRight');
    expect(await index()).toBe(1);
    await page.keyboard.press('ArrowDown');
    expect(await index()).toBe(11);
    await page.keyboard.press('ArrowUp');
    expect(await index()).toBe(1);
    await page.keyboard.press('ArrowUp');
    expect(await index()).toBe(954); // 1 − 10, wrapped: 963 − 9
    await page.keyboard.press('ArrowDown');
    expect(await index()).toBe(1); // and back past the end
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    expect(await index()).toBe(962);
    await page.keyboard.press('ArrowRight');
    expect(await index()).toBe(0);
    await page.keyboard.press('ArrowLeft');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expectedHash(962));
    // The arrows browse; they don't reach the game. Hold ↑ through a tic: no forward move.
    await page.keyboard.down('ArrowUp');
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    expect(await page.evaluate(() => window.__mcpDoom!.ticcmd().forwardmove)).toBe(0);
    await page.keyboard.up('ArrowUp');
  });

  test('?texture= opens a texture by name; screenshots for the notes', async ({ page }) => {
    for (const [what, name] of Object.entries(SHOTS)) {
      await openShell(page, `?view=textures&paused=1&texture=${name}`);
      const shown = await page.evaluate(() => window.__mcpDoom!.texture());
      expect(shown?.name).toBe(name);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expectedHash(shown!.index));
      await page.locator('canvas').screenshot({ path: `docs/lessons/img/23-texture-${what}.png`, style: HIDE_OVERLAYS });
    }
  });
});
