import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { ML_BLOCKING } from '../map/types';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { loadLevel } from '../map/Level';
import { ANG180 } from '../math/angle';
import { toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { Framebuffer } from './Framebuffer';
import { Renderer, wallColor } from './Renderer';
import { setupFrame } from './view';

const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/** The colour seg n of sector s is drawn in. */
const colorOf = (sector: number, seg: number): number => wallColor(sector, seg);

/**
 * Column x of the view: the one wall in it, as [colour, top row, bottom
 * row], with black (nothing drawn) above and below. Null if the column
 * isn't one solid run of one colour on black.
 */
function columnWall(fb: Framebuffer, x: number, height: number): [color: number, top: number, bottom: number] | null {
  let top = 0;
  while (top < height && fb.getPixel(x, top) === 0) top++;
  if (top === height) return null;
  let bottom = height - 1;
  while (fb.getPixel(x, bottom) === 0) bottom--;
  const color = fb.getPixel(x, top);
  for (let y = top; y <= bottom; y++) if (fb.getPixel(x, y) !== color) return null;
  return [color, top, bottom];
}

/** The colour at eye level (row centery) in column x. */
const eyeLevel = (fb: Framebuffer, x: number): number => fb.getPixel(x, 84);

/**
 * The two rooms with a solid wall between them instead of a window: line 6
 * is one-sided (the east room's west wall) and a new line 7 runs back down
 * the same place (the west room's east wall). Seg 7 is now on line 7.
 */
const WALLED_MAP = {
  ...TWO_ROOM_MAP,
  linedefs: [
    ...TWO_ROOM_MAP.linedefs.slice(0, 6),
    { v1: 1, v2: 4, right: 6, flags: ML_BLOCKING },
    { v1: 4, v2: 1, right: 7, flags: ML_BLOCKING },
  ],
  sidedefs: [...TWO_ROOM_MAP.sidedefs.slice(0, 6), { sector: 1, mid: 'STARTAN3' }, { sector: 0, mid: 'STARTAN3' }],
  segs: [...TWO_ROOM_MAP.segs.slice(0, 7), { v1: 4, v2: 1, angle: -0x4000, linedef: 7 }],
};
const walled = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', WALLED_MAP))), 'MAP01');

describe('Renderer.renderFrame: the nearest solid wall in each column, and nothing behind it', () => {
  // In the west room, facing east down the length of the map:
  //
  //  v5 ──s5── v4 ──s2── v3
  //   │         ┆         │
  //  s6   ●→   s7/s3     s1
  //   │         ┆         │
  //  v0 ──s4── v1 ──s0── v2
  const renderer = new Renderer();
  const { viewheight } = renderer.tables;
  const view = setupFrame({ x: toFixed(32), y: toFixed(64), angle: 0 }, toFixed(41));
  const fb = new Framebuffer();
  fb.clear(1); // anything renderFrame leaves alone stays 1
  const stats = renderer.renderFrame(level, view, fb);

  it('each column shows the nearest solid wall; the window between the rooms is see-through', () => {
    // Left to right across the screen: the west room's north wall (seg 5,
    // sector 0), the east room's north, east and south walls (2, 1, 0,
    // sector 1) seen through the window (two-sided seg 7, 54..266, which
    // paints nothing), and the west room's south wall (4, sector 0).
    const expected: [first: number, last: number, sector: number, seg: number][] = [
      [0, 53, 0, 5],
      [54, 114, 1, 2],
      [115, 205, 1, 1],
      [206, 266, 1, 0],
      [267, 319, 0, 4],
    ];
    for (const [first, last, sector, seg] of expected) {
      for (let x = first; x <= last; x++) {
        const wall = columnWall(fb, x, viewheight);
        expect([x, wall?.[0]]).toEqual([x, colorOf(sector, seg)]);
      }
    }
  });

  it('walls have height: the far east wall is short, and sits on the east room\'s raised floor', () => {
    // The east wall is 224 ahead: scale 160 / 224 ≈ 0.714. The ceiling (128)
    // is 87 above the eye (41): 62.1 pixels above row 84 → top row 22. The
    // east floor is 24, so 17 below the eye: 12.1 pixels → bottom row 96.
    expect(columnWall(fb, 160, viewheight)).toEqual([colorOf(1, 1), 22, 96]);
  });

  it('near walls are taller than far ones', () => {
    // The west room's own north wall at the left edge is far nearer than
    // the east room's walls in the middle.
    const [, nearTop, nearBottom] = columnWall(fb, 0, viewheight)!;
    const [, farTop, farBottom] = columnWall(fb, 160, viewheight)!;
    expect(nearBottom - nearTop).toBeGreaterThan(farBottom - farTop);
  });

  it('looks at every seg the BSP walk reaches: five solid walls drawn, one window seen through', () => {
    // Both subsectors, all 8 segs. Not drawn: seg 6 (the west wall, behind
    // us) and seg 3 (the middle line's east face: we see its back). Seg 7
    // is a window: clipped as a pass seg, so it hides nothing behind it.
    expect(stats.subsectors).toBe(2);
    expect(stats.segs).toBe(8);
    expect(stats.walls).toBe(5);
    expect(stats.passes).toBe(1);
  });

  it('paints every column exactly once: no overdraw', () => {
    // Lesson 19 painted 533 columns here: seg 7's 213 were painted again
    // by the east room behind it.
    expect(stats.columns).toBe(320);
    expect(stats.full).toBe(true);
  });

  it('only touches the view window: the rows below it are the status bar\'s', () => {
    for (let x = 0; x < fb.width; x++) {
      for (let y = viewheight; y < fb.height; y++) expect(fb.getPixel(x, y)).toBe(1);
    }
  });

  it('with a solid wall between the rooms, the screen fills in the west room and the walk never visits the east one', () => {
    const fbw = new Framebuffer();
    const s = renderer.renderFrame(walled, view, fbw);
    // Seg 7 is solid now: it covers the middle, and the east room's box is
    // hidden behind it, so its subsector is never reached.
    for (let x = 54; x <= 266; x++) expect([x, columnWall(fbw, x, viewheight)?.[0]]).toEqual([x, colorOf(0, 7)]);
    expect(s.subsectors).toBe(1);
    expect(s.segs).toBe(4);
    expect(s.walls).toBe(3);
    expect(s.columns).toBe(320);
    expect(s.full).toBe(true);
  });

  it('stops drawing after maxSubsectors: what is left is open, and the clip list says so', () => {
    const fbl = new Framebuffer();
    const s = renderer.renderFrame(level, view, fbl, { maxSubsectors: 1 });
    // Only the west room: its north and south walls. The middle stays black.
    expect(s.subsectors).toBe(1);
    expect(s.columns).toBe(54 + 53);
    expect(s.full).toBe(false);
    expect(columnWall(fbl, 160, viewheight)).toBeNull(); // all black
    expect(renderer.solidsegs.covered().map((r) => [r.first, r.last])).toEqual([
      [0, 53],
      [267, 319],
    ]);
  });

  it('turned round to face west, the view shows the west wall and nothing of the east room', () => {
    const back = new Framebuffer();
    const west = setupFrame({ x: toFixed(96), y: toFixed(64), angle: ANG180 }, toFixed(41));
    const s = renderer.renderFrame(level, west, back);
    expect(eyeLevel(back, 160)).toBe(colorOf(0, 6));
    // The east room is behind us: the walk's bbox check skips it.
    expect(s.subsectors).toBe(1);
  });
});

describe('wallColor: one hue per sector, four shades of it by seg', () => {
  it('walls of one sector share a 16-colour ramp; neighbouring segs get different shades', () => {
    const ramp = (c: number) => c >> 4;
    for (const sector of [0, 1, 5, 13]) {
      const shades = [0, 1, 2, 3].map((seg) => wallColor(sector, seg));
      expect(new Set(shades.map(ramp)).size).toBe(1);
      expect(new Set(shades).size).toBe(4);
      expect(wallColor(sector, 4)).toBe(shades[0]); // and round again
    }
  });

  it('neighbouring sectors get different hues', () => {
    for (let s = 0; s < 8; s++) expect(wallColor(s, 0) >> 4).not.toBe(wallColor(s + 1, 0) >> 4);
  });
});
