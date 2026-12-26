import { expect, type Page, test } from '@playwright/test';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { shortWad } from '../test/helpers/shortWad';
import type { Host } from '../src/agent/host';
import { MemoryRunStore } from '../src/agent/runStore';
import { RESULTS_TICS } from '../src/agent/config/limits';
import { sk_medium } from '../src/core/game';
import type {} from '../src/platform/browser/control/main'; // types window.__control
import { type ControlRoom, openControlRoom } from '../src/platform/mcp/controlRoom';
import { openHost } from '../src/platform/mcp/server';

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const REMARK = 'Found the way out! Did you SEE that?';

/** Plays the video on the page, muted, and measures it. */
const measure = (page: Page) =>
  page.evaluate(async () => {
    const blob = await (await fetch(document.querySelector<HTMLAnchorElement>('#download')!.href)).blob();
    const video = document.createElement('video');
    video.muted = true;
    video.src = URL.createObjectURL(blob);
    const event = (name: string) => new Promise((resolve, reject) => {
      video.addEventListener(name, resolve, { once: true });
      video.addEventListener('error', () => reject(new Error(video.error?.message)), { once: true });
    });
    await event('loadeddata');
    video.currentTime = 0.001; // the first picture isn't painted until something asks for it
    await event('seeked');
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext('2d')!;
    const picture = (): Uint8ClampedArray => {
      ctx.drawImage(video, 0, 0, 320, 240);
      return ctx.getImageData(0, 0, 320, 240).data;
    };
    const first = picture();
    const colours = new Set<number>(); // roughly: 16 levels of each
    for (let i = 0; i < first.length; i += 4) colours.add(((first[i]! >> 4) << 8) | ((first[i + 1]! >> 4) << 4) | (first[i + 2]! >> 4));
    await video.play();
    await event('ended');
    /** How different the last picture is from the first, on average, out of 255. */
    const last = picture();
    const brightness = (data: Uint8ClampedArray): number => data.reduce((sum, value) => sum + value, 0) / data.length;
    const change = last.reduce((sum, value, i) => sum + Math.abs(value - first[i]!), 0) / first.length;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const lastPicture = canvas.toDataURL('image/png').split(',')[1]!;
    const samples = (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
    let loudest = 0;
    for (const sample of samples) loudest = Math.max(loudest, Math.abs(sample));
    return { type: blob.type, size: blob.size, width: video.videoWidth, height: video.videoHeight, seconds: video.currentTime, colours: colours.size, change, dimmer: brightness(last) / brightness(first), lastPicture, soundSeconds: samples.length / 48000, loudest };
  });

test.describe('the end of a level', () => {
  test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
  test.slow(); // it all happens in real time
  let room: ControlRoom;
  let host: Host;
  test.beforeEach(async () => {
    const store = new MemoryRunStore();
    const wad = shortWad(FREEDOOM2);
    host = openHost({ wad, store });
    room = await openControlRoom({ host, store, wad, maps: ['MAP01'], port: 0 });
  });
  test.afterEach(() => room.close());
  /** Just over three seconds: a wait, two shots, and out. */
  async function finishLevel(): Promise<number> {
    await host.play('wait 45');
    await host.play('wait 40, fire 10');
    await host.play('forward 35 + fire', { say: REMARK });
    expect(host.state).toBe('completed');
    return host.table!.run.attempts[0]!.tics;
  }

  test('shows the replay by itself, films it with its sound, and offers the video', async ({ page }) => {
    await host.identify('agent', { model: 'claude-opus-5-6', effort: 'high' });
    await page.goto(room.url);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('now')).toHaveText('The agent is thinking');
    const tics = await finishLevel();

    await expect(page.getByTestId('replay')).toContainText('Filming as it plays');
    await expect(page.getByTestId('end')).toBeHidden(); // nothing in the way of the film
    // How far it's got, going up.
    const bar = page.getByRole('progressbar', { name: 'Video' });
    const done = () => bar.evaluate((element) => (element as HTMLProgressElement).value);
    const early = await done();
    expect(early).toBeLessThan(0.7);
    await expect(page.getByTestId('replay')).toContainText(/Video: \d+%, ready in \d+:\d\d/);
    await expect.poll(done).toBeGreaterThan(early);
    const end = page.getByTestId('end');
    await expect(end).toContainText('Your video is ready', { timeout: 20_000 });
    await expect(bar).toBeHidden();
    expect(await page.evaluate(() => window.__control!.problem())).toBeNull();
    await page.screenshot({ path: 'docs/lessons/img/68-end-of-level.png' });

    const video = await measure(page);
    expect(video).toMatchObject({ width: 960, height: 720, type: expect.stringMatching(/^video\/(mp4|webm)/) });
    // The attempt, at least the two seconds it lingers, and the results.
    const least = tics / 35 + 2 + RESULTS_TICS / 35;
    for (const length of [video.seconds, video.soundSeconds]) {
      expect(length).toBeGreaterThan(least - 0.7);
      expect(length).toBeLessThan(least + 2.5);
    }
    writeFileSync('docs/lessons/img/69-video-results.png', Buffer.from(video.lastPicture, 'base64'));
    expect(video.dimmer).toBeLessThan(0.9); // the results, on a darkened picture
    expect((video.size * 60) / video.seconds).toBeLessThan(25e6); // a minute of it
    expect(video.colours).toBeGreaterThan(30); // a picture, not black
    expect(video.loudest).toBeGreaterThan(0.02);

    const downloading = page.waitForEvent('download');
    await end.getByRole('link', { name: 'Download the video' }).click();
    const file = await downloading;
    expect(file.suggestedFilename()).toMatch(/^mcp-doom-MAP01-difficulty-3-attempt-1-completed\.(mp4|webm)$/);
    expect(statSync(await file.path()).size).toBeGreaterThan(50_000);

    await end.getByRole('button', { name: 'Watch again' }).click();
    await expect(end).toBeHidden();
    await expect(page.getByTestId('replay')).toContainText('Filming as it plays');
    await page.getByRole('button', { name: 'Back to the game' }).click();
    await expect(end).toContainText('Opus 5.6, high effort finished the level!');
    await expect(end.getByText('Download the video')).toBeHidden(); // there's nothing to download yet
  });

  test('a page opened afterwards asks first, and the film starts at the start', async ({ page }) => {
    await host.start('MAP01', sk_medium);
    const tics = await finishLevel();
    await page.goto(room.url);
    const end = page.getByTestId('end');
    await expect(end).toContainText('The agent finished the level!');
    await expect(page.getByTestId('replay')).toBeHidden(); // a browser wouldn't let it make a sound yet
    const before = await page.evaluate(() => window.__control!.screenHash());
    await end.getByRole('button', { name: 'Watch the replay' }).click();
    // The user looks at another tab for three seconds. None of that is in the film.
    const hide = (hidden: boolean) =>
      page.evaluate((value) => {
        Object.defineProperty(document, 'hidden', { value, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    await expect(page.getByTestId('replay')).toContainText('Filming as it plays');
    await hide(true);
    const stood = await page.evaluate(() => window.__control!.shownTics());
    await page.waitForTimeout(3000);
    expect(await page.evaluate(() => window.__control!.shownTics())).toBe(stood);
    await hide(false);
    await expect(end).toContainText('Your video is ready', { timeout: 20_000 });
    expect(await page.evaluate(() => window.__control!.screenHash())).toBe(before);
    const { change, seconds, soundSeconds } = await measure(page);
    expect(change).toBeGreaterThan(5); // not the picture that was up before it
    for (const length of [seconds, soundSeconds]) expect(length).toBeLessThan(tics / 35 + 2 + RESULTS_TICS / 35 + 2.5);
  });

  // Safari does both of these when it won't start the sound.
  test('sound that never starts doesn’t hold up the replay for ever', async ({ page }) => {
    await page.addInitScript(() => {
      AudioContext.prototype.resume = () => new Promise(() => {});
    });
    await page.goto(room.url);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('now')).toHaveText('The agent is thinking');
    await finishLevel();
    const end = page.getByTestId('end');
    // By itself it won't show a silent one: a click may be all it needs.
    await expect(end).toContainText('The agent finished the level!', { timeout: 15_000 });
    await end.getByRole('button', { name: 'Watch the replay' }).click();
    await expect(end).toContainText('Your video is ready', { timeout: 25_000 });
    await expect(end).toContainText('no sound');
  });

  test('nor does a film the browser never finishes', async ({ page }) => {
    await page.addInitScript(() => {
      MediaRecorder.prototype.stop = () => {};
    });
    await page.goto(room.url);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('now')).toHaveText('The agent is thinking');
    await finishLevel();
    const end = page.getByTestId('end');
    await expect(end).toContainText('Finishing the video', { timeout: 20_000 });
    await expect(end).toContainText('couldn’t make the video', { timeout: 10_000 });
    await expect(end.getByRole('button', { name: 'Watch again' })).toBeVisible();
  });

  test('an earlier run’s replay ends on its results too; one that wasn’t finished has none', async ({ page }) => {
    await host.start('MAP01', sk_medium);
    const tics = await finishLevel();
    await host.start('MAP01', sk_medium);
    await host.play('wait 5');
    await page.goto(room.url);
    const watch = async (which: string, length: number): Promise<boolean> => {
      await page.getByRole('combobox', { name: 'Attempt' }).selectOption({ label: which });
      await page.getByRole('button', { name: 'Watch', exact: true }).click();
      await expect(page.getByTestId('replay')).toContainText('Filming');
      return page.evaluate((n) => {
        window.__control!.pause();
        window.__control!.runTics(n);
        return window.__control!.results();
      }, length);
    };
    // Past the last picture and the last words, by a second.
    expect(await watch(`MAP01 #1: completed, ${(tics / 35).toFixed(1)} s`, tics + 105 + 35)).toBe(true);
    await page.getByRole('button', { name: 'Back to the game' }).click();
    expect(await watch('MAP01 #1: unfinished, 0.1 s', 5 + 70 - 1)).toBe(false);
  });
});
