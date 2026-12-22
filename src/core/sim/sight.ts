// Line of sight: can one thing see another? Our P_CheckSight (p_sight.c).
//
// REJECT first: one bit says "these two sectors can never see each other".
// Otherwise a 2D trace from the looker to the target walks the BSP (not the
// blockmap) and tests every line it crosses: a one-sided line blocks, a
// two-sided one narrows the cone between the top and bottom sight slopes.
// Unlike a hitscan trace (pathTraverse) it only answers yes or no: no
// sorting, no things, and it stops at the first blocker.
import type { Level } from '../map/Level';
import { isSubsector, subsectorNum } from '../map/loadBsp';
import { canPossiblySee } from '../map/loadReject';
import { ML_TWOSIDED } from '../map/types';
import { FixedDiv, FRACBITS } from '../math/fixed';
import type { Mobj } from './Mobj';
import { type Divline, interceptVector } from './pathTraverse';

/**
 * Which side of the infinite line `node` the point (x, y) is on: 0 front
 * (right of its heading), 1 back, 2 on the line. Our `P_DivlineSide`
 * (p_sight.c). Unlike `pointOnDivlineSide`, "on the line" is its own answer:
 * sight treats a trace that only touches a line as crossing it, so it
 * can't slip between two walls that meet at a corner.
 *
 * The cross product is in whole map units (both factors lose all 16
 * fraction bits), so a point less than a unit off the line is "on" it.
 */
export function divlineSide(x: number, y: number, node: Divline): 0 | 1 | 2 {
  if (!node.dx) {
    if (x === node.x) return 2;
    if (x <= node.x) return node.dy > 0 ? 1 : 0;
    return node.dy < 0 ? 1 : 0;
  }
  if (!node.dy) {
    // VANILLA QUIRK: compares x with the line's y (a typo for `y == node->y`).
    // A point on the line falls through to the next test and counts as the
    // front; a point whose x happens to equal the line's y is "on" it.
    if (x === node.y) return 2;
    if (y <= node.y) return node.dx < 0 ? 1 : 0;
    return node.dx > 0 ? 1 : 0;
  }

  const dx = (x - node.x) | 0;
  const dy = (y - node.y) | 0;
  const left = Math.imul(node.dy >> FRACBITS, dx >> FRACBITS);
  const right = Math.imul(dy >> FRACBITS, node.dx >> FRACBITS);
  if (right < left) return 0;
  if (left === right) return 2;
  return 1;
}

/**
 * One sight check in progress: vanilla's p_sight.c globals (`strace`,
 * `t2x`/`t2y`, `sightzstart`, `topslope`, `bottomslope`) in one object.
 *
 * The slopes are heights at the far end of the trace, above the eyes
 * (fixed): "z per whole trace", not per map unit. So an edge a fraction
 * `frac` of the way along (fixed, from `interceptVector`) is at slope
 * `(edge - sightzstart) / frac`, one FixedDiv with no distance needed.
 */
export interface SightTrace {
  /** From the looker (x, y) to the target: `strace`. */
  trace: Divline;
  t2x: number;
  t2y: number;
  /** The looker's eye height, z. */
  sightzstart: number;
  /** The top and bottom of the cone the target can still be seen through. */
  topslope: number;
  bottomslope: number;
}

/**
 * Tests every line of subsector `num` the trace crosses: false as soon as
 * one blocks sight, true if the trace gets through. Narrows `sight`'s slopes
 * at each opening. The caller bumps `level.validcount` once per check, so a
 * two-sided line (a seg in the subsectors on both its sides) is tested once.
 * Our `P_CrossSubsector` (p_sight.c).
 */
export function crossSubsector(level: Pick<Level, 'subsectors' | 'segs' | 'validcount'>, num: number, sight: SightTrace): boolean {
  const sub = level.subsectors[num]!;
  for (let i = sub.firstline; i < sub.firstline + sub.numlines; i++) {
    const seg = level.segs[i]!;
    const line = seg.linedef;
    if (line.validcount === level.validcount) continue; // already checked from its other side
    line.validcount = level.validcount;

    // Crossed only if the line's ends are either side of the trace, and the
    // trace's ends either side of the line. "On" counts as a side of its own.
    const { v1, v2 } = line;
    if (divlineSide(v1.x, v1.y, sight.trace) === divlineSide(v2.x, v2.y, sight.trace)) continue;
    const divl: Divline = { x: v1.x, y: v1.y, dx: (v2.x - v1.x) | 0, dy: (v2.y - v1.y) | 0 };
    if (divlineSide(sight.trace.x, sight.trace.y, divl) === divlineSide(sight.t2x, sight.t2y, divl)) continue;

    // A one-sided line: a wall, nothing to see through.
    if (!(line.flags & ML_TWOSIDED)) return false;

    const front = seg.frontsector;
    const back = seg.backsector!;
    // The same floor and ceiling on both sides: nothing to block with.
    if (front.floorheight === back.floorheight && front.ceilingheight === back.ceilingheight) continue;

    // The opening: from the higher floor to the lower ceiling.
    const opentop = Math.min(front.ceilingheight, back.ceilingheight);
    const openbottom = Math.max(front.floorheight, back.floorheight);
    if (openbottom >= opentop) return false; // a closed door: quick out

    const frac = interceptVector(sight.trace, divl);
    if (front.floorheight !== back.floorheight) {
      const slope = FixedDiv((openbottom - sight.sightzstart) | 0, frac);
      if (slope > sight.bottomslope) sight.bottomslope = slope;
    }
    if (front.ceilingheight !== back.ceilingheight) {
      const slope = FixedDiv((opentop - sight.sightzstart) | 0, frac);
      if (slope < sight.topslope) sight.topslope = slope;
    }
    if (sight.topslope <= sight.bottomslope) return false; // the cone has shut
  }
  return true; // passed the subsector
}

/**
 * Walks the BSP from node (or child number) `bspnum` along the trace: the
 * side the looker is on first, then the far side only if the target is
 * over there. So it visits just the subsectors the trace passes through, in
 * order from the looker, and stops at the first that blocks. False if sight
 * is blocked. Our `P_CrossBSPNode` (p_sight.c).
 */
export function crossBSPNode(level: SightLevel, bspnum: number, sight: SightTrace): boolean {
  if (isSubsector(bspnum)) return crossSubsector(level, subsectorNum(bspnum), sight);

  const node = level.nodes[bspnum]!;
  // The looker's side. Exactly on the partition counts as the front, so a
  // trace along it still crosses both sides.
  let side = divlineSide(sight.trace.x, sight.trace.y, node);
  if (side === 2) side = 0;
  if (!crossBSPNode(level, node.children[side], sight)) return false;

  // The target on the same side: the trace never crosses the partition.
  // (VANILLA QUIRK: a target exactly on it, 2, is never "the same", so the
  // far side is walked too.)
  if (side === divlineSide(sight.t2x, sight.t2y, node)) return true;
  return crossBSPNode(level, node.children[side ^ 1], sight);
}

/** What a sight check reads from the level. */
export type SightLevel = Pick<Level, 'sectors' | 'reject' | 'nodes' | 'subsectors' | 'segs' | 'validcount'>;

/**
 * True if `t1` can see `t2`: from `t1`'s eyes (a quarter of its height
 * below its top) to any part of `t2`, head to feet. Other things never block
 * sight, only lines. Our `P_CheckSight` (p_sight.c).
 *
 * Not symmetric in general: the looker sees from its eyes, but is seen
 * anywhere on its body. No P_Random and no state but `validcount` touched.
 */
export function checkSight(level: SightLevel, t1: Mobj, t2: Mobj): boolean {
  // First check for trivial rejection: the node builder worked out which
  // sectors can never see each other.
  const s1 = level.sectors.indexOf(t1.subsector.sector);
  const s2 = level.sectors.indexOf(t2.subsector.sector);
  if (!canPossiblySee(level.reject, s1, s2)) return false;

  // An unobstructed line of sight is possible: look from the eyes of t1 to any part of t2.
  level.validcount++;
  const sightzstart = (t1.z + t1.height - (t1.height >> 2)) | 0;
  const sight: SightTrace = {
    trace: { x: t1.x, y: t1.y, dx: (t2.x - t1.x) | 0, dy: (t2.y - t1.y) | 0 },
    t2x: t2.x,
    t2y: t2.y,
    sightzstart,
    topslope: (t2.z + t2.height - sightzstart) | 0,
    bottomslope: (t2.z - sightzstart) | 0,
  };
  // The root is the last node the node builder wrote. With no nodes, vanilla
  // starts at -1, which has the NF_SUBSECTOR bit: it special-cases it as
  // subsector 0.
  if (level.nodes.length === 0) return crossSubsector(level, 0, sight);
  return crossBSPNode(level, level.nodes.length - 1, sight);
}
