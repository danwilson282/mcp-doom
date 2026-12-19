// Walls, vertically: how tall each column of a wall is on screen. Our
// R_StoreWallRange and R_RenderSegLoop (r_segs.c), with R_PointToDist and
// R_ScaleFromGlobalAngle (r_main.c).
//
// The idea: a wall's size on screen is projection ÷ depth (its "scale").
// Work the scale out exactly at the wall's first and last column, then step
// across the columns in between with one addition each. No divide per column.
import type { Sector, Vertex } from '../map/types';
import { ANG90, ANGLETOFINESHIFT } from '../math/angle';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { finesine, SLOPERANGE, tantoangle } from '../math/tables';
import type { ViewSetup, ViewTables } from './view';

/**
 * Wall edges are tracked in 20.12 fixed point, not 16.16 (r_segs.c). Heights
 * are shifted down 4 bits first, so height × scale (up to 64) can't overflow
 * 32 bits; 12 fraction bits are still far finer than a pixel.
 */
export const HEIGHTBITS = 12;
export const HEIGHTUNIT = 1 << HEIGHTBITS;

/** `FRACBITS − SLOPEBITS`: shifts a 16.16 slope 0..1 down to a tantoangle index 0..2048. */
const DBITS = FRACBITS - Math.log2(SLOPERANGE);

/**
 * The distance from the viewer to the map point (x, y), fixed. Our
 * `R_PointToDist` (r_main.c). No square root (a 486 had no fast one): fold
 * the vector into the first octant, look up its angle, and divide the long
 * side by the cosine of that angle.
 */
export function pointToDist(view: Pick<ViewSetup, 'viewx' | 'viewy'>, x: number, y: number): number {
  let dx = Math.abs((x - view.viewx) | 0);
  let dy = Math.abs((y - view.viewy) | 0);
  if (dy > dx) [dx, dy] = [dy, dx];
  // Vanilla would divide 0 by 0 here (FixedDiv saturates to MAXINT) and
  // read far past the end of tantoangle. Standing exactly on a vertex is
  // the only way in; the answer is 0.
  if (dx === 0) return 0;
  // dy/dx is 0..1, so its angle is 0..45°. +90° turns sin into cos.
  const angle = ((tantoangle[FixedDiv(dy, dx) >> DBITS]! + ANG90) >>> 0) >>> ANGLETOFINESHIFT;
  // The long side is the hypotenuse × cos(angle): divide it back out.
  return FixedDiv(dx, finesine[angle]!);
}

/** Where a seg's line is, relative to the viewer. Worked out once per wall. */
export interface SegDistance {
  /** The direction the wall's normal points (seg angle + 90°, away from its front), BAM. `rw_normalangle`. */
  normalangle: number;
  /** The perpendicular distance from the viewer to the wall's line, fixed. `rw_distance`. */
  distance: number;
}

/**
 * The perpendicular distance from the viewer to the line a seg lies on, the
 * start of `R_StoreWallRange` (r_segs.c). `rwAngle1` is the world angle
 * from the viewer to v1 (`rw_angle1`, from addLine).
 *
 * The triangle viewer–v1–foot of the perpendicular has its right angle at
 * the foot, so distance = hypotenuse × sin(angle at v1).
 */
export function segDistance(
  view: Pick<ViewSetup, 'viewx' | 'viewy'>,
  seg: { v1: Vertex; angle: number },
  rwAngle1: number,
): SegDistance {
  const normalangle = (seg.angle + ANG90) >>> 0;
  // How far the ray to v1 is off the normal: 0 when v1 is dead ahead of
  // the wall, up to 90°. Folded to 0..180° with the int32 abs, then capped.
  let offsetangle = Math.abs((normalangle - rwAngle1) | 0) >>> 0;
  if (offsetangle > ANG90) offsetangle = ANG90;
  const distangle = (ANG90 - offsetangle) >>> 0;
  const hyp = pointToDist(view, seg.v1.x, seg.v1.y);
  const sineval = finesine[distangle >>> ANGLETOFINESHIFT]!;
  return { normalangle, distance: FixedMul(hyp, sineval) };
}

/**
 * The scale (screen pixels per map unit, fixed) where the ray at world
 * angle `visangle` meets the wall. Our `R_ScaleFromGlobalAngle` (r_main.c).
 *
 * The ray meets the wall's line at distance / cos(visangle − normal), and
 * that point's depth (along the facing) is the ray's length × cos(visangle
 * − viewangle). Scale = projection ÷ depth:
 *
 *   scale = projection · sin(angleb) / (distance · sin(anglea))
 *
 * where sin(90° + θ) stands in for cos θ.
 */
export function scaleFromGlobalAngle(
  tables: Pick<ViewTables, 'projection'>,
  view: Pick<ViewSetup, 'viewangle'>,
  wall: SegDistance,
  visangle: number,
): number {
  const anglea = (ANG90 + visangle - view.viewangle) >>> 0;
  const angleb = (ANG90 + visangle - wall.normalangle) >>> 0;
  const sinea = finesine[anglea >>> ANGLETOFINESHIFT]!; // cos of the ray's angle off the facing
  const sineb = finesine[angleb >>> ANGLETOFINESHIFT]!; // cos of the ray's angle off the normal
  const num = FixedMul(tables.projection, sineb); // vanilla: << detailshift (0 at full detail)
  const den = FixedMul(wall.distance, sinea);
  // FixedDiv would saturate for anything over 2^14; vanilla checks first
  // and goes straight to the cap. Either way scale stays in 1/256 .. 64.
  if (den > num >> FRACBITS) {
    const scale = FixedDiv(num, den);
    if (scale > 64 * FRACUNIT) return 64 * FRACUNIT;
    if (scale < 256) return 256;
    return scale;
  }
  return 64 * FRACUNIT;
}

/**
 * Everything `R_StoreWallRange` works out once per wall, for the column
 * loop: where it starts, and how much each value changes per column.
 * Vanilla keeps these in globals (`rw_x`, `rw_scale`, `topfrac`, …).
 */
export interface WallRange extends SegDistance {
  /** First and last column, both drawn. */
  start: number;
  stop: number;
  /** Scale at `start` and at `stop` (fixed), and the change per column. `rw_scale`, `scale2`, `rw_scalestep`. */
  scale1: number;
  scale2: number;
  scalestep: number;
  /** Screen row of the wall's top edge at `start` (20.12), and its change per column. */
  topfrac: number;
  topstep: number;
  /** Screen row of the wall's bottom edge at `start` (20.12), and its change per column. */
  bottomfrac: number;
  bottomstep: number;
}

/** Draws rows `yl..yh` (both included) of column `x`. */
export type DrawWallColumn = (x: number, yl: number, yh: number) => void;

/**
 * Sets up a one-sided wall across columns `start..stop` (one open gap from
 * the clip list) and draws it. Our `R_StoreWallRange` (r_segs.c), the parts
 * a one-sided wall without textures needs: distance, scale at both ends,
 * the steps, and the top and bottom edges. Returns the setup, as vanilla
 * stores it in a drawseg (for sprites, Lesson 31).
 */
export function storeWallRange(
  tables: Pick<ViewTables, 'projection' | 'xtoviewangle' | 'centeryfrac' | 'viewheight'>,
  view: ViewSetup,
  seg: { v1: Vertex; angle: number; frontsector: Pick<Sector, 'floorheight' | 'ceilingheight'> },
  rwAngle1: number,
  start: number,
  stop: number,
  drawColumn: DrawWallColumn,
): WallRange {
  const dist = segDistance(view, seg, rwAngle1);

  // The two divides for this wall: exact scale at its first and last column.
  const scale1 = scaleFromGlobalAngle(tables, view, dist, (view.viewangle + tables.xtoviewangle[start]!) >>> 0);
  let scale2 = scale1;
  let scalestep = 0;
  if (stop > start) {
    scale2 = scaleFromGlobalAngle(tables, view, dist, (view.viewangle + tables.xtoviewangle[stop]!) >>> 0);
    // C's / truncates toward zero, as does `| 0`.
    scalestep = ((scale2 - scale1) / (stop - start)) | 0;
  }

  // Ceiling and floor relative to the eye: positive is above it. Down 4
  // bits into 20.12 (see HEIGHTBITS).
  const worldtop = ((seg.frontsector.ceilingheight - view.viewz) | 0) >> 4;
  const worldbottom = ((seg.frontsector.floorheight - view.viewz) | 0) >> 4;

  // Screen rows grow downwards, so "above the eye" is minus. The edges are
  // height × scale, and scale steps by scalestep, so they step by height ×
  // scalestep.
  const range: WallRange = {
    ...dist,
    start,
    stop,
    scale1,
    scale2,
    scalestep,
    topfrac: ((tables.centeryfrac >> 4) - FixedMul(worldtop, scale1)) | 0,
    topstep: -FixedMul(scalestep, worldtop) | 0,
    bottomfrac: ((tables.centeryfrac >> 4) - FixedMul(worldbottom, scale1)) | 0,
    bottomstep: -FixedMul(scalestep, worldbottom) | 0,
  };
  renderSegLoop(range, tables.viewheight, drawColumn);
  return range;
}

/**
 * Draws a wall column by column: round the edges to whole rows, draw, step.
 * Our `R_RenderSegLoop` (r_segs.c), the one-sided, untextured part.
 */
export function renderSegLoop(wall: WallRange, viewheight: number, drawColumn: DrawWallColumn): void {
  let { topfrac, bottomfrac } = wall;
  for (let x = wall.start; x <= wall.stop; x++) {
    // The first row whose centre is at or below the top edge (round up),
    // and the last at or above the bottom edge (round down).
    let yl = (topfrac + HEIGHTUNIT - 1) >> HEIGHTBITS;
    let yh = bottomfrac >> HEIGHTBITS;
    // Keep to the view. Vanilla clips to ceilingclip[x] + 1 and
    // floorclip[x] − 1 here, which for a one-sided wall are always the
    // view's edges; two-sided walls narrow them (Lesson 22).
    if (yl < 0) yl = 0;
    if (yh >= viewheight) yh = viewheight - 1;
    if (yh >= yl) drawColumn(x, yl, yh);
    topfrac = (topfrac + wall.topstep) | 0;
    bottomfrac = (bottomfrac + wall.bottomstep) | 0;
  }
}
