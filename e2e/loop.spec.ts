import { expect, test, type Page } from '@playwright/test';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

// The loop doesn't need a WAD: every test here runs with none, so they're the
// same on every machine.
async function openShell(page: Page, query = ''): Promise<void> {
  await page.goto(`/?wad=none.wad${query}`);
  await page.waitForFunction(() => window.__mcpDoom !== undefined);
  await page.evaluate(() => window.__mcpDoom!.whenReady());
}

const gametic = (page: Page): Promise<number> => page.evaluate(() => window.__mcpDoom!.gametic());

test('runs exactly 35 tics per second of (fake) time', async ({ page }) => {
  // Playwright's clock fakes performance.now and requestAnimationFrame together,
  // so 10 s of display refreshes happen instantly and exactly.
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await openShell(page);
  await page.clock.runFor(500); // a few frames so the loop's clock has started
  const before = await gametic(page);
  await page.clock.runFor(10_000);
  expect((await gametic(page)) - before).toBe(350);
  await page.clock.runFor(20_000); // the measured rate's sampling error shrinks to < 0.05
  await expect(page.locator('#tics')).toContainText(/tics\/s\s+35\.0/);
});

test('pausing stops the tics; resuming does not catch up the paused time', async ({ page }) => {
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await openShell(page);
  await page.evaluate(() => window.__mcpDoom!.pause());
  const before = await gametic(page);
  await page.clock.runFor(5000);
  expect(await gametic(page)).toBe(before);
  await page.evaluate(() => window.__mcpDoom!.resume());
  await page.clock.runFor(2000);
  expect((await gametic(page)) - before).toBeGreaterThanOrEqual(69); // ~2 s, not 7 s
  expect((await gametic(page)) - before).toBeLessThanOrEqual(70);
});

test('held keys become the next tic’s TicCmd', async ({ page }) => {
  await openShell(page, '&paused=1');
  await page.locator('canvas').click(); // focus the page
  await page.keyboard.down('Comma'); // strafe left
  await page.keyboard.down('Shift'); // run
  await page.keyboard.down('Control'); // fire
  await page.evaluate(() => window.__mcpDoom!.runTics(1));
  expect(await page.evaluate(() => window.__mcpDoom!.ticcmd())).toEqual({
    forwardmove: 0,
    sidemove: -40,
    angleturn: 0,
    buttons: 1,
  });
  await page.keyboard.up('Comma');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await page.evaluate(() => window.__mcpDoom!.runTics(1));
  expect(await page.evaluate(() => window.__mcpDoom!.ticcmd())).toEqual({
    forwardmove: 0,
    sidemove: 0,
    angleturn: 0,
    buttons: 0,
  });
});

test('?paused=1 starts at gametic 0 and runTics steps an exact count', async ({ page }) => {
  await openShell(page, '&paused=1');
  expect(await gametic(page)).toBe(0);
  await page.evaluate(() => window.__mcpDoom!.runTics(70));
  expect(await gametic(page)).toBe(70);
  await expect(page.locator('#tics')).toHaveText(
    ['gametic   70', 'tics/s    paused', 'cmd  fwd 0 side 0 turn 0 btn 0'].join('\n'),
  );
  await page.locator('#tics').screenshot({ path: 'docs/lessons/img/14-tic-overlay.png' });
});
