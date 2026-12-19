import { describe, expect, it } from '@jest/globals';
import { BOTTOM, clipFline, drawFline, type FLine, LEFT, outcode, RIGHT, TOP } from './drawLine';
import { Framebuffer } from './Framebuffer';

const COLOR = 7;

/** Every pixel that isn't 0, as [x, y] pairs in row-major order. */
function litPixels(fb: Framebuffer): [number, number][] {
  const lit: [number, number][] = [];
  for (let y = 0; y < fb.height; y++) {
    for (let x = 0; x < fb.width; x++) if (fb.getPixel(x, y) !== 0) lit.push([x, y]);
  }
  return lit;
}

function draw(line: FLine, width = 32, height = 32): Framebuffer {
  const fb = new Framebuffer(width, height);
  drawFline(fb, line, COLOR);
  return fb;
}

const line = (ax: number, ay: number, bx: number, by: number): FLine => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });

describe('drawFline (Bresenham)', () => {
  it('draws vanilla’s pixels for a shallow line: ties step the minor axis early', () => {
    expect(litPixels(draw(line(0, 0, 4, 2)))).toEqual([
      [0, 0],
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 2],
    ]);
  });

  it('draws a single dot when both ends are the same pixel', () => {
    expect(litPixels(draw(line(5, 6, 5, 6)))).toEqual([[5, 6]]);
  });

  it('draws horizontal, vertical and 45° lines exactly', () => {
    expect(litPixels(draw(line(2, 3, 6, 3)))).toEqual([2, 3, 4, 5, 6].map((x) => [x, 3]));
    expect(litPixels(draw(line(4, 9, 4, 5)))).toEqual([5, 6, 7, 8, 9].map((y) => [4, y]));
    expect(litPixels(draw(line(3, 3, 0, 0)))).toEqual([0, 1, 2, 3].map((i) => [i, i]));
  });

  // One line per octant, all starting from the centre of a 32×32 frame.
  const C = 16;
  const OCTANTS: [string, number, number][] = [
    ['ENE', 11, -4], // screen y grows downwards, so "north" is -y
    ['NNE', 4, -11],
    ['NNW', -4, -11],
    ['WNW', -11, -4],
    ['WSW', -11, 4],
    ['SSW', -4, 11],
    ['SSE', 4, 11],
    ['ESE', 11, 4],
  ];

  describe.each(OCTANTS)('in octant %s', (_name, dx, dy) => {
    const pixels = (() => {
      // Recover drawing order by walking from a: each pixel touches the next.
      const lit = litPixels(draw(line(C, C, C + dx, C + dy)));
      const ordered: [number, number][] = [[C, C]];
      const rest = lit.filter(([x, y]) => !(x === C && y === C));
      while (rest.length > 0) {
        const [px, py] = ordered[ordered.length - 1]!;
        const i = rest.findIndex(([x, y]) => Math.abs(x - px) <= 1 && Math.abs(y - py) <= 1);
        if (i < 0) break;
        ordered.push(rest.splice(i, 1)[0]!);
      }
      return { lit, ordered };
    })();
    const major = Math.max(Math.abs(dx), Math.abs(dy));

    it('lights one pixel per step along the major axis, both ends included', () => {
      expect(pixels.lit).toHaveLength(major + 1);
      expect(pixels.ordered).toHaveLength(major + 1); // a connected chain from a…
      expect(pixels.ordered.at(-1)).toEqual([C + dx, C + dy]); // …that ends at b
    });

    it('stays within half a pixel of the true line', () => {
      for (const [x, y] of pixels.lit) {
        // Distance along the minor axis from the ideal line through a and b.
        const off =
          Math.abs(dx) >= Math.abs(dy) ? y - (C + ((x - C) * dy) / dx) : x - (C + ((y - C) * dx) / dy);
        expect(Math.abs(off)).toBeLessThanOrEqual(0.5);
      }
    });
  });

  it('writes nothing for a line with an end off the frame (the caller must clip first)', () => {
    expect(litPixels(draw(line(-1, 0, 4, 2)))).toEqual([]);
    expect(litPixels(draw(line(0, 0, 4, 32)))).toEqual([]);
  });
});

describe('outcode', () => {
  const W = 320;
  const H = 168;
  it('uses vanilla’s bits: LEFT 1, RIGHT 2, BOTTOM 4, TOP 8', () => {
    expect([LEFT, RIGHT, BOTTOM, TOP]).toEqual([1, 2, 4, 8]);
  });

  it('is 0 inside the frame, edges included', () => {
    for (const [x, y] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1], [160, 84]] as const) {
      expect(outcode(x, y, W, H)).toBe(0);
    }
  });

  it('sets one bit per edge the point is beyond, two in the corners', () => {
    expect(outcode(-1, 50, W, H)).toBe(LEFT);
    expect(outcode(W, 50, W, H)).toBe(RIGHT);
    expect(outcode(50, -1, W, H)).toBe(TOP);
    expect(outcode(50, H, W, H)).toBe(BOTTOM);
    expect(outcode(-5, -5, W, H)).toBe(TOP | LEFT);
    expect(outcode(W + 5, H + 5, W, H)).toBe(BOTTOM | RIGHT);
  });
});

describe('clipFline (Cohen–Sutherland)', () => {
  const W = 320;
  const H = 168;
  const clip = (l: FLine): FLine | null => clipFline(l, W, H);

  it('keeps a line that is entirely on the frame unchanged', () => {
    expect(clip(line(10, 20, 300, 150))).toEqual(line(10, 20, 300, 150));
  });

  it('rejects a line with both ends beyond the same edge', () => {
    expect(clip(line(-10, 5, -1, 160))).toBeNull(); // both LEFT
    expect(clip(line(5, H, 300, H + 50))).toBeNull(); // both BOTTOM
    expect(clip(line(-50, -50, 50, -1))).toBeNull(); // TOP|LEFT and TOP share TOP
  });

  it('slides an outside end onto the edge it crosses', () => {
    expect(clip(line(-20, 50, 100, 50))).toEqual(line(0, 50, 100, 50)); // left
    expect(clip(line(100, 50, 400, 50))).toEqual(line(100, 50, W - 1, 50)); // right
    expect(clip(line(100, -40, 100, 60))).toEqual(line(100, 0, 100, 60)); // top
    expect(clip(line(100, 60, 100, 500))).toEqual(line(100, 60, 100, H - 1)); // bottom
  });

  it('computes the crossing point along a sloped line (integer maths, truncated)', () => {
    // From (-10, 0) to (10, 10): crosses x = 0 at y = 5.
    expect(clip(line(-10, 0, 10, 10))).toEqual(line(0, 5, 10, 10));
    // From (300, 100) to (330, 103): crosses x = 319 at y = 100 + 3·19/30 = 101.9 → 101.
    expect(clip(line(300, 100, 330, 103))).toEqual(line(300, 100, W - 1, 101));
  });

  it('clips both ends of a line that crosses the whole frame', () => {
    expect(clip(line(-100, 84, 500, 84))).toEqual(line(0, 84, W - 1, 84));
    const diagonal = clip(line(-100, -100, 1000, 1000))!;
    for (const p of [diagonal.a, diagonal.b]) expect(outcode(p.x, p.y, W, H)).toBe(0);
  });

  it('rejects a line that passes outside a corner, after clipping one end', () => {
    // LEFT and TOP: no shared bit, so it isn't trivially rejected, but it misses the frame.
    expect(clip(line(-20, 10, 10, -20))).toBeNull();
  });

  it('only returns lines drawFline can draw', () => {
    const fb = new Framebuffer(W, H);
    const clipped = clip(line(-1000, 300, 900, -200))!;
    drawFline(fb, clipped, COLOR);
    expect(litPixels(fb).length).toBeGreaterThan(0);
  });
});
