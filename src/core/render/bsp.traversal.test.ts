import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { loadLevel } from '../map/Level';
import { NF_SUBSECTOR } from '../map/loadBsp';
import type { Node, Subsector } from '../map/types';
import { ANG45, ANG90, ANG180, ANG270 } from '../math/angle';
import type { BBox } from '../math/bbox';
import { toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { checkBBox, CLIPANGLE, renderBspNode, type Viewer } from './bsp';
import { ClipRanges } from './clipRanges';
import { initViewTables, pointToX, setupFrame } from './view';

/** A box in whole map units: top (max y), bottom (min y), left (min x), right (max x). */
const box = (top: number, bottom: number, left: number, right: number): BBox => [
  toFixed(top),
  toFixed(bottom),
  toFixed(left),
  toFixed(right),
];

/** A viewer at (x, y) in whole map units, facing a BAM angle. */
const viewer = (x: number, y: number, angle: number): Viewer => ({ x: toFixed(x), y: toFixed(y), angle });

describe('checkBBox: is any of this box inside the view?', () => {
  const east = viewer(0, 0, 0);

  it('the viewer is inside the box: always visible', () => {
    expect(checkBBox(east, box(10, -10, -10, 10))).toBe(true);
    expect(checkBBox(viewer(0, 0, ANG180), box(10, -10, -10, 10))).toBe(true);
  });

  it('a box straight ahead is visible', () => {
    expect(checkBBox(east, box(10, -10, 100, 200))).toBe(true);
  });

  it('a box straight behind is not', () => {
    expect(checkBBox(east, box(10, -10, -200, -100))).toBe(false);
  });

  it('boxes off to the left and right, beyond 45°, are not', () => {
    expect(checkBBox(east, box(200, 100, -10, 10))).toBe(false); // north: 90° left
    expect(checkBBox(east, box(-100, -200, -10, 10))).toBe(false); // south: 90° right
    expect(checkBBox(east, box(310, 300, 100, 110))).toBe(false); // about 71° left
  });

  it('a box straddling the edge of the view is visible, even though both corners can be off screen', () => {
    // A long wall of a box crossing the view from 80° left to 30° right:
    // neither corner is within ±45°, but the middle is straight ahead.
    expect(checkBBox(east, box(500, -50, 90, 100))).toBe(true);
    // Just past the left edge (45°) on both corners: not visible.
    expect(checkBBox(east, box(300, 110, 100, 101))).toBe(false);
    // One corner just inside the left edge: visible.
    expect(checkBBox(east, box(300, 98, 100, 101))).toBe(true);
  });

  it('the clip edge is vanilla clipangle, a hair past 45°', () => {
    // A thin box whose nearest corner is at exactly 45° is on screen.
    expect(checkBBox(east, box(200, 100, 100, 101))).toBe(true);
  });

  it('sitting on its top or right edge (span ≥ 180°): visible, whichever way you face', () => {
    // On the top edge (region 1): the corners are due east and due west.
    const below = box(0, -64, -100, 100);
    expect(checkBBox(viewer(0, 0, ANG90), below)).toBe(true); // facing away from it
    // On the right edge (region 6): due north and due south.
    const left = box(64, -64, -100, 0);
    expect(checkBBox(viewer(0, 0, 0), left)).toBe(true); // facing away from it
  });

  it('on its left or bottom edge the span is one BAM short of 180°, so facing away culls it (VANILLA QUIRK)', () => {
    // pointToAngle's `- 1` (Lesson 06): due north is ANG90 - 1 and due west
    // ANG180 - 1, so from these edges the corners are ANG180 - 1 apart and
    // the ordinary clipping runs instead. It gives the right answer anyway.
    const right = box(64, -64, 0, 100); // viewer on its left edge (region 4)
    expect(checkBBox(viewer(0, 0, ANG180), right)).toBe(false);
    expect(checkBBox(viewer(0, 0, 0), right)).toBe(true);
    const above = box(64, 0, -100, 100); // viewer on its bottom edge (region 9)
    expect(checkBBox(viewer(0, 0, ANG270), above)).toBe(false);
    expect(checkBBox(viewer(0, 0, ANG90), above)).toBe(true);
  });

  it('turning to face a box brings it into view', () => {
    const north = box(200, 100, -10, 10);
    expect(checkBBox(viewer(0, 0, ANG90), north)).toBe(true);
    expect(checkBBox(viewer(0, 0, ANG270), north)).toBe(false);
  });
});

/** The subsector numbers renderBspNode visits, in order. */
function visitOrder(level: Parameters<typeof renderBspNode>[0], from: Viewer): number[] {
  const order: number[] = [];
  renderBspNode(level, from, (subsector) => order.push(subsector));
  return order;
}

describe('checkBBox with the solid-seg list: is any of it not already hidden?', () => {
  const tables = initViewTables();
  const east = viewer(0, 0, 0);
  const ahead = box(10, -10, 100, 200);
  // The box's near face, x = 100 from y = 10 (left) to y = -10 (right),
  // covers the column edges sx1..sx2, so columns sx1..sx2 - 1.
  const view = setupFrame(east, 0);
  const sx1 = pointToX(tables, view, toFixed(100), toFixed(10))!;
  const sx2 = pointToX(tables, view, toFixed(100), toFixed(-10))!;
  const covering = (first: number, last: number): ClipRanges => {
    const solidsegs = new ClipRanges(tables.viewwidth);
    solidsegs.clipSolid(first, last, () => {});
    return solidsegs;
  };

  it('with nothing covered, it is as visible as the angles say', () => {
    expect(checkBBox(east, ahead, CLIPANGLE, { tables, solidsegs: new ClipRanges(tables.viewwidth) })).toBe(true);
  });

  it('hidden when solid walls already cover every column it spans', () => {
    expect(checkBBox(east, ahead, CLIPANGLE, { tables, solidsegs: covering(0, 319) })).toBe(false);
    expect(checkBBox(east, ahead, CLIPANGLE, { tables, solidsegs: covering(sx1, sx2 - 1) })).toBe(false);
  });

  it('visible if even one of its columns is still open', () => {
    expect(checkBBox(east, ahead, CLIPANGLE, { tables, solidsegs: covering(sx1, sx2 - 2) })).toBe(true);
    expect(checkBBox(east, ahead, CLIPANGLE, { tables, solidsegs: covering(sx1 + 1, sx2 - 1) })).toBe(true);
  });

  it('a box thinner than a column (both edges on the same column edge) is skipped', () => {
    // 1 unit tall, 5000 away: well under a column wide.
    const speck = box(0.5, -0.5, 5000, 5001);
    expect(checkBBox(east, speck)).toBe(true); // the angle half alone says yes
    expect(checkBBox(east, speck, CLIPANGLE, { tables, solidsegs: new ClipRanges(tables.viewwidth) })).toBe(false);
  });
});

describe('renderBspNode: front to back, skipping what is out of view', () => {
  const twoRooms = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');
  // Subsector 0 is the east room, subsector 1 the west room.

  it('two rooms: your own room first, then the one you are facing', () => {
    expect(visitOrder(twoRooms, viewer(64, 64, 0))).toEqual([1, 0]); // west room, facing east
    expect(visitOrder(twoRooms, viewer(192, 64, ANG180))).toEqual([0, 1]); // east room, facing west
  });

  it("the room behind you is culled by its box; your own room never is, whichever way you face", () => {
    expect(visitOrder(twoRooms, viewer(64, 64, ANG180))).toEqual([1]);
    expect(visitOrder(twoRooms, viewer(192, 64, 0))).toEqual([0]);
  });

  /** The plane cut into four quadrants, each 1000 units square, with real boxes. */
  const sub = (): Subsector => ({ sector: twoRooms.sectors[0]!, numlines: 1, firstline: 0 });
  const quadNode = (dx: number, dy: number, right: [number, BBox], left: [number, BBox]): Node => ({
    x: 0,
    y: 0,
    dx: toFixed(dx),
    dy: toFixed(dy),
    bbox: [right[1], left[1]],
    children: [right[0], left[0]],
  });
  const quadrants = {
    subsectors: [sub(), sub(), sub(), sub()], // SE, NE, SW, NW
    nodes: [
      // East half, split at y = 0 heading east: south is the front.
      quadNode(1, 0, [NF_SUBSECTOR | 0, box(0, -1000, 0, 1000)], [NF_SUBSECTOR | 1, box(1000, 0, 0, 1000)]),
      // West half, the same.
      quadNode(1, 0, [NF_SUBSECTOR | 2, box(0, -1000, -1000, 0)], [NF_SUBSECTOR | 3, box(1000, 0, -1000, 0)]),
      // The root, split at x = 0 heading north: east is the front.
      quadNode(0, 1, [0, box(1000, -1000, 0, 1000)], [1, box(1000, -1000, -1000, 0)]),
    ],
  };
  const [SE, NE, SW, NW] = [0, 1, 2, 3];

  it('four quadrants, from the north-east one facing south-west: the far corner ahead comes last', () => {
    // NE is yours; SE and NW are beside you; SW is straight ahead but behind both.
    expect(visitOrder(quadrants, viewer(100, 100, ANG180 + ANG45))).toEqual([NE, SE, NW, SW]);
  });

  it('facing north-east, away from the other three: whole halves are skipped at once', () => {
    // The west half's box is culled at the root, so SW and NW are never even looked at.
    expect(visitOrder(quadrants, viewer(100, 100, ANG45))).toEqual([NE]);
  });

  it('with a full solid-seg list, nothing past your own subsector is visited', () => {
    const tables = initViewTables();
    const full = new ClipRanges(tables.viewwidth);
    full.clipSolid(0, 319, () => {});
    const order: number[] = [];
    renderBspNode(quadrants, viewer(100, 100, ANG180 + ANG45), (s) => order.push(s), { tables, solidsegs: full });
    expect(order).toEqual([NE]);
  });

  it('a map with no nodes is one subsector, always visited', () => {
    expect(visitOrder({ nodes: [], subsectors: [sub()] }, viewer(0, 0, 0))).toEqual([0]);
  });
});
