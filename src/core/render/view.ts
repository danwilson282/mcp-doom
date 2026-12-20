// Projection: how angles from the viewer map to screen columns, and back.
// Our R_ExecuteSetViewSize and R_InitTextureMapping (r_main.c): the screen
// geometry and the two lookup tables, worked out once per screen size so the
// renderer never needs a tangent or a divide to place a column.
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { ANG90, ANGLETOFINESHIFT, FINEANGLES } from '../math/angle';
import { pointToAngle2 } from '../math/pointToAngle';
import { finecosine, finesine, finetangent } from '../math/tables';
import type { Viewer } from './bsp';
import { SCREENHEIGHT, SCREENWIDTH } from './Framebuffer';

/** Rows the status bar takes at the bottom of the screen (`ST_HEIGHT`, st_stuff.h). */
export const ST_HEIGHT = 32;

/** The view's width in fine angles: 2048 of 8192 is 90° (`FIELDOFVIEW`, r_main.c). */
export const FIELDOFVIEW = 2048;

/**
 * The 3D view's size and the tables that project onto it. Built once by
 * `initViewTables`, read every frame. Values ending `frac` are fixed 16.16.
 */
export interface ViewTables {
  /** The view's size in pixels. */
  viewwidth: number;
  viewheight: number;
  /** The column and row straight ahead. */
  centerx: number;
  centery: number;
  centerxfrac: number;
  centeryfrac: number;
  /** Pixels per map unit at distance 1, fixed: the scale walls will use (Lesson 21). */
  projection: number;
  /** How far the eye sits behind the screen, in pixels, fixed. */
  focallength: number;
  /**
   * Angle → column: for each fine angle from 90° right (index 0) to 90°
   * left (4095), the column edge it lands on, 0..viewwidth. Index it with
   * `(angle + ANG90) >>> ANGLETOFINESHIFT`, where angle is relative to the
   * facing. Angles off the side of the view clamp to 0 or viewwidth.
   */
  viewangletox: Int32Array;
  /**
   * Column → angle: for each column edge 0..viewwidth, the angle (relative
   * to the facing, BAM) of the rightmost fine angle that lands in it.
   * Runs from just past 45° left down through 0 to just past 45° right.
   */
  xtoviewangle: Uint32Array;
  /** Half the field of view: `xtoviewangle[0]`, 0x20080000 at 320 wide. */
  clipangle: number;
  /**
   * Row → plane distance per unit of height, fixed: a floor or ceiling `h`
   * units above or below the eye, seen through row y, is `h × yslope[y]`
   * away. One entry per row of the view (Lesson 27).
   */
  yslope: Int32Array;
  /**
   * Column → how much longer the ray through it is than its straight-ahead
   * distance, fixed: 1 / cos of the column's angle off centre (Lesson 27).
   */
  distscale: Int32Array;
}

/**
 * Sets up a view `width` × `height` pixels. The default is vanilla's default
 * screen size (screenblocks 10): the full 320 columns, and 168 rows above
 * the 32-row status bar. Our `R_ExecuteSetViewSize` and
 * `R_InitTextureMapping` (r_main.c).
 */
export function initViewTables(width = SCREENWIDTH, height = SCREENHEIGHT - ST_HEIGHT): ViewTables {
  const centerx = width >> 1;
  const centery = height >> 1;
  const centerxfrac = centerx << FRACBITS;
  const centeryfrac = centery << FRACBITS;

  // The screen's edge is FIELDOFVIEW / 2 fine angles (45°) off centre, so
  // the eye is centerx / tan 45° behind it. finetangent is indexed from
  // -90°, so FINEANGLES / 4 is straight ahead.
  const focallength = FixedDiv(centerxfrac, finetangent[FINEANGLES / 4 + FIELDOFVIEW / 2]!);

  const viewangletox = new Int32Array(FINEANGLES / 2);
  for (let i = 0; i < FINEANGLES / 2; i++) {
    const tan = finetangent[i]!;
    let t: number;
    // Past 2 (about 63°) the angle is well off screen: mark it with a
    // sentinel one beyond the edge, and keep FixedMul from overflowing.
    if (tan > FRACUNIT * 2) t = -1;
    else if (tan < -FRACUNIT * 2) t = width + 1;
    else {
      // x = centerx − tan · focallength, rounded up to a whole column.
      // Positive angles are to the left, hence the minus.
      t = FixedMul(tan, focallength);
      t = (centerxfrac - t + FRACUNIT - 1) >> FRACBITS;
      if (t < -1) t = -1;
      else if (t > width + 1) t = width + 1;
    }
    viewangletox[i] = t;
  }

  // Scan the table for each column: the first (rightmost) fine angle that
  // lands on x or left of it. This must run before the sentinels go: the
  // width + 1 entries are what keep the right edge from matching index 0.
  const xtoviewangle = new Uint32Array(width + 1);
  for (let x = 0; x <= width; x++) {
    let i = 0;
    while (viewangletox[i]! > x) i++;
    xtoviewangle[x] = ((i << ANGLETOFINESHIFT) - ANG90) >>> 0;
  }

  // Now take out the sentinels: off the left is column 0, off the right is
  // the right edge.
  for (let i = 0; i < FINEANGLES / 2; i++) {
    if (viewangletox[i] === -1) viewangletox[i] = 0;
    else if (viewangletox[i] === width + 1) viewangletox[i] = width;
  }

  // The plane tables. A ray through row y drops (y − centre) rows for every
  // centerx (the focal length, in rows) it goes forward, so it meets a
  // plane h units below the eye h × centerx / (rows below centre) away.
  // Rows are measured at their middles: + FRACUNIT / 2, which also keeps the
  // row next to the horizon from dividing by 0. (Vanilla uses viewwidth / 2
  // for the focal length, and viewheight / 2 for the centre.)
  const yslope = new Int32Array(height);
  for (let i = 0; i < height; i++) {
    const dy = Math.abs(((i - (height >> 1)) << FRACBITS) + FRACUNIT / 2);
    yslope[i] = FixedDiv((width >> 1) * FRACUNIT, dy);
  }
  // That's the distance straight ahead; the ray itself, off to the side by
  // the column's angle, is 1 / cos(angle) longer.
  const distscale = new Int32Array(width);
  for (let i = 0; i < width; i++) {
    const cosadj = Math.abs(finecosine[xtoviewangle[i]! >>> ANGLETOFINESHIFT]!);
    distscale[i] = FixedDiv(FRACUNIT, cosadj);
  }

  return {
    viewwidth: width,
    viewheight: height,
    centerx,
    centery,
    centerxfrac,
    centeryfrac,
    projection: centerxfrac,
    focallength,
    viewangletox,
    xtoviewangle,
    // The leftmost column's angle is how far either side is still on
    // screen. It rounds outward: one fine angle past 45°.
    clipangle: xtoviewangle[0]!,
    yslope,
    distscale,
  };
}

/**
 * Where this frame is seen from: vanilla's globals `viewx`, `viewy`, `viewz`
 * (fixed), `viewangle` (BAM) and the facing's `viewsin` and `viewcos`
 * (fixed). Set once per frame, then read by every part of the renderer.
 */
export interface ViewSetup {
  viewx: number;
  viewy: number;
  viewz: number;
  viewangle: number;
  viewsin: number;
  viewcos: number;
}

/**
 * This frame's viewpoint, from the player. Our `R_SetupFrame` (r_main.c),
 * the viewpoint part. `viewz` is passed in: the player's eyes, `viewz`,
 * which `calcHeight` (P_CalcHeight) places each tic. Vanilla reads
 * `player->viewz` here.
 */
export function setupFrame(viewer: Viewer, viewz: number): ViewSetup {
  const fine = viewer.angle >>> ANGLETOFINESHIFT;
  return {
    viewx: viewer.x,
    viewy: viewer.y,
    viewz,
    viewangle: viewer.angle,
    // Looked up once here, so walls and floors never touch the trig tables
    // for the facing again this frame.
    viewsin: finesine[fine]!,
    viewcos: finecosine[fine]!,
  };
}

/**
 * The screen column edge (0..viewwidth) that the map point (x, y) lands on,
 * or null if it's outside the view. The first half of what `R_AddLine`
 * (r_bsp.c) does with each end of a wall: the angle from the viewer,
 * relative to the facing, then `viewangletox`.
 */
export function pointToX(tables: ViewTables, view: ViewSetup, x: number, y: number): number | null {
  // 0 is straight ahead, positive is left, as for checkBBox (bsp.ts).
  const angle = (pointToAngle2(view.viewx, view.viewy, x, y) - view.viewangle) >>> 0;
  // Within ±clipangle? Shifted by clipangle, that's one unsigned compare,
  // and anything behind (a huge unsigned angle) fails it too.
  if (((angle + tables.clipangle) >>> 0) > 2 * tables.clipangle) return null;
  return tables.viewangletox[((angle + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
}
