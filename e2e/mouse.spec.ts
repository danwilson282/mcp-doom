import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const hasFreedoom2 = existsSync(join(import.meta.dirname, '..', 'wads', 'freedoom2.wad'));

// The whole browser, headless: Playwright's cut-down one refuses pointer lock.
test.use({ channel: 'chromium', viewport: { width: 1600, height: 1200 } });

test('a click takes the mouse; it turns by the sensitivity, and Escape gives it back and opens the menu', async ({ page }) => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');
  await page.goto('/?paused=1&map=MAP01&view=3d');
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
  const locked = () => page.evaluate(() => window.__mcpDoom!.mouseLocked());
  const tic = async () => {
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    return page.evaluate(() => window.__mcpDoom!.ticcmd());
  };
  let x = 800;
  // The browser hands movements over when it next draws, so wait for each to arrive.
  await page.evaluate(() => window.addEventListener('mousemove', (e) => (document.body.dataset.x = String(Number(document.body.dataset.x ?? 0) + e.movementX))));
  const moved = () => page.evaluate(() => Number(document.body.dataset.x ?? 0));
  /** Moves the mouse 10 pixels to the right, and returns the next tic's cmd. */
  const nudge = async () => {
    x += 10;
    const before = await moved();
    await page.mouse.move(x, 600);
    await expect.poll(moved).toBe(before + 10);
    return tic();
  };
  const take = async () => {
    await page.mouse.click(x, 600);
    await expect.poll(locked).toBe(true);
    await tic();
  };

  await page.mouse.move(x, 600);
  expect((await nudge()).angleturn).toBe(0); // not ours yet
  await take();
  expect(await nudge()).toMatchObject({ angleturn: -320, buttons: 0 }); // the click that took it didn't fire
  await page.mouse.down();
  expect((await nudge()).buttons).toBe(1);
  await page.mouse.up();
  expect((await nudge()).buttons).toBe(0);

  await page.keyboard.press('Escape');
  await expect.poll(locked).toBe(false);
  expect(await page.evaluate(() => window.__mcpDoom!.menu())).toMatchObject({ menu: 'main' });
  for (const key of ['o', 'Enter', 's', 'ArrowDown', ...Array<string>(6).fill('ArrowRight'), 'Escape']) await page.keyboard.press(key);
  expect(await page.evaluate(() => window.__mcpDoom!.options().mouseSensitivity)).toBe(9);
  expect(await page.evaluate(() => window.__mcpDoom!.menu())).toBeNull();
  await page.waitForTimeout(1500); // a browser won't give the mouse back straight after Escape
  await take();
  expect((await nudge()).angleturn).toBe(-448);
});
