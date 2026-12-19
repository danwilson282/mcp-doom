import { describe, expect, it } from '@jest/globals';
import { MainLoop, MAXCATCHUP, TicClock } from './loop';

/** Feeds the clock `frames` frames, `frameMs` apart, from time 0. Returns the tics run per frame. */
function runFrames(clock: TicClock, frames: number, frameMs: number, start = 0): number[] {
  return Array.from({ length: frames }, (_, i) => clock.ticsDue(start + (i + 1) * frameMs));
}
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

describe('TicClock', () => {
  it('runs no tics on the first frame: it only starts the clock', () => {
    const clock = new TicClock();
    expect(clock.ticsDue(12_345)).toBe(0);
  });

  it('runs a tic once each 1/35 s has fully passed', () => {
    const clock = new TicClock();
    clock.ticsDue(0);
    expect(clock.ticsDue(28)).toBe(0); // 0.98 of a tic
    expect(clock.ticsDue(29)).toBe(1); // 1.015 tics
    expect(clock.ticsDue(57)).toBe(0); // 1.995 total: the 1 is already run
    expect(clock.ticsDue(58)).toBe(1); // 2.03 total
  });

  it.each([
    ['60 Hz', 1000 / 60, 60],
    ['144 Hz', 1000 / 144, 144],
    ['30 Hz', 1000 / 30, 30],
  ])('a %s display runs exactly 35 tics per second', (_name, frameMs, framesPerSecond) => {
    const clock = new TicClock();
    clock.ticsDue(0);
    expect(sum(runFrames(clock, framesPerSecond, frameMs))).toBe(35);
  });

  it('at 60 Hz most frames run one tic and some run none', () => {
    const clock = new TicClock();
    clock.ticsDue(0);
    const perFrame = runFrames(clock, 60, 1000 / 60);
    expect(new Set(perFrame)).toEqual(new Set([0, 1]));
  });

  it('a slow 10 fps machine runs several tics per frame, still 35 per second', () => {
    const clock = new TicClock();
    clock.ticsDue(0);
    const perFrame = runFrames(clock, 10, 100);
    expect(new Set(perFrame)).toEqual(new Set([3, 4]));
    expect(sum(perFrame)).toBe(35);
  });

  it('uneven frame times still add up to 35 per second', () => {
    const clock = new TicClock();
    clock.ticsDue(0);
    let total = 0;
    for (const t of [5, 40, 41, 300, 301, 650, 999, 1000]) total += clock.ticsDue(t);
    expect(total).toBe(35);
  });

  it('does not drift: an hour at 60 Hz is exactly 35 × 3600 tics', () => {
    const clock = new TicClock();
    clock.ticsDue(0);
    expect(sum(runFrames(clock, 60 * 3600, 1000 / 60))).toBe(35 * 3600);
  });

  it('caps catch-up after a stall (a hidden tab) and carries on from there', () => {
    const clock = new TicClock();
    clock.ticsDue(0);
    expect(clock.ticsDue(10_000)).toBe(MAXCATCHUP); // 350 due; the lost time is dropped
    expect(clock.ticsDue(10_000 + 1000)).toBe(35); // then back to normal
  });

  it('reset restarts the count: the next frame runs nothing (used when unpausing)', () => {
    const clock = new TicClock();
    clock.ticsDue(0);
    clock.ticsDue(500);
    clock.reset();
    expect(clock.ticsDue(5_000)).toBe(0);
    expect(clock.ticsDue(6_000)).toBe(35);
  });
});

/** A fake browser: frames only happen when the test says so. */
function fakeHost() {
  let pending: ((now: number) => void) | null = null;
  return {
    requestFrame: (cb: (now: number) => void) => {
      pending = cb;
    },
    /** Delivers one display refresh at time `now`. */
    frame(now: number) {
      const cb = pending;
      pending = null;
      cb?.(now);
    },
  };
}

describe('MainLoop', () => {
  function setup(opts: { paused?: boolean } = {}) {
    const host = fakeHost();
    const log: string[] = [];
    let tics = 0;
    const loop = new MainLoop({
      requestFrame: host.requestFrame,
      runTic: () => {
        tics++;
        log.push('tic');
      },
      draw: (ticsRun) => log.push(`draw ${ticsRun}`),
      paused: opts.paused,
    });
    loop.start();
    return { host, log, loop, tics: () => tics };
  }

  it('each frame runs the due tics, then draws once', () => {
    const { host, log } = setup();
    host.frame(0);
    host.frame(100); // 3.5 tics → 3
    expect(log).toEqual(['draw 0', 'tic', 'tic', 'tic', 'draw 3']);
  });

  it('runs 35 tics in a second of 144 Hz frames', () => {
    const { host, tics } = setup();
    for (let i = 0; i <= 144; i++) host.frame((i * 1000) / 144);
    expect(tics()).toBe(35);
  });

  it('paused, frames still draw but no tics run; runTics steps exactly n', () => {
    const { host, loop, tics } = setup({ paused: true });
    host.frame(0);
    host.frame(5000);
    expect(tics()).toBe(0);
    loop.runTics(70);
    expect(tics()).toBe(70);
  });

  it('resuming does not run the tics missed while paused', () => {
    const { host, loop, tics } = setup();
    host.frame(0);
    host.frame(1000);
    expect(tics()).toBe(35);
    loop.pause();
    host.frame(2000);
    host.frame(60_000);
    loop.resume();
    host.frame(61_000); // restarts the clock
    host.frame(62_000);
    expect(tics()).toBe(70);
  });
});
