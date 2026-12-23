import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { loadLevel } from '../map/Level';
import { NF_SUBSECTOR } from '../map/loadBsp';
import type { Node, Sector, Subsector } from '../map/types';
import { toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { pointInSubsector, pointOnSide } from './bsp';

/** A node with this partition, in whole map units. Children and boxes don't matter to pointOnSide. */
function partition(x: number, y: number, dx: number, dy: number): Node {
  return {
    x: toFixed(x),
    y: toFixed(y),
    dx: toFixed(dx),
    dy: toFixed(dy),
    bbox: [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    children: [0, 0],
  };
}

const side = (x: number, y: number, node: Node): number => pointOnSide(toFixed(x), toFixed(y), node);

describe('pointOnSide: axis-aligned partitions (the fast paths)', () => {
  it('heading north: east is the right (front, 0), west the left (back, 1)', () => {
    const north = partition(128, 0, 0, 128);
    expect(side(200, 50, north)).toBe(0);
    expect(side(50, 50, north)).toBe(1);
  });

  it('heading south: the sides swap', () => {
    const south = partition(128, 128, 0, -128);
    expect(side(200, 50, south)).toBe(1);
    expect(side(50, 50, south)).toBe(0);
  });

  it('heading east: south is the front, north the back', () => {
    const east = partition(0, 64, 256, 0);
    expect(side(10, 0, east)).toBe(0);
    expect(side(10, 100, east)).toBe(1);
  });

  it('heading west: the sides swap', () => {
    const west = partition(256, 64, -256, 0);
    expect(side(10, 0, west)).toBe(1);
    expect(side(10, 100, west)).toBe(0);
  });

  it('a point exactly on the line counts as west of a vertical one, south of a horizontal one (VANILLA QUIRK)', () => {
    // `x <= node->x` and `y <= node->y`: a compass rule, not a front/back one.
    expect(side(128, 999, partition(128, 0, 0, 128))).toBe(1); // west of north-heading = back
    expect(side(128, 999, partition(128, 128, 0, -128))).toBe(0); // west of south-heading = front
    expect(side(-5, 64, partition(0, 64, 256, 0))).toBe(0); // south of east-heading = front
    expect(side(-5, 64, partition(256, 64, -256, 0))).toBe(1); // south of west-heading = back
  });

  it('only the partition line matters, not where along it the point is', () => {
    const north = partition(128, 0, 0, 128);
    expect(side(129, -10000, north)).toBe(0);
    expect(side(129, 10000, north)).toBe(0);
  });

  it('a fraction of a unit counts', () => {
    const north = partition(128, 0, 0, 128);
    expect(pointOnSide(toFixed(128) + 1, 0, north)).toBe(0);
  });
});

describe('pointOnSide: diagonal partitions (the cross product)', () => {
  it('heading north-east from the origin: south-east is the front, north-west the back', () => {
    const ne = partition(0, 0, 64, 64);
    expect(side(100, 0, ne)).toBe(0);
    expect(side(0, 100, ne)).toBe(1);
  });

  it('a point on a diagonal line goes to the back (VANILLA QUIRK: `right < left`, so a tie is back)', () => {
    expect(side(32, 32, partition(0, 0, 64, 64))).toBe(1);
    expect(side(32, 32, partition(64, 64, -64, -64))).toBe(1); // the same line, heading the other way
  });

  it("the partition's own start point can come out front (VANILLA QUIRK: the sign shortcut counts 0 as positive)", () => {
    // Exactly on the line, so "back" by the rule above, but heading
    // north-west the shortcut fires first and says front.
    expect(side(64, 64, partition(64, 64, -64, 64))).toBe(0);
    expect(side(64, 64, partition(64, 64, 64, 64))).toBe(1); // north-east: no shortcut, the tie rule
  });

  /**
   * The exact answer, in doubles: at whole map units these products are
   * below 2^40, far inside a double's 53 bits. Positive cross product
   * (partition × point) means the point is to the left: back.
   */
  function exactSide(px: number, py: number, nx: number, ny: number, ndx: number, ndy: number): 0 | 1 {
    const cross = ndx * (py - ny) - ndy * (px - nx);
    return cross >= 0 ? 1 : 0; // 0 (on the line) is back, as in vanilla
  }

  const diagonals: [number, number, number, number][] = [
    [0, 0, 64, 64],
    [128, -32, -96, 40],
    [-300, 200, 17, -250],
    [1000, 1000, -3, -7],
    [-512, 64, 2048, 1],
    [77, -77, -1, 1999],
  ];

  it.each(diagonals)('partition from (%i, %i) along (%i, %i) agrees with the exact cross product', (nx, ny, ndx, ndy) => {
    const node = partition(nx, ny, ndx, ndy);
    for (let x = -1200; x <= 1200; x += 37) {
      for (let y = -1200; y <= 1200; y += 41) {
        if (side(x, y, node) !== exactSide(x, y, nx, ny, ndx, ndy)) {
          throw new Error(`(${x}, ${y}): got ${side(x, y, node)}`);
        }
      }
    }
  });
});

describe('pointInSubsector: walking the tree', () => {
  const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');
  const at = (x: number, y: number): number => level.subsectors.indexOf(pointInSubsector(level, toFixed(x), toFixed(y)));

  it('two rooms, one node: east of the partition is subsector 0 (sector 1), west is subsector 1 (sector 0)', () => {
    expect(at(192, 64)).toBe(0);
    expect(at(64, 64)).toBe(1);
    expect(pointInSubsector(level, toFixed(192), toFixed(64)).sector).toBe(level.sectors[1]);
    expect(pointInSubsector(level, toFixed(64), toFixed(64)).sector).toBe(level.sectors[0]);
  });

  it('on the partition itself (x = 128) the point goes west, into subsector 1', () => {
    expect(at(128, 64)).toBe(1);
  });

  it('every point gets an answer, even outside the map: the tree splits all of space', () => {
    expect(at(5000, -5000)).toBe(0);
    expect(at(-5000, 5000)).toBe(1);
  });

  /** A leaf with its own sector, so each one is easy to tell apart. */
  const leaf = (tag: number): Subsector => ({ sector: sector(tag), numlines: 1, firstline: 0 });
  const sector = (tag: number): Sector => ({
    floorheight: 0,
    ceilingheight: 0,
    floorpic: 'FLOOR0_1',
    ceilingpic: 'CEIL1_1',
    lightlevel: 160,
    special: 0,
    tag,
    thinglist: null,
    lines: [],
    blockbox: [-1, 0, 0, -1],
    specialdata: null,
    soundtarget: null,
    soundtraversed: 0,
    soundorg: { x: 0, y: 0 },
    validcount: 0,
  });
  const node = (x: number, y: number, dx: number, dy: number, right: number, left: number): Node => ({
    x: toFixed(x),
    y: toFixed(y),
    dx: toFixed(dx),
    dy: toFixed(dy),
    bbox: [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    children: [right, left],
  });

  it('a map with no nodes is one subsector, and every point is in it (vanilla special case)', () => {
    const one = leaf(0);
    expect(pointInSubsector({ nodes: [], subsectors: [one] }, toFixed(-999), toFixed(12345))).toBe(one);
  });

  it('two levels deep: four quadrants, each found by two questions', () => {
    // Root (last) splits at x = 0 heading north: east is its front. Each
    // half is split at y = 0 heading east: south is the front.
    const tree = {
      subsectors: [leaf(0), leaf(1), leaf(2), leaf(3)],
      nodes: [
        node(0, 0, 1, 0, NF_SUBSECTOR | 0, NF_SUBSECTOR | 1), // east half: SE, NE
        node(0, 0, 1, 0, NF_SUBSECTOR | 2, NF_SUBSECTOR | 3), // west half: SW, NW
        node(0, 0, 0, 1, 0, 1), // root
      ],
    };
    const quadrant = (x: number, y: number): number =>
      tree.subsectors.indexOf(pointInSubsector(tree, toFixed(x), toFixed(y)));
    expect([quadrant(10, -10), quadrant(10, 10), quadrant(-10, -10), quadrant(-10, 10)]).toEqual([0, 1, 2, 3]);
  });
});
