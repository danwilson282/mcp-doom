import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ANG180 } from '../src/core/math/angle';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const hasFreedoom2 = existsSync(join(import.meta.dirname, '..', 'wads', 'freedoom2.wad'));

test.describe('sound effects', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  test('locked until a key is pressed; then a shot reaches the speakers, and so do a door and a pickup', async ({ page }) => {
    // Listen in on whatever's connected to the speakers.
    await page.addInitScript(() => {
      const connect = Reflect.get(AudioNode.prototype, 'connect') as (this: AudioNode, to: AudioNode) => AudioNode;
      Object.defineProperty(AudioNode.prototype, 'connect', {
        value(this: AudioNode, to: AudioNode) {
          if (to instanceof AudioDestinationNode) {
            const analyser = to.context.createAnalyser();
            analyser.fftSize = 32768;
            connect.call(this, analyser);
            Object.assign(globalThis, {
              loudest: () => {
                const data = new Float32Array(analyser.fftSize);
                analyser.getFloatTimeDomainData(data);
                return data.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
              },
            });
          }
          return connect.call(this, to);
        },
      });
    });
    const audio = () => page.evaluate(() => window.__mcpDoom!.audio());
    const loudest = () => page.evaluate(() => (Reflect.get(globalThis, 'loudest') as () => number)());
    const tics = (n: number) => page.evaluate((count) => window.__mcpDoom!.runTics(count), n);
    /** The sounds played by holding `key` for `n` tics, standing at a spot. */
    const heard = async (key: string, n: number, spot?: readonly [number, number, number]) => {
      if (spot) await page.evaluate((at) => window.__mcpDoom!.setPlayer(...at), spot);
      const before = (await audio()).played.length;
      await page.keyboard.down(key);
      await tics(n);
      await page.keyboard.up(key);
      return (await audio()).played.slice(before);
    };

    await page.goto('/?paused=1&map=MAP01&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    expect(await audio()).toEqual({ state: 'locked', played: [] });
    await page.keyboard.press('Shift');
    await expect.poll(async () => (await audio()).state).toBe('running');
    expect(await loudest()).toBe(0);

    await tics(20); // the pistol comes up
    expect(await heard('ControlLeft', 6)).toEqual(['pistol']);
    await expect.poll(loudest).toBeGreaterThan(0.05);

    // The same spots as doors.spec.ts (a blazing door) and pickups.spec.ts (two armour bonuses).
    expect(await heard('Space', 2, [760, -160, ANG180])).toEqual(['bdopn']);
    expect(await heard('ArrowUp', 12, [-120, -928, ANG180])).toEqual(['itemup', 'itemup']);
  });

  test('?sound=0 keeps quiet', async ({ page }) => {
    await page.goto('/?paused=1&map=MAP01&view=3d&sound=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.keyboard.press('Shift');
    await page.evaluate(() => window.__mcpDoom!.runTics(20));
    expect(await page.evaluate(() => window.__mcpDoom!.audio())).toEqual({ state: 'locked', played: [] });
  });
});
