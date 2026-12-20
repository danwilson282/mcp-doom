// The BSP tree at run time: which side of a partition a point is on, and
// which subsector a point is in. Our R_PointOnSide and R_PointInSubsector
// (r_main.c). And the front-to-back walk that decides what the renderer
// looks at, and in what order: R_RenderBSPNode and R_CheckBBox (r_bsp.c).
import type { Level } from '../map/Level';
import { isSubsector, subsectorNum } from '../map/loadBsp';
import type { Node, Subsector } from '../map/types';
import { ANG90, ANG180, ANGLETOFINESHIFT } from '../math/angle';
import { type BBox, BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP } from '../math/bbox';
import { FixedMul, FRACBITS } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import type { ClipRanges } from './clipRanges';
import type { ViewTables } from './view';

/** The right (front) side of a partition: `children[0]`, `bbox[0]`. */
export const FRONT = 0;
/** The left (back) side: `children[1]`, `bbox[1]`. */
export const BACK = 1;

/**
 * Which side of the node's partition line the point (x, y) is on: FRONT (0,
 * to the right, looking along dx, dy) or BACK (1, to the left). All values
 * fixed. Our `R_PointOnSide` (r_main.c).
 */
export function pointOnSide(x: number, y: number, node: Pick<Node, 'x' | 'y' | 'dx' | 'dy'>): 0 | 1 {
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

/**
 * Where the view is from: vanilla's globals `viewx`, `viewy` (fixed) and
 * `viewangle` (BAM). The player fits this shape, and so does the full
 * per-frame `ViewSetup` (view.ts).
 */
export interface Viewer {
  x: number;
  y: number;
  angle: number;
}

/**
 * What the walk needs to skip what solid walls already hide: the
 * angle-to-column table and this frame's solid-seg list.
 */
export interface Occlusion {
  tables: Pick<ViewTables, 'viewangletox'>;
  solidsegs: ClipRanges;
}

/**
 * Half the field of view: how far either side of straight ahead is still on
 * screen, BAM. Vanilla's `clipangle`, which `R_InitTextureMapping` sets to
 * `xtoviewangle[0]`: for a 320-wide view that is 0x20080000, one fine angle
 * (about 0.04°) past 45°, because the screen's edge column rounds outward.
 * `initViewTables` (view.ts) derives it; view.test.ts checks the two agree.
 */
export const CLIPANGLE = 0x20080000;

/**
 * For each of the 9 places the viewer can be around a box (`boxy << 2 |
 * boxx`; 3 and 7 never happen), the two corners that bound the box as seen
 * from there: `[x1, y1, x2, y2]` as BOX* indices. Corner 1 is on the left
 * of the view, corner 2 on the right. Index 5 is inside the box: unused.
 * Our `checkcoord` (r_bsp.c).
 */
export const CHECKCOORD: readonly (readonly [number, number, number, number])[] = [
  [BOXRIGHT, BOXTOP, BOXLEFT, BOXBOTTOM], // 0: above, left of the box
  [BOXRIGHT, BOXTOP, BOXLEFT, BOXTOP], // 1: above
  [BOXRIGHT, BOXBOTTOM, BOXLEFT, BOXTOP], // 2: above, right
  [0, 0, 0, 0],
  [BOXLEFT, BOXTOP, BOXLEFT, BOXBOTTOM], // 4: left
  [0, 0, 0, 0], // 5: inside
  [BOXRIGHT, BOXBOTTOM, BOXRIGHT, BOXTOP], // 6: right
  [0, 0, 0, 0],
  [BOXLEFT, BOXTOP, BOXRIGHT, BOXBOTTOM], // 8: below, left
  [BOXLEFT, BOXBOTTOM, BOXRIGHT, BOXBOTTOM], // 9: below
  [BOXLEFT, BOXBOTTOM, BOXRIGHT, BOXTOP], // 10: below, right
];

/**
 * Could any of this box be on screen? The angle half of `R_CheckBBox`
 * (r_bsp.c): find the two corners that bound the box as seen from the
 * viewer, turn them into angles relative to the facing, and see whether
 * that range overlaps the view (facing ± `clipangle`).
 *
 * With `occlusion` it does the rest of `R_CheckBBox` too: turns the
 * clipped angles into screen columns and asks whether solid walls already
 * cover all of them (Lesson 20). Without it, only the angles are checked.
 */
export function checkBBox(viewer: Viewer, box: BBox, clipangle = CLIPANGLE, occlusion?: Occlusion): boolean {
  // Which of the 9 regions around the box is the viewer in?
  const boxx = viewer.x <= box[BOXLEFT] ? 0 : viewer.x < box[BOXRIGHT] ? 1 : 2;
  const boxy = viewer.y >= box[BOXTOP] ? 0 : viewer.y > box[BOXBOTTOM] ? 1 : 2;
  const boxpos = (boxy << 2) + boxx;
  if (boxpos === 5) return true; // inside the box: some of it is always in view

  const [cx1, cy1, cx2, cy2] = CHECKCOORD[boxpos]!;
  // Angles relative to the facing: 0 is straight ahead, positive is left.
  let angle1 = (pointToAngle2(viewer.x, viewer.y, box[cx1]!, box[cy1]!) - viewer.angle) >>> 0;
  let angle2 = (pointToAngle2(viewer.x, viewer.y, box[cx2]!, box[cy2]!) - viewer.angle) >>> 0;

  // How wide the box looks. 180° or more means the viewer is on the box's
  // edge, with the box filling half of everything around them: call it visible.
  // VANILLA QUIRK: only on the top and right edges. pointToAngle makes due
  // north ANG90 - 1 and due west ANG180 - 1, so on the left and bottom edges
  // the span is ANG180 - 1 and the clipping below decides instead.
  const span = (angle1 - angle2) >>> 0;
  if (span >= ANG180) return true;

  // Clip the left corner to the left edge of the view. Adding clipangle
  // turns "within ±clipangle" into "within 0..2·clipangle", one unsigned
  // compare. If the box's right corner is off the left edge too, it's
  // entirely off screen.
  let tspan = (angle1 + clipangle) >>> 0;
  if (tspan > 2 * clipangle) {
    tspan = (tspan - 2 * clipangle) >>> 0;
    if (tspan >= span) return false; // entirely off the left
    angle1 = clipangle;
  }
  // The same for the right corner and the right edge.
  tspan = (clipangle - angle2) >>> 0;
  if (tspan > 2 * clipangle) {
    tspan = (tspan - 2 * clipangle) >>> 0;
    if (tspan >= span) return false; // entirely off the right
    angle2 = -clipangle >>> 0;
  }
  if (!occlusion) return true;

  // The columns the box spans: edges sx1..sx2, so columns sx1..sx2 − 1.
  const { viewangletox } = occlusion.tables;
  const sx1 = viewangletox[((angle1 + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
  const sx2 = viewangletox[((angle2 + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
  // Thinner than a column: nothing in it can cover a column either.
  if (sx1 === sx2) return false;
  // Visible unless one solid range already hides every one of them.
  return !occlusion.solidsegs.covers(sx1, sx2 - 1);
}

/**
 * Walks the BSP tree front to back from the viewer, calling `visit` with
 * each subsector's index in the order a renderer should draw them: nearest
 * first. Halves of the map whose bounding box is out of view are skipped
 * whole. Our `R_RenderBSPNode` (r_bsp.c), with vanilla's `R_Subsector`
 * passed in as `visit`.
 *
 * Why this order is front to back: the viewer is on one side of every
 * partition, and nothing on the far side can block the view of anything on
 * the near side (the partition is a straight line between them). So "near
 * child, then far child", all the way down, sorts the whole map by
 * occlusion with no sorting at all.
 */
export function renderBspNode(
  level: Pick<Level, 'nodes' | 'subsectors'>,
  viewer: Viewer,
  visit: (subsector: number) => void,
  occlusion?: Occlusion,
): void {
  // Vanilla starts at `numnodes - 1`: with no nodes that's -1, and -1 has
  // the NF_SUBSECTOR bit, which it special-cases as subsector 0.
  if (level.nodes.length === 0) {
    visit(0);
    return;
  }
  const walk = (bspnum: number): void => {
    if (isSubsector(bspnum)) {
      visit(subsectorNum(bspnum));
      return;
    }
    const node = level.nodes[bspnum]!;
    const side = pointOnSide(viewer.x, viewer.y, node);
    // The near side, the one the viewer is in: always, unchecked. A viewer
    // inside the map is inside its box, so the check would only say yes.
    walk(node.children[side]);
    // The far side: only if some of its box could be on screen.
    if (checkBBox(viewer, node.bbox[side ^ 1]!, CLIPANGLE, occlusion)) walk(node.children[side ^ 1]!);
  };
  walk(level.nodes.length - 1);
}
