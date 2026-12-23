import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG180, ANG270, ANG90 } from '../src/core/math/angle';
import { FRACUNIT } from '../src/core/math/fixed';
import { placePlayer } from '../src/core/sim';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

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

    await page.goto('/?paused=1&map=MAP01&view=3d&nomonsters=1'); // or the shot would wake one
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    expect(await audio()).toMatchObject({ state: 'locked', played: [], channels: Array(8).fill(null) });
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

  for (const { name, spot, wait, press, hold, tics, expected } of [
    // The spots of lifts.spec.ts and chase.spec.ts.
    { name: 'a lift', spot: [1088, 478, ANG90], wait: 0, press: 'forward', hold: 6, tics: 160, expected: ['pstart', 'pstop'] },
    // A shot on tic 20 wakes some zombies, and one comes round the corner and shoots.
    { name: 'monsters', spot: [1680, -80, 0], wait: 20, press: 'fire', hold: 1, tics: 420, expected: ['posit3', 'posact', 'plpain'] },
  ] as const) {
    test(`${name}: the browser asks for the same sounds as the same game in Node`, async ({ page }) => {
      const level = loadLevel(Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer), 'MAP01');
      const game = new Game();
      game.loadLevel(level);
      placePlayer(level, game.player!, spot[0] * FRACUNIT, spot[1] * FRACUNIT, spot[2]);
      const builder = new TicCmdBuilder();
      const asked: string[] = [];
      for (let tic = 0; tic < tics; tic++) {
        game.tick(builder.build({ ...noKeys(), [press]: tic >= wait && tic < wait + hold }));
        asked.push(...game.sounds.map(({ sfx }) => sfx));
      }
      console.log(`${name}: ${asked.join(' ')}`);
      expect(asked).toEqual(expect.arrayContaining([...expected]));
      expect(asked.length).toBeLessThan(100); // all the hook remembers

      await page.goto('/?paused=1&map=MAP01&view=3d');
      await page.waitForFunction(() => window.__mcpDoom !== undefined);
      await page.evaluate(() => window.__mcpDoom!.whenReady());
      await page.keyboard.press('Shift');
      await expect.poll(() => page.evaluate(() => window.__mcpDoom!.audio().state)).toBe('running');
      await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), spot);
      const run = (n: number) => page.evaluate((count) => window.__mcpDoom!.runTics(count), n);
      const key = press === 'fire' ? 'ControlLeft' : 'ArrowUp';
      await run(wait);
      await page.keyboard.down(key);
      await run(hold);
      await page.keyboard.up(key);
      await run(tics - wait - hold);
      expect(await page.evaluate(() => window.__mcpDoom!.audio().asked)).toEqual(asked);
    });
  }

  test('a door on your left is heard on the left, and on the right once you turn round; quieter far away', async ({ page }) => {
    // Listen to each side of what's connected to the speakers.
    await page.addInitScript(() => {
      const connect = Reflect.get(AudioNode.prototype, 'connect') as (this: AudioNode, to: AudioNode, output?: number) => AudioNode;
      Object.defineProperty(AudioNode.prototype, 'connect', {
        value(this: AudioNode, to: AudioNode) {
          if (to instanceof AudioDestinationNode) {
            const splitter = to.context.createChannelSplitter(2);
            connect.call(this, splitter);
            const sides = [0, 1].map((side) => {
              const analyser = to.context.createAnalyser();
              analyser.fftSize = 4096; // about a tenth of a second
              connect.call(splitter, analyser, side);
              return analyser;
            });
            Object.assign(globalThis, {
              sides: () =>
                sides.map((analyser) => {
                  const data = new Float32Array(analyser.fftSize);
                  analyser.getFloatTimeDomainData(data);
                  return data.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
                }),
            });
          }
          return connect.call(this, to);
        },
      });
    });
    await page.goto('/?paused=1&map=MAP01&view=3d&nomonsters=1');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.keyboard.press('Shift');
    await expect.poll(() => page.evaluate(() => window.__mcpDoom!.audio().state)).toBe('running');

    /** Opens the blazing door to the west, then stands at `x` facing `angle`: how it sounds, and how loud each side is. */
    const listen = async (x: number, angle: number) => {
      await page.evaluate(() => {
        window.__mcpDoom!.loadMap('MAP01');
        window.__mcpDoom!.runTics(1); // a new player's use counts as already held
        window.__mcpDoom!.setPlayer(760, -160, 0x80000000);
      });
      await page.keyboard.down('Space');
      const heard = await page.evaluate(
        async ([at, facing]) => {
          window.__mcpDoom!.runTics(1);
          window.__mcpDoom!.setPlayer(at, -160, facing);
          window.__mcpDoom!.runTics(1);
          await new Promise((resolve) => setTimeout(resolve, 150)); // so all it hears is from there
          const [left, right] = (Reflect.get(globalThis, 'sides') as () => [number, number])();
          return { left, right, channel: window.__mcpDoom!.audio().channels.find((c) => c?.sfx === 'bdopn') };
        },
        [x, angle] as const,
      );
      await page.keyboard.up('Space');
      return heard;
    };

    const onLeft = await listen(760, ANG90); // facing north
    expect(onLeft.channel).toMatchObject({ volume: 127, sep: 33 });
    expect(onLeft.left).toBeGreaterThan(onLeft.right * 2);
    const onRight = await listen(760, ANG270);
    expect(onRight.channel).toMatchObject({ volume: 127, sep: 224 });
    expect(onRight.right).toBeGreaterThan(onRight.left * 2);
    const far = await listen(1200, ANG90);
    console.log(JSON.stringify({ onLeft, onRight, far }));
    expect(far.channel!.volume).toBeLessThan(100);
    expect(far.left).toBeLessThan(onLeft.left);
  });

  test('the menu blips', async ({ page }) => {
    await page.goto('/?paused=1&map=MAP01&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.keyboard.press('Shift');
    await expect.poll(() => page.evaluate(() => window.__mcpDoom!.audio().state)).toBe('running');
    for (const key of ['Escape', 'ArrowDown', 'Enter', 'Escape']) {
      await page.keyboard.press(key);
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
    }
    expect(await page.evaluate(() => window.__mcpDoom!.audio().played)).toEqual(['swtchn', 'pstop', 'pistol', 'swtchx']);
  });

  test('?sound=0 keeps quiet', async ({ page }) => {
    await page.goto('/?paused=1&map=MAP01&view=3d&sound=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.keyboard.press('Shift');
    await page.evaluate(() => window.__mcpDoom!.runTics(20));
    expect(await page.evaluate(() => window.__mcpDoom!.audio())).toMatchObject({ state: 'locked', played: [] });
  });
});
