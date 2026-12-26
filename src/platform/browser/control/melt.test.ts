import { describe, expect, it } from '@jest/globals';
import { contain, drawMelt } from './melt';

/** A canvas that only writes down what's drawn on it. */
function canvas(width: number, height: number) {
  const drawn: unknown[][] = [];
  const ctx = { canvas: { width, height }, drawImage: (...args: unknown[]) => void drawn.push(args) };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn }; // only what we use of it
}
const picture = (name: string) => name as unknown as HTMLCanvasElement;

describe('drawMelt', () => {
  it('in each strip, the new picture down to where the old one has slid', () => {
    const { ctx, drawn } = canvas(12, 720); // two strips, 6 wide. A row of the game's is 3.6 of ours
    drawMelt(ctx, picture('old'), picture('new'), [-3, 10], 200);
    expect(drawn).toEqual([
      ['old', 0, 0, 6, 720, 0, 0, 6, 720], // still waiting
      ['new', 6, 0, 6, 36, 6, 0, 6, 36],
      ['old', 6, 0, 6, 684, 6, 36, 6, 684],
    ]);
  });

  it('once a strip is all the way down, there’s none of the old one', () => {
    const { ctx, drawn } = canvas(6, 720);
    drawMelt(ctx, picture('old'), picture('new'), [200], 200);
    expect(drawn).toEqual([['new', 0, 0, 6, 720, 0, 0, 6, 720]]);
  });
});

it('contain: as big as fits, in the middle, in its own shape', () => {
  expect(contain(1600, 900, 960, 720)).toEqual({ x: 0, y: 90, width: 960, height: 540 });
  expect(contain(100, 200, 960, 720)).toEqual({ x: 300, y: 0, width: 360, height: 720 });
});
