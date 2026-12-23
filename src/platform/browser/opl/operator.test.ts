import { describe, expect, it } from '@jest/globals';
import type { OperatorSettings } from '../../../core/audio';
import { CHIP_RATE, Lfo, Operator } from './operator';

const PLAIN: OperatorSettings = { tremolo: false, vibrato: false, holds: true, scaleRates: false, multiple: 1, attack: 15, decay: 0, sustain: 0, release: 15, wave: 0, scaleLevel: 0, level: 0 };
/** Middle C is about this: 262 Hz. */
const [FNUM, BLOCK] = [690, 3];
const HERTZ = (FNUM * CHIP_RATE) / 2 ** (20 - BLOCK);
const PEAK = 4084;

const lfo = new Lfo();
function start(settings: Partial<OperatorSettings> = {}): Operator {
  const op = new Operator();
  op.setPitch(FNUM, BLOCK);
  op.keyOn({ ...PLAIN, ...settings });
  return op;
}
const run = (op: Operator, seconds: number): number[] => Array.from({ length: Math.round(seconds * CHIP_RATE) }, () => op.next(0, lfo));
/** Upward crossings of zero, a second. */
const hertz = (samples: number[]): number => (samples.filter((v, i) => i && v >= 0 && samples[i - 1]! < 0).length * CHIP_RATE) / samples.length;
const loudest = (samples: number[]): number => samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
/** Seconds until `op` is quieter than `level`, looking a wave at a time. */
function secondsUntil(op: Operator, level: number): number {
  for (let t = 0; t < 60; t += 0.004) if (loudest(run(op, 0.004)) < level) return t;
  return Infinity;
}

describe('Operator', () => {
  it('a wave of the pitch it’s given, times its multiple; a multiple of 0 is a half', () => {
    const measured = [1, 0, 2, 11, 13].map((multiple) => hertz(run(start({ multiple }), 2)) / HERTZ);
    [1, 0.5, 2, 10, 12].forEach((want, i) => expect(measured[i]).toBeCloseTo(want, 1)); // VANILLA QUIRK: 11 is 10, 13 is 12
  });

  it('eight shapes, all made out of a sine’s first quarter (printed)', () => {
    const rows = Array.from({ length: 8 }, (_, wave) => {
      const op = start({ wave });
      op.setPitch(256, 1); // 2048 samples a wave
      const samples = Array.from({ length: 2048 }, () => op.next(0, lfo));
      return { wave, at: [128, 256, 640, 1280, 1792].map((i) => Math.round((samples[i]! / PEAK) * 100)), samples };
    });
    const bars = ' ▁▂▃▄▅▆▇█';
    console.log(rows.map(({ wave, samples }) => `${wave} ${Array.from({ length: 48 }, (_, i) => bars[Math.round(((samples[Math.floor((i * 2048) / 48) + 10]! / PEAK + 1) / 2) * 8)]).join('')}`).join('\n'));
    const at = rows.map((r) => r.at);
    expect(at[0]![0]).toBeCloseTo(38, -1); // a sine
    expect(at[0]![3]).toBeLessThan(-50);
    expect(at[1]![3]).toBe(0); // its lower half gone
    expect(at[2]![3]).toBeGreaterThan(50); // or turned up
    expect(at[3]![2]).toBe(0); // only the rises
    expect(at[4]![2]).toBeLessThan(-50); // twice as fast, then nothing
    expect(at[5]![2]).toBeGreaterThan(50);
    expect([at[6]![0], at[6]![3]]).toEqual([100, -100]); // a square
    expect(at[7]![0]).toBeGreaterThan(at[7]![1]!); // a spike that dies away
  });

  it('level turns it down: 8 steps of ¾ dB halve it', () => {
    const [full, half, quarter] = [0, 8, 16].map((level) => loudest(run(start({ level }), 0.02)));
    expect(full).toBeGreaterThan(PEAK * 0.99);
    expect(half! / full!).toBeCloseTo(0.5, 2);
    expect(quarter! / full!).toBeCloseTo(0.25, 2);
  });

  it('attack: 15 is at once, 0 never; each step down takes twice as long', () => {
    expect(loudest(run(start({ attack: 15 }), 0.004))).toBeGreaterThan(PEAK * 0.99);
    expect(loudest(run(start({ attack: 0 }), 1))).toBe(0);
    const time = (attack: number): number => {
      const op = start({ attack });
      let t = 0;
      while (loudest(run(op, 0.004)) < PEAK * 0.98 && t < 10) t += 0.004;
      return t;
    };
    expect(time(4) / time(5)).toBeCloseTo(2, 0);
    expect(time(4)).toBeGreaterThan(0.1);
    expect(time(4)).toBeLessThan(0.6);
  });

  it('decay falls to the sustain level, 3 dB a step, and stays while the key’s down', () => {
    const op = start({ decay: 8, sustain: 4 }); // 12 dB down: a quarter
    run(op, 3);
    expect(loudest(run(op, 0.01)) / PEAK).toBeCloseTo(0.25, 1);
    run(op, 5);
    expect(loudest(run(op, 0.01)) / PEAK).toBeCloseTo(0.25, 1);
  });

  it('or carries on fading, for an instrument that doesn’t hold', () => {
    expect(secondsUntil(start({ decay: 12, sustain: 1, release: 8, holds: false }), 5)).toBeLessThan(2);
  });

  it('key off: fades at the release rate until it’s silent, and says so', () => {
    const op = start({ release: 6 });
    run(op, 0.1);
    expect(op.silent).toBe(false);
    op.keyOff();
    const slow = secondsUntil(op, PEAK / 100); // 40 dB down
    expect(slow).toBeGreaterThan(0.2);
    run(op, 3);
    expect([op.silent, loudest(run(op, 0.01))]).toEqual([true, 0]);
    const quick = start({ release: 7 });
    run(quick, 0.1);
    quick.keyOff();
    expect(slow / secondsUntil(quick, PEAK / 100)).toBeCloseTo(2, 0);
  });

  it('high notes can fade quicker, and be quieter, as on real strings', () => {
    const at = (block: number, settings: Partial<OperatorSettings>): Operator => {
      const op = start(settings);
      op.setPitch(FNUM, block);
      return op;
    };
    const fade = (block: number): number => {
      const op = at(block, { release: 6, scaleRates: true });
      run(op, 0.1);
      op.keyOff();
      return secondsUntil(op, PEAK / 100);
    };
    expect(fade(2)).toBeGreaterThan(fade(6) * 3);
    const level = (block: number): number => loudest(run(at(block, { scaleLevel: 3 }), 0.02));
    expect(level(5) / level(6)).toBeCloseTo(2, 1); // 6 dB an octave
  });

  it('tremolo wobbles the loudness by a decibel, vibrato the pitch', () => {
    const wobble = new Lfo();
    const listen = (settings: Partial<OperatorSettings>): number[] => {
      const op = start(settings);
      return Array.from({ length: CHIP_RATE }, () => {
        wobble.tick();
        return op.next(0, wobble);
      });
    };
    const peaks = (samples: number[]): number[] => Array.from({ length: 50 }, (_, i) => loudest(samples.slice(i * 990, (i + 1) * 990)));
    const trembling = peaks(listen({ tremolo: true }));
    expect(Math.min(...trembling) / Math.max(...trembling)).toBeCloseTo(10 ** (-1.1 / 20), 1);
    const steady = peaks(listen({}));
    expect(Math.min(...steady) / Math.max(...steady)).toBeGreaterThan(0.99);
    const [plain, vibrating] = [listen({}), listen({ vibrato: true })];
    expect(vibrating).not.toEqual(plain);
    expect(Math.abs(hertz(vibrating) - hertz(plain))).toBeLessThan(3); // the same on average
  });
});
