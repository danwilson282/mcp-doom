import { expect, type Page, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { levelMusic, loadSong, type Song } from '../src/core/audio';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Levels whose music we measure: all 32 would take a minute. */
const SAMPLE = ['MAP01', 'MAP02', 'MAP15'];

/** Listens in on everything connected to the speakers: `loudest()` is the peak of the last 0.7 seconds. */
async function listenIn(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const connect = Reflect.get(AudioNode.prototype, 'connect') as (this: AudioNode, to: AudioNode) => AudioNode;
    const taps: AnalyserNode[] = [];
    Object.defineProperty(AudioNode.prototype, 'connect', {
      value(this: AudioNode, to: AudioNode | AudioParam) {
        if (to instanceof AudioDestinationNode && to.context instanceof AudioContext) {
          const tap = to.context.createAnalyser();
          tap.fftSize = 32768;
          connect.call(this, tap);
          taps.push(tap);
        }
        return connect.call(this, to as AudioNode);
      },
    });
    Object.assign(globalThis, {
      loudest: () =>
        Math.max(
          0,
          ...taps.map((tap) => {
            const data = new Float32Array(tap.fftSize);
            tap.getFloatTimeDomainData(data);
            return data.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
          }),
        ),
    });
  });
  return () => page.evaluate(() => (Reflect.get(globalThis, 'loudest') as () => number)());
}

/** Plays the first `seconds` of a song on our synth, as fast as the computer can, and measures what comes out. */
function render(page: Page, song: Song, seconds: number) {
  return page.evaluate(
    async ({ events, length }) => {
      const module = '/src/platform/browser/simpleSynth.ts';
      const { SimpleSynth } = (await import(module)) as typeof import('../src/platform/browser/simpleSynth');
      const ctx = new OfflineAudioContext(2, length * 44100, 44100);
      const synth = new SimpleSynth(ctx, ctx.destination);
      for (const e of events) if (e.time < length) synth.play(e, e.time);
      const buffer = await ctx.startRendering();
      const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)];
      let peak = 0;
      let sum = 0;
      let crossings = 0; // upwards through zero: one for each wave of a pure tone
      left.forEach((v, i) => {
        peak = Math.max(peak, Math.abs(v), Math.abs(right[i]!));
        sum += v * v;
        if (v >= 0 && (left[i - 1] ?? 0) < 0) crossings++;
      });
      return { peak, average: Math.sqrt(sum / left.length), hertz: crossings / length };
    },
    { events: [...song.events], length: seconds },
  );
}

test.describe('music', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');
  const ready = async (page: Page, url: string) => {
    await page.goto(url);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
  };
  const music = (page: Page) => page.evaluate(() => window.__mcpDoom!.music());

  test('silent until a key is pressed, then the level’s music reaches the speakers; another level, another song', async ({ page }) => {
    const loudest = await listenIn(page);
    await ready(page, '/?map=MAP01&view=3d&nomonsters=1');
    expect(await music(page)).toEqual({ wanted: 'D_RUNNIN', playing: null, synth: null });
    await page.keyboard.press('Shift');
    await expect.poll(() => music(page)).toEqual({ wanted: 'D_RUNNIN', playing: 'D_RUNNIN', synth: 'fm' });
    await expect.poll(loudest).toBeGreaterThan(0.02);
    await page.evaluate(() => window.__mcpDoom!.loadMap('MAP02'));
    await expect.poll(() => music(page)).toEqual({ wanted: 'D_STALKS', playing: 'D_STALKS', synth: 'fm' });
    await expect.poll(loudest).toBeGreaterThan(0.02);
  });

  test('P stops the game, and its music, until it’s pressed again', async ({ page }) => {
    const loudest = await listenIn(page);
    await ready(page, '/?map=MAP01&view=3d&nomonsters=1');
    await page.keyboard.press('Shift');
    await expect.poll(loudest).toBeGreaterThan(0.02);
    await page.keyboard.press('p');
    await expect.poll(loudest).toBe(0);
    await page.keyboard.press('p');
    await expect.poll(loudest).toBeGreaterThan(0.02);
  });

  test('the title has its own; ?music=0 has none, but still has sound effects', async ({ page }) => {
    await ready(page, '/');
    await page.keyboard.press('Shift');
    await expect.poll(() => music(page)).toEqual({ wanted: 'D_DM2TTL', playing: 'D_DM2TTL', synth: 'fm' });
    await ready(page, '/?map=MAP01&view=3d&music=0');
    await page.keyboard.press('Shift');
    await expect.poll(() => page.evaluate(() => window.__mcpDoom!.audio().state)).toBe('running');
    await page.waitForTimeout(300);
    expect(await music(page)).toEqual({ wanted: 'D_RUNNIN', playing: null, synth: null });
  });

  test('?synth=simple plays it on Lesson 55b’s synth instead', async ({ page }) => {
    const loudest = await listenIn(page);
    await ready(page, '/?map=MAP01&view=3d&nomonsters=1&synth=simple');
    await page.keyboard.press('Shift');
    await expect.poll(() => music(page)).toEqual({ wanted: 'D_RUNNIN', playing: 'D_RUNNIN', synth: 'simple' });
    await expect.poll(loudest).toBeGreaterThan(0.02);
  });

  test('the simple synth is in tune, and bends', async ({ page }) => {
    await ready(page, '/?paused=1');
    const flute = { time: 0, channel: 0, type: 'program', program: 73 } as const;
    const a = { time: 0, channel: 0, type: 'on', note: 69, velocity: 127 } as const;
    const plain = await render(page, { length: 2, events: [flute, a] }, 2);
    expect(Math.abs(plain.hertz - 440)).toBeLessThan(2);
    const bent = await render(page, { length: 2, events: [flute, { time: 0, channel: 0, type: 'bend', value: 0 }, a] }, 2);
    expect(Math.abs(bent.hertz - 392)).toBeLessThan(2); // two semitones down: G
  });

  test('on the simple synth, real songs are audible, and never so loud they distort (printed)', async ({ page }) => {
    await ready(page, '/?paused=1');
    const wad = Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer);
    const rows: string[] = [];
    for (const map of SAMPLE) {
      const lump = levelMusic(map)!;
      const { peak, average } = await render(page, loadSong(wad, lump)!, 10);
      rows.push(`${map}  ${lump.padEnd(9)} peak ${peak.toFixed(2)}  average ${average.toFixed(3)}`);
      expect.soft(peak, lump).toBeLessThan(0.6); // the rest is for the sound effects
      expect.soft(average, lump).toBeGreaterThan(0.005);
    }
    console.log(rows.join('\n'));
  });
});
