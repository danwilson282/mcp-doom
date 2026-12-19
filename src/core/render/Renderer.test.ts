import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { loadLevel } from '../map/Level';
import { ANG180 } from '../math/angle';
import { toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { Framebuffer } from './Framebuffer';
import { Renderer, WALL_COLORS } from './Renderer';
import { setupFrame } from './view';

const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/** The colour seg n is drawn in. */
const colorOf = (seg: number): number => WALL_COLORS[seg % WALL_COLORS.length]!;

/** The colour in every row of column x of the view, if it's one colour top to bottom. */
function columnColor(fb: Framebuffer, x: number, height: number): number | null {
  const top = fb.getPixel(x, 0);
  for (let y = 1; y < height; y++) if (fb.getPixel(x, y) !== top) return null;
  return top;
}

describe('Renderer.renderFrame: full-height bands for every seg in view', () => {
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

  it('each wall covers the columns its two ends project to, front to back with later segs on top', () => {
    // Left to right across the screen: the west room's north wall (seg 5),
    // the east room's north, east and south walls (2, 1, 0), and the west
    // room's south wall (4). The middle line's west face (seg 7, 54..266) is
    // drawn first, then painted over by the east room behind it.
    const expected: [first: number, last: number, seg: number][] = [
      [0, 53, 5],
      [54, 114, 2],
      [115, 205, 1],
      [206, 266, 0],
      [267, 319, 4],
    ];
    for (const [first, last, seg] of expected) {
      for (let x = first; x <= last; x++) expect([x, columnColor(fb, x, viewheight)]).toEqual([x, colorOf(seg)]);
    }
  });

  it('looks at every seg the BSP walk reaches, and draws the ones facing us and in view', () => {
    // Both subsectors, all 8 segs. Not drawn: seg 6 (the west wall, behind
    // us) and seg 3 (the middle line's east face: we see its back).
    expect(stats.subsectors).toBe(2);
    expect(stats.segs).toBe(8);
    expect(stats.walls).toBe(6);
  });

  it('counts the overdraw: 320 columns on screen, 533 painted', () => {
    // Seg 7 covers 213 columns that the east room's walls paint again.
    // Occlusion (Lesson 20) brings this down to 320.
    expect(stats.columns).toBe(320 + 213);
  });

  it('only touches the view window: the rows below it are the status bar\'s', () => {
    for (let x = 0; x < fb.width; x++) {
      for (let y = viewheight; y < fb.height; y++) expect(fb.getPixel(x, y)).toBe(1);
    }
  });

  it('turned round to face west, the view shows the west wall and nothing of the east room', () => {
    const back = new Framebuffer();
    const west = setupFrame({ x: toFixed(96), y: toFixed(64), angle: ANG180 }, toFixed(41));
    const s = renderer.renderFrame(level, west, back);
    expect(columnColor(back, 160, viewheight)).toBe(colorOf(6));
    // The east room is behind us: the walk's bbox check skips it.
    expect(s.subsectors).toBe(1);
  });
});
