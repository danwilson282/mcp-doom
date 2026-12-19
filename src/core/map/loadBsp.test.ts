import { describe, expect, it } from '@jest/globals';
import {
  lineDefsLump,
  type MapNodeSpec,
  nodesLump,
  sectorsLump,
  segsLump,
  sideDefsLump,
  subsectorsLump,
  vertexesLump,
} from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { ANG90, ANG180, ANG270 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { isSubsector, loadNodes, loadSegs, loadSubsectors, NF_SUBSECTOR, subsectorNum } from './loadBsp';
import { loadLineDefs, loadSectors, loadSideDefs, loadVertexes } from './loadGeometry';
import { ML_TWOSIDED } from './types';

/** Lesson 08's geometry for the two-room map, ready for the BSP loaders. */
function twoRoomGeometry() {
  const vertexes = loadVertexes(vertexesLump(TWO_ROOM_MAP.vertexes));
  const sectors = loadSectors(sectorsLump(TWO_ROOM_MAP.sectors));
  const sides = loadSideDefs(sideDefsLump(TWO_ROOM_MAP.sidedefs), sectors);
  const lines = loadLineDefs(lineDefsLump(TWO_ROOM_MAP.linedefs), vertexes, sides);
  return { vertexes, sectors, sides, lines };
}

describe('loadSegs (P_LoadSegs)', () => {
  const g = twoRoomGeometry();
  const segs = loadSegs(segsLump(TWO_ROOM_MAP.segs), g.vertexes, g.lines, g.sides);

  it('reads one seg per 12-byte record', () => {
    expect(segsLump(TWO_ROOM_MAP.segs).byteLength).toBe(8 * 12);
    expect(segs).toHaveLength(8);
  });

  it('links each seg to its vertexes, linedef and sidedef', () => {
    const seg = segs[3]!; // the divider's front: v1 → v4, line 6, side 0
    expect(seg.v1).toBe(g.vertexes[1]);
    expect(seg.v2).toBe(g.vertexes[4]);
    expect(seg.linedef).toBe(g.lines[6]);
    expect(seg.sidedef).toBe(g.sides[6]);
  });

  it('widens the on-disk angle short to a full BAM angle', () => {
    // The disk stores only the top 16 bits of the angle.
    expect(segs.slice(0, 4).map((s) => s.angle)).toEqual([ANG180, ANG270, 0, ANG90]);
  });

  it('converts the offset along the linedef to fixed point', () => {
    const [seg] = loadSegs(
      segsLump([{ v1: 0, v2: 1, angle: 0, linedef: 0, offset: 40 }]),
      g.vertexes,
      g.lines,
      g.sides,
    );
    expect(seg!.offset).toBe(40 * FRACUNIT);
  });

  it("takes its front sector from the side it's on and its back from the other side", () => {
    const [west, east] = g.sectors;
    expect(segs[3]!.frontsector).toBe(east); // divider, side 0
    expect(segs[3]!.backsector).toBe(west);
    expect(segs[7]!.frontsector).toBe(west); // divider, side 1: the other way round
    expect(segs[7]!.backsector).toBe(east);
    expect(segs[7]!.sidedef).toBe(g.sides[7]);
    expect(segs[0]!.backsector).toBeNull(); // a solid wall
  });

  it('VANILLA QUIRK: has a back sector only if the line is flagged ML_TWOSIDED', () => {
    // The same divider, but the flag is missing: the back side is ignored.
    const lines = loadLineDefs(
      lineDefsLump(TWO_ROOM_MAP.linedefs.map((l) => ({ ...l, flags: l.flags & ~ML_TWOSIDED }))),
      g.vertexes,
      g.sides,
    );
    const unflagged = loadSegs(segsLump(TWO_ROOM_MAP.segs), g.vertexes, lines, g.sides);
    expect(unflagged[3]!.backsector).toBeNull();
  });

  it('fails loudly on bad references', () => {
    const load = (seg: Parameters<typeof segsLump>[0][number]) => () =>
      loadSegs(segsLump([seg]), g.vertexes, g.lines, g.sides);
    expect(load({ v1: 9, v2: 0, angle: 0, linedef: 0 })).toThrow('seg 0: vertex 9 does not exist (map has 6 vertexes)');
    expect(load({ v1: 0, v2: 1, angle: 0, linedef: 7 })).toThrow('seg 0: linedef 7 does not exist (map has 7 linedefs)');
    expect(load({ v1: 0, v2: 1, angle: 0, linedef: 0, side: 2 })).toThrow('seg 0: side must be 0 or 1, not 2');
    expect(load({ v1: 0, v2: 1, angle: 0, linedef: 0, side: 1 })).toThrow('seg 0: linedef 0 has no side 1');
  });

  it('fails loudly on a two-sided line with no back side', () => {
    const lines = loadLineDefs(
      lineDefsLump([{ ...TWO_ROOM_MAP.linedefs[0]!, flags: ML_TWOSIDED }]),
      g.vertexes,
      g.sides,
    );
    expect(() => loadSegs(segsLump([{ v1: 1, v2: 0, angle: 0, linedef: 0 }]), g.vertexes, lines, g.sides)).toThrow(
      'seg 0: linedef 0 is flagged two-sided but has no back side',
    );
  });
});

describe('loadSubsectors (P_LoadSubsectors + P_GroupLines)', () => {
  const g = twoRoomGeometry();
  const segs = loadSegs(segsLump(TWO_ROOM_MAP.segs), g.vertexes, g.lines, g.sides);

  it('reads one subsector per 4-byte record: a run of segs', () => {
    const subsectors = loadSubsectors(subsectorsLump(TWO_ROOM_MAP.subsectors), segs);
    expect(subsectorsLump(TWO_ROOM_MAP.subsectors).byteLength).toBe(2 * 4);
    expect(subsectors.map(({ numlines, firstline }) => [numlines, firstline])).toEqual([
      [4, 0],
      [4, 4],
    ]);
  });

  it("takes each subsector's sector from its first seg", () => {
    const [east, west] = loadSubsectors(subsectorsLump(TWO_ROOM_MAP.subsectors), segs);
    expect(east!.sector).toBe(g.sectors[1]);
    expect(west!.sector).toBe(g.sectors[0]);
  });

  it('fails loudly on an empty subsector', () => {
    expect(() => loadSubsectors(subsectorsLump([{ numsegs: 0, firstseg: 0 }]), segs)).toThrow(
      'subsector 0: has no segs',
    );
  });

  it('fails loudly on a seg run past the end of SEGS', () => {
    expect(() => loadSubsectors(subsectorsLump([{ numsegs: 4, firstseg: 6 }]), segs)).toThrow(
      'subsector 0: segs 6..9 do not exist (map has 8 segs)',
    );
  });
});

describe('NF_SUBSECTOR: decoding a child number', () => {
  it('is bit 15', () => {
    expect(NF_SUBSECTOR).toBe(0x8000);
  });

  it('marks leaves; the low 15 bits are the subsector number', () => {
    expect(isSubsector(0x8000 | 5)).toBe(true);
    expect(subsectorNum(0x8000 | 5)).toBe(5);
    expect(subsectorNum(0xffff)).toBe(0x7fff);
  });

  it('without bit 15, a child is another node', () => {
    expect(isSubsector(0)).toBe(false);
    expect(isSubsector(0x7fff)).toBe(false);
  });
});

/** A node whose geometry doesn't matter, only its children. */
function nodeWith(children: [number, number]): MapNodeSpec {
  return { x: 0, y: 0, dx: 1, dy: 0, bbox: [[0, 0, 0, 0], [0, 0, 0, 0]], children };
}

describe('loadNodes (P_LoadNodes)', () => {
  it('reads one node per 28-byte record, partition and boxes in fixed point', () => {
    expect(nodesLump(TWO_ROOM_MAP.nodes).byteLength).toBe(28);
    const [node] = loadNodes(nodesLump(TWO_ROOM_MAP.nodes), 2);
    expect(node).toEqual({
      x: 128 * FRACUNIT,
      y: 0,
      dx: 0,
      dy: 128 * FRACUNIT,
      bbox: [
        [128 * FRACUNIT, 0, 128 * FRACUNIT, 256 * FRACUNIT], // right child: the east room
        [128 * FRACUNIT, 0, 0, 128 * FRACUNIT], // left child: the west room
      ],
      children: [0x8000 | 0, 0x8000 | 1],
    });
  });

  it('reads children unsigned, so a leaf flag is not a negative number', () => {
    // 0x9c40 read as a signed short would be -25536.
    const [node] = loadNodes(nodesLump([nodeWith([0x8000 | 7232, 0x8000])]), 7233);
    expect(node!.children[0]).toBe(0x9c40);
  });

  it('accepts node children that point at other nodes', () => {
    const nodes = loadNodes(nodesLump([nodeWith([0x8000 | 0, 0x8000 | 1]), nodeWith([0, 0x8000 | 2])]), 3);
    expect(nodes[1]!.children).toEqual([0, 0x8000 | 2]);
  });

  it('fails loudly on a child that does not exist', () => {
    expect(() => loadNodes(nodesLump([nodeWith([0x8000 | 2, 0x8000])]), 2)).toThrow(
      'node 0: child 0 is subsector 2, which does not exist (map has 2 subsectors)',
    );
    expect(() => loadNodes(nodesLump([nodeWith([0x8000, 1])]), 2)).toThrow(
      'node 0: child 1 is node 1, which does not exist (map has 1 nodes)',
    );
  });
});
