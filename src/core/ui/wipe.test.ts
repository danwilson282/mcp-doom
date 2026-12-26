import { describe, expect, it } from '@jest/globals';
import { Random } from '../math/random';
import { Framebuffer } from '../render/Framebuffer';
import { Melt, meltOffsets, Wipe } from './wipe';

describe('meltOffsets (wipe_initMelt)', () => {
  it('is the same every time from the same place in M_Random, and takes 320 rolls', () => {
    const rng = new Random();
    const first = meltOffsets(rng);
    expect(rng.state).toEqual({ prndindex: 0, rndindex: 320 & 0xff });
    expect(meltOffsets(new Random())).toEqual(first);
    expect(meltOffsets(rng)).not.toEqual(first); // the dice have moved on
  });

  it('starts at minus the first roll (8), then each is at most one from its neighbour, from -15 to 0', () => {
    const y = meltOffsets(new Random());
    expect([y.length, y[0]]).toEqual([160, -8]);
    for (let i = 1; i < y.length; i++) expect(Math.abs(y[i]! - y[i - 1]!)).toBeLessThanOrEqual(1);
    expect(Math.min(...y)).toBeGreaterThanOrEqual(-15);
    expect(Math.max(...y)).toBeLessThanOrEqual(0);
  });
});

describe('Melt', () => {
  it('is how far each strip has fallen, for a picture of any kind', () => {
    const melt = new Melt(200, new Random());
    expect(melt.fallen).toEqual(meltOffsets(new Random()));
    while (!melt.ticker());
    expect(new Set(melt.fallen)).toEqual(new Set([200]));
  });
});

describe('Wipe (wipe_ScreenWipe)', () => {
  /** A screen where each pixel is its row number, plus `base`. */
  function rows(base: number, height = 100): Framebuffer {
    const fb = new Framebuffer(320, height);
    for (let y = 0; y < height; y++) fb.fillRect(0, y, 320, 1, base + y);
    return fb;
  }
  const setup = () => {
    const wipe = new Wipe(rows(0), rows(100), new Random());
    const out = new Framebuffer(320, 100);
    const column = (x: number): number[] => (wipe.drawer(out), Array.from({ length: 100 }, (_, y) => out.getPixel(x, y)));
    return { wipe, column };
  };

  it('starts as the old screen', () => {
    expect(setup().column(0)).toEqual(Array.from({ length: 100 }, (_, y) => y));
  });

  it('a column waits its turn, then falls: 1, 2, 4, 8, 16 rows, then 8 a tic', () => {
    const { wipe, column } = setup();
    const fallen = Array.from({ length: 18 }, () => (wipe.ticker(), column(0).filter((c) => c >= 100).length));
    expect(fallen).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 3, 7, 15, 31, 39, 47, 55, 63, 71]);
  });

  it('the new screen is uncovered where it is; the old one slides down', () => {
    const { wipe, column } = setup();
    for (let i = 0; i < 11; i++) wipe.ticker(); // 7 rows down
    const c = column(0);
    expect(c.slice(0, 9)).toEqual([100, 101, 102, 103, 104, 105, 106, 0, 1]);
    expect(c[99]).toBe(92);
    expect(column(1)).toEqual(c); // columns fall in pairs
  });

  it('is done the tic after the last column is off the bottom, and shows the new screen', () => {
    const wipe = new Wipe(new Framebuffer(), new Framebuffer(), new Random());
    let tics = 1;
    while (!wipe.ticker() && tics < 200) tics++;
    const latest = -Math.min(...meltOffsets(new Random()));
    expect(tics).toBe(latest + 27 + 1); // 200 rows take 27 tics
    const { wipe: small, column } = setup();
    for (let i = 0; i < 60; i++) small.ticker();
    expect(column(319)).toEqual(Array.from({ length: 100 }, (_, y) => 100 + y));
  });

  it('keeps its own copies: drawing over either screen changes nothing', () => {
    const from = rows(0);
    const wipe = new Wipe(from, rows(100), new Random());
    from.clear(7);
    const out = new Framebuffer(320, 100);
    wipe.drawer(out);
    expect(out.getPixel(0, 50)).toBe(50);
  });
});
