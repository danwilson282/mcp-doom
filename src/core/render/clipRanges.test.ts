import { describe, expect, it } from '@jest/globals';
import { ClipRanges } from './clipRanges';

/** Runs clipSolid and returns the gaps it drew, as [first, last] pairs. */
function solid(clip: ClipRanges, first: number, last: number): [number, number][] {
  const drawn: [number, number][] = [];
  clip.clipSolid(first, last, (x1, x2) => drawn.push([x1, x2]));
  return drawn;
}

/** The covered ranges between the sentinels, as [first, last] pairs. */
const covered = (clip: ClipRanges): [number, number][] => clip.covered().map((r) => [r.first, r.last]);

describe('ClipRanges.clipSolid: solid walls claim the columns nobody has yet', () => {
  it('starts with nothing covered and nothing full', () => {
    const clip = new ClipRanges(320);
    expect(covered(clip)).toEqual([]);
    expect(clip.isFull()).toBe(false);
  });

  it('a wall on an empty screen draws all its columns and claims them', () => {
    const clip = new ClipRanges(320);
    expect(solid(clip, 100, 199)).toEqual([[100, 199]]);
    expect(covered(clip)).toEqual([[100, 199]]);
  });

  it('a second wall that doesn\'t touch the first gets its own range, in order', () => {
    const clip = new ClipRanges(320);
    solid(clip, 100, 199);
    expect(solid(clip, 10, 49)).toEqual([[10, 49]]);
    expect(solid(clip, 250, 259)).toEqual([[250, 259]]);
    expect(covered(clip)).toEqual([
      [10, 49],
      [100, 199],
      [250, 259],
    ]);
  });

  it('a wall wholly behind a covered range draws nothing and changes nothing', () => {
    const clip = new ClipRanges(320);
    solid(clip, 100, 199);
    expect(solid(clip, 120, 180)).toEqual([]);
    expect(solid(clip, 100, 199)).toEqual([]);
    expect(covered(clip)).toEqual([[100, 199]]);
  });

  it('a wall poking out on the left draws only that part, and the range grows left', () => {
    const clip = new ClipRanges(320);
    solid(clip, 100, 199);
    expect(solid(clip, 80, 150)).toEqual([[80, 99]]);
    expect(covered(clip)).toEqual([[80, 199]]);
  });

  it('a wall poking out on the right draws only that part, and the range grows right', () => {
    const clip = new ClipRanges(320);
    solid(clip, 100, 199);
    expect(solid(clip, 150, 220)).toEqual([[200, 220]]);
    expect(covered(clip)).toEqual([[100, 220]]);
  });

  it('a wall poking out on both sides draws both ends', () => {
    const clip = new ClipRanges(320);
    solid(clip, 100, 199);
    expect(solid(clip, 50, 250)).toEqual([
      [50, 99],
      [200, 250],
    ]);
    expect(covered(clip)).toEqual([[50, 250]]);
  });

  it('touching ranges merge: no gap of zero columns is left between them', () => {
    const clip = new ClipRanges(320);
    solid(clip, 100, 199);
    expect(solid(clip, 200, 209)).toEqual([[200, 209]]);
    expect(solid(clip, 90, 99)).toEqual([[90, 99]]);
    expect(covered(clip)).toEqual([[90, 209]]);
  });

  it('a wall spanning several ranges draws only the gaps between them and bridges them into one', () => {
    const clip = new ClipRanges(320);
    solid(clip, 10, 19);
    solid(clip, 40, 49);
    solid(clip, 70, 79);
    solid(clip, 200, 209);
    expect(solid(clip, 15, 100)).toEqual([
      [20, 39],
      [50, 69],
      [80, 100],
    ]);
    expect(covered(clip)).toEqual([
      [10, 100],
      [200, 209],
    ]);
  });

  it('a wall ending inside a later range bridges up to that range\'s end', () => {
    const clip = new ClipRanges(320);
    solid(clip, 10, 19);
    solid(clip, 40, 49);
    expect(solid(clip, 0, 45)).toEqual([
      [0, 9],
      [20, 39],
    ]);
    expect(covered(clip)).toEqual([[0, 49]]);
  });

  it('is full once every column 0..319 is covered, however it got there', () => {
    const clip = new ClipRanges(320);
    solid(clip, 0, 99);
    solid(clip, 220, 319);
    expect(clip.isFull()).toBe(false);
    expect(solid(clip, 100, 219)).toEqual([[100, 219]]);
    expect(clip.isFull()).toBe(true);
    expect(covered(clip)).toEqual([[0, 319]]);
  });

  it('clear() empties it for the next frame', () => {
    const clip = new ClipRanges(320);
    solid(clip, 0, 319);
    clip.clear();
    expect(covered(clip)).toEqual([]);
    expect(clip.isFull()).toBe(false);
  });

  it('matches a column-by-column model on every pair of walls on a 6-column screen', () => {
    // Exhaustive small cases: two walls, every position, in both orders, with
    // a third on top. The model is an array of booleans, one per column.
    const W = 6;
    const spans: [number, number][] = [];
    for (let a = 0; a < W; a++) for (let b = a; b < W; b++) spans.push([a, b]);
    for (const s1 of spans) {
      for (const s2 of spans) {
        for (const s3 of spans) {
          const clip = new ClipRanges(W);
          const model = new Array<boolean>(W).fill(false);
          for (const [first, last] of [s1, s2, s3]) {
            const expected: number[] = [];
            for (let x = first; x <= last; x++) if (!model[x]) expected.push(x);
            const got = solid(clip, first, last).flatMap(([x1, x2]) => Array.from({ length: x2 - x1 + 1 }, (_, i) => x1 + i));
            expect(got).toEqual(expected);
            for (let x = first; x <= last; x++) model[x] = true;
          }
          // The list is the model's runs of covered columns, merged.
          const runs: [number, number][] = [];
          for (let x = 0; x < W; x++) {
            if (!model[x]) continue;
            const last = runs[runs.length - 1];
            if (last && last[1] === x - 1) last[1] = x;
            else runs.push([x, x]);
          }
          expect(covered(clip)).toEqual(runs);
          expect(clip.isFull()).toBe(model.every(Boolean));
        }
      }
    }
  });
});

/** Runs clipPass and returns the gaps it reported. */
function pass(clip: ClipRanges, first: number, last: number): [number, number][] {
  const seen: [number, number][] = [];
  clip.clipPass(first, last, (x1, x2) => seen.push([x1, x2]));
  return seen;
}

describe('ClipRanges.clipPass: windows see the same gaps but claim nothing', () => {
  it('reports exactly the gaps clipSolid would draw, and leaves the list alone', () => {
    const clip = new ClipRanges(320);
    solid(clip, 10, 19);
    solid(clip, 40, 49);
    solid(clip, 200, 209);
    expect(pass(clip, 0, 100)).toEqual([
      [0, 9],
      [20, 39],
      [50, 100],
    ]);
    expect(pass(clip, 15, 45)).toEqual([[20, 39]]);
    expect(pass(clip, 40, 49)).toEqual([]);
    expect(pass(clip, 60, 99)).toEqual([[60, 99]]);
    expect(covered(clip)).toEqual([
      [10, 19],
      [40, 49],
      [200, 209],
    ]);
  });

  it('matches clipSolid\'s gaps on every wall over every pair of solid walls on a 6-column screen', () => {
    const W = 6;
    const spans: [number, number][] = [];
    for (let a = 0; a < W; a++) for (let b = a; b < W; b++) spans.push([a, b]);
    for (const s1 of spans) {
      for (const s2 of spans) {
        for (const p of spans) {
          const clip = new ClipRanges(W);
          solid(clip, ...s1);
          solid(clip, ...s2);
          const before = covered(clip);
          const seen = pass(clip, ...p);
          expect(covered(clip)).toEqual(before);
          expect(seen).toEqual(solid(clip, ...p)); // the gaps a solid wall there would draw
        }
      }
    }
  });
});

describe('ClipRanges.covers: is a run of columns already hidden?', () => {
  it('is true only when one covered range holds the whole run', () => {
    const clip = new ClipRanges(320);
    solid(clip, 100, 199);
    solid(clip, 250, 259);
    expect(clip.covers(100, 199)).toBe(true);
    expect(clip.covers(120, 130)).toBe(true);
    expect(clip.covers(99, 130)).toBe(false);
    expect(clip.covers(150, 200)).toBe(false);
    expect(clip.covers(150, 255)).toBe(false); // two ranges, but a gap between
    expect(clip.covers(0, 10)).toBe(false);
  });

  it('is true for everything once the screen is full', () => {
    const clip = new ClipRanges(320);
    solid(clip, 0, 319);
    expect(clip.covers(0, 319)).toBe(true);
    expect(clip.covers(160, 160)).toBe(true);
  });
});
