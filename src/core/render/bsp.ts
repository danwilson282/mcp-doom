// The BSP tree at run time: which side of a partition a point is on, and
// which subsector a point is in. Our R_PointOnSide and R_PointInSubsector
// (r_main.c). Lesson 17 adds the front-to-back walk (r_bsp.c).
import type { Level } from '../map/Level';
import { isSubsector, subsectorNum } from '../map/loadBsp';
import type { Node, Subsector } from '../map/types';
import { FixedMul, FRACBITS } from '../math/fixed';

/** The right (front) side of a partition: `children[0]`, `bbox[0]`. */
export const FRONT = 0;
/** The left (back) side: `children[1]`, `bbox[1]`. */
export const BACK = 1;

/**
 * Which side of the node's partition line the point (x, y) is on: FRONT (0,
 * to the right, looking along dx, dy) or BACK (1, to the left). All values
 * fixed. Our `R_PointOnSide` (r_main.c).
 */
export function pointOnSide(x: number, y: number, node: Node): 0 | 1 {
  // Fast paths: most partitions are vertical or horizontal (walls usually
  // are), and then one comparison answers it, no multiply.
  // VANILLA QUIRK: a point exactly on the line counts as west of a vertical
  // partition and south of a horizontal one (`<=`), whichever way it heads.
  if (node.dx === 0) {
    if (x <= node.x) return node.dy > 0 ? BACK : FRONT;
    return node.dy < 0 ? BACK : FRONT;
  }
  if (node.dy === 0) {
    if (y <= node.y) return node.dx < 0 ? BACK : FRONT;
    return node.dx > 0 ? BACK : FRONT;
  }

  // The general case: the sign of the 2D cross product of the partition's
  // direction and the vector to the point, compared as two halves.
  const dx = (x - node.x) | 0;
  const dy = (y - node.y) | 0;

  // Sign-bit shortcut: if the two products would have opposite signs, the
  // comparison is already decided, no multiply needed. XOR of the four sign
  // bits is 1 exactly when (node.dy·dx) and (dy·node.dx) differ in sign.
  if ((node.dy ^ node.dx ^ dx ^ dy) < 0) {
    // left = node.dy·dx is the negative one → left < right → back.
    return (node.dy ^ dx) < 0 ? BACK : FRONT;
  }

  // Partition directions are whole map units, so dropping their fraction
  // (`>> FRACBITS`) loses nothing. Integer × fixed >> 16 leaves a plain
  // integer (square map units), which only overflows past 2^31: a huge map.
  const left = FixedMul(node.dy >> FRACBITS, dx);
  const right = FixedMul(dy, node.dx >> FRACBITS);
  // VANILLA QUIRK: `<`, so a point on a diagonal partition is on the back.
  return right < left ? FRONT : BACK;
}

/**
 * The subsector (BSP leaf) that contains the point (x, y), fixed. Its
 * `sector` is the sector the point is in. Our `R_PointInSubsector`
 * (r_main.c).
 *
 * Starts at the root (the last node) and asks one side question per level,
 * so the cost is the tree's depth (about log2 of the subsector count), not
 * the size of the map. Every point gets an answer, even one outside the
 * walls: the partitions split all of space.
 */
export function pointInSubsector(level: Pick<Level, 'nodes' | 'subsectors'>, x: number, y: number): Subsector {
  // A map that is one convex room needs no partitions: no nodes, one subsector.
  if (level.nodes.length === 0) return level.subsectors[0]!;

  let nodenum = level.nodes.length - 1;
  while (!isSubsector(nodenum)) {
    const node = level.nodes[nodenum]!;
    nodenum = node.children[pointOnSide(x, y, node)];
  }
  return level.subsectors[subsectorNum(nodenum)]!;
}
