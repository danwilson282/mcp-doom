import { describe, expect, it } from '@jest/globals';
import { Random, type RandomState, rndtable } from './random';

describe('rndtable', () => {
  it('is 256 bytes', () => {
    expect(rndtable).toBeInstanceOf(Uint8Array);
    expect(rndtable.length).toBe(256);
  });

  it('matches known entries from m_random.c', () => {
    expect([...rndtable.subarray(0, 8)]).toEqual([0, 8, 109, 220, 222, 241, 149, 107]);
    expect([...rndtable.subarray(252)]).toEqual([120, 163, 236, 249]);
  });

  it('is a hand-shuffled list, not a permutation: values repeat and some never appear', () => {
    const distinct = new Set(rndtable);
    expect(distinct.size).toBeLessThan(256);
    expect(rndtable.filter((v) => v === 0).length).toBe(2);
  });
});

/** Call `next` n times and collect the results. */
function take(n: number, next: () => number): number[] {
  return Array.from({ length: n }, next);
}

describe('Random#pRandom', () => {
  it('starts at rndtable[1]: the index advances before the read', () => {
    const rng = new Random();
    expect(take(8, () => rng.pRandom())).toEqual([8, 109, 220, 222, 241, 149, 107, 75]);
  });

  it('wraps after 256 calls, returning rndtable[0] = 0 as the 256th value', () => {
    const rng = new Random();
    const first = take(256, () => rng.pRandom());
    expect(first[254]).toBe(249);
    expect(first[255]).toBe(0);
    expect(take(256, () => rng.pRandom())).toEqual(first);
  });
});

describe('Random#mRandom', () => {
  it('reads the same table with its own cursor', () => {
    const rng = new Random();
    expect(take(4, () => rng.mRandom())).toEqual([8, 109, 220, 222]);
  });

  it('never moves the sim stream, however often the UI rolls', () => {
    const rng = new Random();
    const control = new Random();
    take(1000, () => rng.mRandom());
    expect(take(16, () => rng.pRandom())).toEqual(take(16, () => control.pRandom()));
  });

  it('is not moved by the sim stream either', () => {
    const rng = new Random();
    take(5, () => rng.pRandom());
    expect(rng.mRandom()).toBe(8);
  });
});

describe('Random#clear', () => {
  it('resets both streams to the start', () => {
    const rng = new Random();
    take(10, () => rng.pRandom());
    take(3, () => rng.mRandom());
    rng.clear();
    expect(rng.pRandom()).toBe(8);
    expect(rng.mRandom()).toBe(8);
  });
});

describe('Random#state', () => {
  it('is the two cursors, as plain data', () => {
    const rng = new Random();
    take(3, () => rng.pRandom());
    rng.mRandom();
    expect(rng.state).toEqual({ prndindex: 3, rndindex: 1 } satisfies RandomState);
  });

  it('restoring a snapshot replays the same sequence', () => {
    const rng = new Random();
    take(7, () => rng.pRandom());
    const snap = rng.state;
    const before = take(16, () => rng.pRandom());
    rng.state = snap;
    expect(take(16, () => rng.pRandom())).toEqual(before);
  });

  it('snapshots are copies: rolling afterwards does not change them', () => {
    const rng = new Random();
    const snap = rng.state;
    rng.pRandom();
    expect(snap).toEqual({ prndindex: 0, rndindex: 0 });
  });

  it('restores into a different instance', () => {
    const a = new Random();
    take(42, () => a.pRandom());
    const b = new Random();
    b.state = a.state;
    expect(b.pRandom()).toBe(a.pRandom());
  });

  it.each([-1, 256, 1.5, Number.NaN])('rejects an out-of-range index %p', (bad) => {
    const rng = new Random();
    expect(() => {
      rng.state = { prndindex: bad, rndindex: 0 };
    }).toThrow(RangeError);
  });
});
