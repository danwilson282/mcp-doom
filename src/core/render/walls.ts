// Walls, vertically: how tall each column of a wall is on screen. Our
// R_StoreWallRange and R_RenderSegLoop (r_segs.c), with R_PointToDist and
// R_ScaleFromGlobalAngle (r_main.c).
//
// The idea: a wall's size on screen is projection ÷ depth (its "scale").
// Work the scale out exactly at the wall's first and last column, then step
// across the columns in between with one addition each. No divide per column.
import type { Sector, Side, Vertex } from '../map/types';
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
  /** Which pieces this seg draws. Vanilla: `midtexture`, `toptexture`, `bottomtexture` non-zero. */
  mid: boolean;
  top: boolean;
  bottom: boolean;
  /**
   * Whether the ceiling / floor changes at this seg, so the window narrows
   * to the wall's edges even where no piece is drawn. Vanilla's
   * `markceiling` / `markfloor`, which also start visplanes (Lesson 26).
   */
  markceiling: boolean;
  markfloor: boolean;
  /** Screen row of the back ceiling at `start` (20.12), and its change per column: the upper's bottom edge. */
  pixhigh: number;
  pixhighstep: number;
  /** Screen row of the back floor at `start` (20.12), and its change per column: the lower's top edge. */
  pixlow: number;
  pixlowstep: number;
}

/** The piece of a seg being drawn: a solid wall, or a two-sided seg's upper or lower. */
export type WallPart = 'mid' | 'top' | 'bottom';

/** Draws rows `yl..yh` (both included) of column `x`, for one piece of the wall. */
export type DrawWallColumn = (x: number, yl: number, yh: number, part: WallPart) => void;

/** The flat that means "sky" (vanilla's `SKYFLATNAME`). The sky itself is Lesson 28. */
const SKYFLATNAME = 'F_SKY1';

/**
 * Each screen column's open window: the rows nearer walls haven't covered
 * yet. `ceilingclip[x]` is the last row covered from the top (−1: none),
 * `floorclip[x]` the first row covered from the bottom (viewheight: none).
 * Walls further back draw only strictly between the two. Vanilla's
 * `ceilingclip` / `floorclip` (r_plane.c): shorts, like ours.
 */
export class ColumnClips {
  readonly ceilingclip: Int16Array;
  readonly floorclip: Int16Array;

  constructor(
    viewwidth: number,
    readonly viewheight: number,
  ) {
    this.ceilingclip = new Int16Array(viewwidth);
    this.floorclip = new Int16Array(viewwidth);
    this.clear();
  }

  /** Every column wide open: the start of a frame. The clip half of `R_ClearPlanes` (r_plane.c). */
  clear(): void {
    this.ceilingclip.fill(-1);
    this.floorclip.fill(this.viewheight);
  }
}

/** What storeWallRange needs to know about a seg. */
export interface WallSeg {
  v1: Vertex;
  angle: number;
  frontsector: Pick<Sector, 'floorheight' | 'ceilingheight' | 'floorpic' | 'ceilingpic' | 'lightlevel'>;
  backsector: WallSeg['frontsector'] | null;
  sidedef: Pick<Side, 'toptexture' | 'bottomtexture' | 'midtexture'>;
}

/**
 * Sets up the seg across columns `start..stop` (one open gap from the clip
 * list) and draws it into the window `clips` leaves. Our `R_StoreWallRange`
 * (r_segs.c), minus textures and planes: distance, scale at both ends, the
 * steps, the edges of the wall and, for a two-sided seg, of its upper and
 * lower pieces. Returns the setup, as vanilla stores it in a drawseg (for
 * sprites, Lesson 31).
 */
export function storeWallRange(
  tables: Pick<ViewTables, 'projection' | 'xtoviewangle' | 'centeryfrac'>,
  view: ViewSetup,
  seg: WallSeg,
  rwAngle1: number,
  start: number,
  stop: number,
  clips: ColumnClips,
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

  // Ceiling and floor relative to the eye: positive is above it.
  const front = seg.frontsector;
  const back = seg.backsector;
  let worldtop = (front.ceilingheight - view.viewz) | 0;
  const worldbottom = (front.floorheight - view.viewz) | 0;
  // The back sector's, for a two-sided seg.
  let worldhigh = 0;
  let worldlow = 0;
  let mid = false;
  let top = false;
  let bottom = false;
  let markceiling: boolean;
  let markfloor: boolean;
  const has = (texture: string) => texture !== '-'; // vanilla: texture number non-zero

  if (!back) {
    // One-sided: one piece, floor to ceiling.
    mid = has(seg.sidedef.midtexture);
    markceiling = markfloor = true;
  } else {
    worldhigh = (back.ceilingheight - view.viewz) | 0;
    worldlow = (back.floorheight - view.viewz) | 0;

    // VANILLA QUIRK: "hack to allow height changes in outdoor areas". When
    // both ceilings are sky, pretend ours is as low as the back one: no
    // upper, and the sky runs on unbroken.
    if (front.ceilingpic === SKYFLATNAME && back.ceilingpic === SKYFLATNAME) worldtop = worldhigh;

    // Does the floor / ceiling change here? Then the window narrows to the
    // wall's edges (and, from Lesson 26, a new visplane starts).
    markfloor = worldlow !== worldbottom || back.floorpic !== front.floorpic || back.lightlevel !== front.lightlevel;
    markceiling = worldhigh !== worldtop || back.ceilingpic !== front.ceilingpic || back.lightlevel !== front.lightlevel;
    // A closed door: both, so the window shuts.
    if (back.ceilingheight <= front.floorheight || back.floorheight >= front.ceilingheight) {
      markceiling = markfloor = true;
    }

    // An upper where the back ceiling is lower than ours, a lower where the
    // back floor is higher. VANILLA QUIRK: only if the sidedef names a
    // texture for it; without one the piece isn't drawn and you see
    // through to whatever is behind (the "missing texture" effect).
    top = worldhigh < worldtop && has(seg.sidedef.toptexture);
    bottom = worldlow > worldbottom && has(seg.sidedef.bottomtexture);
  }

  // Down 4 bits into 20.12 (see HEIGHTBITS). Screen rows grow downwards, so
  // "above the eye" is minus. The edges are height × scale, and scale steps
  // by scalestep, so they step by height × scalestep.
  const centery = tables.centeryfrac >> 4;
  const edge = (height: number) => ((centery - FixedMul(height >> 4, scale1)) | 0);
  const step = (height: number) => (-FixedMul(scalestep, height >> 4) | 0);
  const range: WallRange = {
    ...dist,
    start,
    stop,
    scale1,
    scale2,
    scalestep,
    topfrac: edge(worldtop),
    topstep: step(worldtop),
    bottomfrac: edge(worldbottom),
    bottomstep: step(worldbottom),
    mid,
    top,
    bottom,
    markceiling,
    markfloor,
    // Vanilla works these out whenever the back is higher / lower, texture
    // or not; they're only read when the piece is drawn.
    pixhigh: worldhigh < worldtop ? edge(worldhigh) : 0,
    pixhighstep: worldhigh < worldtop ? step(worldhigh) : 0,
    pixlow: worldlow > worldbottom ? edge(worldlow) : 0,
    pixlowstep: worldlow > worldbottom ? step(worldlow) : 0,
  };
  renderSegLoop(range, clips, drawColumn);
  return range;
}

/**
 * Draws a seg column by column: round the edges to whole rows, keep them in
 * the column's window, draw the pieces, narrow (or shut) the window, step.
 * Our `R_RenderSegLoop` (r_segs.c), untextured.
 */
export function renderSegLoop(wall: WallRange, clips: ColumnClips, drawColumn: DrawWallColumn): void {
  const { ceilingclip, floorclip, viewheight } = clips;
  let { topfrac, bottomfrac, pixhigh, pixlow } = wall;
  for (let x = wall.start; x <= wall.stop; x++) {
    // The first row whose centre is at or below the top edge (round up),
    // and the last at or above the bottom edge (round down), kept inside
    // the column's open window.
    let yl = (topfrac + HEIGHTUNIT - 1) >> HEIGHTBITS;
    if (yl < ceilingclip[x]! + 1) yl = ceilingclip[x]! + 1;
    let yh = bottomfrac >> HEIGHTBITS;
    if (yh >= floorclip[x]!) yh = floorclip[x]! - 1;

    if (wall.mid) {
      // A one-sided wall fills the window and shuts the column.
      if (yh >= yl) drawColumn(x, yl, yh, 'mid');
      ceilingclip[x] = viewheight;
      floorclip[x] = -1;
    } else {
      // Two-sided: the upper hangs from the top edge down to the back
      // ceiling (rounded down, like a bottom edge), and the window's top
      // moves down to it.
      if (wall.top) {
        let mid = pixhigh >> HEIGHTBITS;
        pixhigh = (pixhigh + wall.pixhighstep) | 0;
        if (mid >= floorclip[x]!) mid = floorclip[x]! - 1;
        if (mid >= yl) {
          drawColumn(x, yl, mid, 'top');
          ceilingclip[x] = mid;
        } else {
          ceilingclip[x] = yl - 1;
        }
      } else if (wall.markceiling) {
        ceilingclip[x] = yl - 1;
      }
      // The lower stands from the back floor (rounded up, like a top edge)
      // down to the bottom edge, and the window's bottom moves up to it.
      if (wall.bottom) {
        let mid = (pixlow + HEIGHTUNIT - 1) >> HEIGHTBITS;
        pixlow = (pixlow + wall.pixlowstep) | 0;
        if (mid <= ceilingclip[x]!) mid = ceilingclip[x]! + 1;
        if (mid <= yh) {
          drawColumn(x, mid, yh, 'bottom');
          floorclip[x] = mid;
        } else {
          floorclip[x] = yh + 1;
        }
      } else if (wall.markfloor) {
        floorclip[x] = yh + 1;
      }
    }
    topfrac = (topfrac + wall.topstep) | 0;
    bottomfrac = (bottomfrac + wall.bottomstep) | 0;
  }
}
