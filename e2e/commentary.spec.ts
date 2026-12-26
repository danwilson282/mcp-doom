import { expect, type Page, test } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryRunStore } from '../src/agent/runStore';
import { TITLE_TICS } from '../src/agent/config/limits';
import { sk_hard } from '../src/core/game';
import type {} from '../src/platform/browser/control/main'; // types window.__control
import { type ControlRoom, openControlRoom } from '../src/platform/mcp/controlRoom';
import { openHost } from '../src/platform/mcp/server';
import { MELT_TICS } from '../src/platform/browser/control/replay';
import { FileRunStore } from '../src/platform/node/runStore';

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const REMARK = 'Oh my GOSH, there’s a whole welcoming committee — and they’ve brought GUNS! 💅';

const captions = (page: Page) => page.evaluate(() => window.__control!.captions());
/** Stops the page's clock, so that only `runTics` moves it. */
const pause = (page: Page) => page.evaluate(() => window.__control!.pause());
const runTics = (page: Page, n: number) => page.evaluate((tics) => window.__control!.runTics(tics), n);
/** How long a replay takes to get to the game. */
const OPENING = TITLE_TICS + MELT_TICS;
const shownTics = (page: Page) => page.evaluate(() => window.__control!.shownTics());

test.describe('commentary and replays', () => {
  test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
  let room: ControlRoom;
  let runs = '';
  const wad = (): ArrayBuffer => new Uint8Array(readFileSync(FREEDOOM2)).buffer;
  test.beforeEach(() => {
    runs = mkdtempSync(join(tmpdir(), 'runs-'));
  });
  test.afterEach(async () => {
    await room.close();
    rmSync(runs, { recursive: true });
  });

  test('a comment shows live, and again at the same moment in the replay', async ({ page }) => {
    const store = new FileRunStore(runs);
    const host = openHost({ wad: wad(), store });
    room = await openControlRoom({ host, store, wad: wad(), maps: ['MAP01'], port: 0 });
    await page.goto(room.url);
    await page.waitForFunction(() => window.__control !== undefined);
    await pause(page);
    await host.start('MAP01', sk_hard);

    // Live. Two turns, then a remark with the third.
    for (const slip of ['forward 30', 'forward 30', 'use, wait 30']) await host.play(slip);
    const { tics } = host.table!.run.attempts[0]!;
    await host.play('forward 10', { say: REMARK });
    await expect.poll(() => page.evaluate(() => window.__control!.backlog())).toBe(tics + 10);
    await runTics(page, tics - 1);
    expect(await captions(page)).toEqual([null, null]);
    await runTics(page, 1);
    expect(await captions(page)).toEqual([REMARK, null]);
    await runTics(page, 10);
    const live = await page.evaluate(() => window.__control!.hash());

    // Again, from the recording.
    await page.reload(); // the list is read when the page opens
    await page.waitForFunction(() => window.__control !== undefined);
    await pause(page);
    await page.getByRole('combobox', { name: 'Attempt' }).selectOption({ index: 0 });
    await page.getByRole('button', { name: 'Watch' }).click();
    await expect(page.getByTestId('replay')).toContainText('MAP01');
    await expect.poll(() => shownTics(page)).toBe(0);
    await runTics(page, OPENING);
    expect(await shownTics(page)).toBe(0);
    await runTics(page, tics - 1);
    expect(await captions(page)).toEqual([null, null]);
    await runTics(page, 1);
    expect(await captions(page)).toEqual([REMARK, null]);
    await runTics(page, 5);
    await page.screenshot({ path: 'docs/lessons/img/67-replay.png' });
    await runTics(page, 5);
    expect(await page.evaluate(() => window.__control!.hash())).toBe(live);
    expect(await page.evaluate(() => window.__control!.problem())).toBeNull();
    await expect(page.getByTestId('replay')).toContainText('the end');
    await runTics(page, 105); // the game has stopped, and the caption still goes
    expect(await captions(page)).toEqual([null, null]);

    await page.getByRole('button', { name: 'Back to the game' }).click();
    await expect(page.getByTestId('replay')).toBeHidden();
    await expect(page.getByTestId('now')).toHaveText('The agent is thinking');
  });

  test('two comments close together are both on time, in a box each', async ({ page }) => {
    const store = new FileRunStore(runs);
    const host = openHost({ wad: wad(), store });
    await host.start('MAP01', sk_hard);
    for (const slip of ['forward 30', 'forward 30', 'use, wait 30']) await host.play(slip);
    const { tics } = host.table!.run.attempts[0]!;
    await host.play('forward 10', { say: REMARK });
    const { tics: next } = host.table!.run.attempts[0]!;
    const REPLY = 'Hello, boys! Which one of you is going to tell me where the TOILET is?';
    await host.play('forward 10', { say: REPLY });
    room = await openControlRoom({ host, store, wad: wad(), maps: ['MAP01'], port: 0 });
    await page.goto(room.url);
    await page.waitForFunction(() => window.__control !== undefined);
    await pause(page);
    await page.getByRole('combobox', { name: 'Attempt' }).selectOption({ index: 0 });
    await page.getByRole('button', { name: 'Watch' }).click();
    await expect(page.getByTestId('replay')).toContainText('MAP01');
    await runTics(page, OPENING + tics);
    expect(await captions(page)).toEqual([REMARK, null]);
    await runTics(page, next - tics);
    expect(await captions(page)).toEqual([REMARK, REPLY]);
    await runTics(page, 5);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/67-two-captions.png' });
    await runTics(page, 100 - (next - tics));
    expect(await captions(page)).toEqual([null, REPLY]); // each has its three seconds
  });

  test('a recording from another WAD isn’t offered', async ({ page }) => {
    const store = new FileRunStore(runs);
    const host = openHost({ wad: wad(), store });
    await host.start('MAP01', sk_hard);
    await host.play('forward 5');
    const [id] = await store.list();
    const file = join(runs, id!, 'attempt-1.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')) as object, wad: 5 }));
    // A page with no game of its own yet: an earlier run's recording.
    room = await openControlRoom({ host: openHost({ wad: wad(), store: new MemoryRunStore() }), store, wad: wad(), maps: ['MAP01'], port: 0 });
    const listed = page.waitForResponse(/recordings$/);
    await page.goto(room.url);
    expect(await (await listed).json()).toEqual([]);
    await expect(page.getByTestId('now')).toHaveText('The agent is waiting for you');
    await expect(page.getByRole('button', { name: 'Watch' })).toBeHidden();
  });

  test('a page left open picks up a new WAD', async ({ page }) => {
    const store = new MemoryRunStore();
    const open = (bytes: ArrayBuffer, port: number) => openControlRoom({ host: openHost({ wad: bytes, store }), store, wad: bytes, maps: ['MAP01'], port });
    room = await open(wad(), 0);
    await page.goto(room.url);
    await expect(page.getByTestId('now')).toHaveText('The agent is waiting for you');
    await room.close();
    await expect(page.getByTestId('now')).toHaveText('Agent disconnected');

    const other = wad();
    new Uint8Array(other)[other.byteLength - 1]! ^= 1; // the last letter of the last lump's name
    const reloaded = page.waitForEvent('load', { timeout: 20_000 });
    room = await open(other, Number(new URL(room.url).port));
    await reloaded;
    await expect(page.getByTestId('now')).toHaveText('The agent is waiting for you');
  });
});
