import type { BBox } from '../math/bbox';
import { toFixed } from '../math/fixed';
import type { BinaryReader } from '../wad/BinaryReader';
import { lookup, readRecords } from './records';
import { type Line, ML_TWOSIDED, type Node, type Seg, type Side, type Subsector, type Vertex } from './types';

/**
 * Loaders for the BSP lumps the node builder wrote: SEGS, SSECTORS and
 * NODES. Our P_LoadSegs, P_LoadSubsectors and P_LoadNodes (p_setup.c).
 *
 * The engine never builds the tree. It only reads the node builder's output
 * and links it to the geometry from Lesson 08.
 */

/** Size of `mapseg_t` on disk: v1, v2, angle, linedef, side, offset. */
const MAPSEG_SIZE = 12;

/** SEGS → segs linked to their vertexes, line, side and sectors. Our `P_LoadSegs`. */
export function loadSegs(
  lump: Uint8Array<ArrayBuffer>,
  vertexes: readonly Vertex[],
  lines: readonly Line[],
  sides: readonly Side[],
): Seg[] {
  return readRecords(lump, MAPSEG_SIZE, (r, i) => {
    const owner = `seg ${i}`;
    const v1 = lookup(vertexes, r.i16(), owner, 'vertex', 'vertexes');
    const v2 = lookup(vertexes, r.i16(), owner, 'vertex', 'vertexes');
    // Only the top 16 bits of the angle are stored. `<< 16` puts them back on
    // top, and `>>> 0` keeps the result an unsigned BAM angle.
    const angle = (r.i16() << 16) >>> 0;
    const linenum = r.i16();
    const linedef = lookup(lines, linenum, owner, 'linedef', 'linedefs');
    const side = r.i16();
    const offset = toFixed(r.i16());

    if (side !== 0 && side !== 1) throw new Error(`Map: ${owner}: side must be 0 or 1, not ${side}`);
    const sidenum = linedef.sidenum[side];
    if (sidenum === -1) throw new Error(`Map: ${owner}: linedef ${linenum} has no side ${side}`);
    const sidedef = sides[sidenum]!; // loadLineDefs already checked it exists

    // VANILLA QUIRK: the back sector comes from the ML_TWOSIDED flag, not
    // from whether the line has a second side. A line with a back side but
    // no flag renders as a solid wall. (The reverse, flag but no back side,
    // made vanilla read sides[-1]; we refuse it.)
    let backsector = null;
    if (linedef.flags & ML_TWOSIDED) {
      const othernum = linedef.sidenum[side ^ 1];
      if (othernum === -1) {
        throw new Error(`Map: ${owner}: linedef ${linenum} is flagged two-sided but has no back side`);
      }
      backsector = sides[othernum]!.sector;
    }

    return { v1, v2, offset, angle, sidedef, linedef, frontsector: sidedef.sector, backsector };
  });
}

/** Size of `mapsubsector_t` on disk: numsegs, firstseg. */
const MAPSUBSECTOR_SIZE = 4;

/**
 * SSECTORS → subsectors, each a run of segs, with its sector. Our
 * `P_LoadSubsectors`, plus the line of `P_GroupLines` that sets the sector:
 * the disk doesn't store it, so it comes from the first seg.
 *
 * Vanilla loads subsectors before segs and links them up later; we load
 * segs first so every subsector is complete as soon as it's built.
 */
export function loadSubsectors(lump: Uint8Array<ArrayBuffer>, segs: readonly Seg[]): Subsector[] {
  return readRecords(lump, MAPSUBSECTOR_SIZE, (r, i) => {
    const numlines = r.i16();
    const firstline = r.i16();
    const owner = `subsector ${i}`;
    // Vanilla checks neither: an empty subsector reads whatever seg happens
    // to be at `firstline`, and a run past the end reads past the array.
    if (numlines <= 0) throw new Error(`Map: ${owner}: has no segs`);
    const last = firstline + numlines - 1;
    if (firstline < 0 || last >= segs.length) {
      throw new Error(`Map: ${owner}: segs ${firstline}..${last} do not exist (map has ${segs.length} segs)`);
    }
    return { sector: segs[firstline]!.sidedef.sector, numlines, firstline };
  });
}

/**
 * Bit 15 of a node child number: "this child is a leaf". The other 15 bits
 * are then a subsector number. Our `NF_SUBSECTOR` (r_bsp.h).
 */
export const NF_SUBSECTOR = 0x8000;

/** Whether a node child number points at a subsector (a leaf). */
export function isSubsector(child: number): boolean {
  return (child & NF_SUBSECTOR) !== 0;
}

/** The subsector number in a leaf child number. */
export function subsectorNum(child: number): number {
  return child & ~NF_SUBSECTOR;
}

/** Size of `mapnode_t` on disk: x, y, dx, dy, bbox[2][4], children[2]. */
const MAPNODE_SIZE = 28;

/**
 * NODES → the BSP tree, partitions and boxes in fixed point. Our
 * `P_LoadNodes`. The root is the last node: the node builder writes
 * children before their parents.
 */
export function loadNodes(lump: Uint8Array<ArrayBuffer>, numsubsectors: number): Node[] {
  const numnodes = Math.floor(lump.byteLength / MAPNODE_SIZE);
  return readRecords(lump, MAPNODE_SIZE, (r, i) => {
    const x = toFixed(r.i16());
    const y = toFixed(r.i16());
    const dx = toFixed(r.i16());
    const dy = toFixed(r.i16());
    const bbox: [BBox, BBox] = [readBox(r), readBox(r)];
    // Unsigned: with bit 15 as the leaf flag, a signed read would make every
    // leaf a negative number.
    const children: [number, number] = [r.u16(), r.u16()];

    // Vanilla follows children unchecked while rendering. We check once here.
    for (const [side, child] of children.entries()) {
      const [kind, num, count] = isSubsector(child)
        ? ['subsector', subsectorNum(child), numsubsectors]
        : ['node', child, numnodes];
      if (num >= count) {
        throw new Error(`Map: node ${i}: child ${side} is ${kind} ${num}, which does not exist (map has ${count} ${kind}s)`);
      }
    }

    return { x, y, dx, dy, bbox, children };
  });
}

/** One `[top, bottom, left, right]` box, in the on-disk order, as fixed. */
function readBox(r: BinaryReader): BBox {
  return [toFixed(r.i16()), toFixed(r.i16()), toFixed(r.i16()), toFixed(r.i16())];
}
