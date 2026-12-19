// Walls, horizontally: which screen columns a seg covers. Our R_AddLine
// (r_bsp.c), the part before it hands the columns to the clipper: angles to
// both ends, back-face culling, clipping to the field of view, and the two
// lookups into viewangletox. Then which clipper a seg goes to: solid, pass
// or neither (classifyLine).
import type { Sector, Side, Vertex } from '../map/types';
import { ANG90, ANG180, ANGLETOFINESHIFT } from '../math/angle';
import { pointToAngle2 } from '../math/pointToAngle';
import type { ViewSetup, ViewTables } from './view';

/** The screen columns a wall covers: `x1` to `x2`, both included. */
export interface ColumnSpan {
  x1: number;
  x2: number;
  /**
   * The world angle from the viewer to v1 (BAM), taken before any clipping:
   * vanilla's `rw_angle1`, which `R_StoreWallRange` measures the wall's
   * distance from (walls.ts).
   */
  angle1: number;
}

/**
 * The columns the seg from `v1` to `v2` covers on screen, or null if none.
 * Our `R_AddLine` (r_bsp.c), up to the point where vanilla passes
 * `x1, x2 − 1` to `R_ClipSolidWallSegment` or `R_ClipPassWallSegment`.
 */
export function addLine(tables: ViewTables, view: ViewSetup, seg: { v1: Vertex; v2: Vertex }): ColumnSpan | null {
  // World angles from the viewer to both ends.
  let angle1 = pointToAngle2(view.viewx, view.viewy, seg.v1.x, seg.v1.y);
  let angle2 = pointToAngle2(view.viewx, view.viewy, seg.v2.x, seg.v2.y);
  const rwAngle1 = angle1; // kept for the wall's distance: clipping moves angle1

  // Back-face culling. From the front, v1 is on our left and v2 on our
  // right, so angle1 − angle2 is how wide the wall looks: under 180°. From
  // behind, v1 is on the right, the subtraction wraps, and the "width" is
  // 180° or more. One unsigned compare throws away about half the map.
  const span = (angle1 - angle2) >>> 0;
  if (span >= ANG180) return null;

  // Relative to the facing: 0 straight ahead, positive left.
  angle1 = (angle1 - view.viewangle) >>> 0;
  angle2 = (angle2 - view.viewangle) >>> 0;

  // Is v1 off the left edge? Shifting by clipangle turns "within ±clipangle"
  // into "within 0..2·clipangle": one unsigned compare. If so, how far past
  // the edge it is (tspan) tells us whether the whole wall is: a wall that
  // looks span wide can't reach back on screen from further out than that.
  let tspan = (angle1 + tables.clipangle) >>> 0;
  if (tspan > 2 * tables.clipangle) {
    tspan = (tspan - 2 * tables.clipangle) >>> 0;
    if (tspan >= span) return null; // all of it is off the left
    angle1 = tables.clipangle; // some of it is on screen: start it at the left edge
  }
  // The same for v2 and the right edge.
  tspan = (tables.clipangle - angle2) >>> 0;
  if (tspan > 2 * tables.clipangle) {
    tspan = (tspan - 2 * tables.clipangle) >>> 0;
    if (tspan >= span) return null; // all of it is off the right
    angle2 = -tables.clipangle >>> 0; // end it at the right edge
  }

  // Both angles are now within ±clipangle, so both index viewangletox
  // safely: an end more than 90° away would have run off the table.

  const x1 = tables.viewangletox[((angle1 + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
  const x2 = tables.viewangletox[((angle2 + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
  // Both ends on the same column edge: the wall falls between two columns.
  if (x1 === x2) return null;
  // viewangletox gives column edges: the wall's last column is the one before v2's edge.
  return { x1, x2: x2 - 1, angle1: rwAngle1 };
}

/**
 * What a seg does to the columns it covers:
 * - `solid`: a wall, or an opening that has shut. Draws, then closes them.
 * - `pass`: an opening you see through. Draws its upper and lower pieces
 *   and leaves the columns open for whatever is behind.
 * - `skip`: both sides look the same: there's nothing to draw.
 */
export type LineKind = 'solid' | 'pass' | 'skip';

/**
 * Sorts a seg on screen into solid, pass or skip. The rest of our `R_AddLine`
 * (r_bsp.c): its `goto clipsolid` / `goto clippass` / `return`.
 */
export function classifyLine(seg: {
  frontsector: Sector;
  backsector: Sector | null;
  sidedef: Pick<Side, 'midtexture'>;
}): LineKind {
  const front = seg.frontsector;
  const back = seg.backsector;
  if (!back) return 'solid';

  // Closed door: the back room has no height left where it meets ours, so
  // nothing can be seen through the line. (A door is a sector whose
  // ceiling comes down to its floor.) Treating it as solid lets it hide
  // what's behind, just like a wall.
  if (back.ceilingheight <= front.floorheight || back.floorheight >= front.ceilingheight) return 'solid';

  // A window: the heights differ, so there's an upper or lower piece.
  if (back.ceilingheight !== front.ceilingheight || back.floorheight !== front.floorheight) return 'pass';

  // Same heights. If the flats, light and middle texture also match, the
  // line is invisible (it's there only to trigger something when crossed):
  // vanilla returns without clipping at all.
  if (
    back.ceilingpic === front.ceilingpic &&
    back.floorpic === front.floorpic &&
    back.lightlevel === front.lightlevel &&
    seg.sidedef.midtexture === '-'
  ) {
    return 'skip';
  }
  // Something differs (a floor or light boundary, a grate): it still has to
  // go through the clipper, because the floors and ceilings (Lesson 26)
  // change here.
  return 'pass';
}
