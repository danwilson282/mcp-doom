// The automap: an overhead line drawing of the level. Our am_map.c.
//
// Vanilla keeps the automap's state in file-level globals (m_x, scale_mtof,
// …). We keep the same values in one plain AutomapView object, so the shell
// (and, later, a headless agent) can hold one per game.
import type { Level } from '../map/Level';
import { type Line, ML_DONTDRAW, ML_MAPPED, ML_SECRET, type Vertex } from '../map/types';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT, MAXINT } from '../math/fixed';
import { BOTTOM, clipFline, drawFline, type FLine, LEFT, RIGHT, TOP } from '../render/drawLine';
import type { Framebuffer } from '../render/Framebuffer';

// Colours: the first index of a ramp in the IWAD palette (Lesson 12's swatch:
// 16 shades per row). am_map.c names the ramps, then what each is used for.
const REDS = 256 - 5 * 16;
const REDRANGE = 16;
const GRAYS = 6 * 16;
const BROWNS = 4 * 16;
const YELLOWS = 256 - 32 + 7;
const BLACK = 0;

export const BACKGROUND = BLACK;
/** One-sided walls (and secret doors, disguised as walls). */
export const WALLCOLORS = REDS;
export const WALLRANGE = REDRANGE;
/** Two-sided lines with no height change: only shown when revealing everything. */
export const TSWALLCOLORS = GRAYS;
/** Two-sided lines with a floor height change: steps, ledges, lifts. */
export const FDWALLCOLORS = BROWNS;
/** Two-sided lines with a ceiling height change (same floor): doors, low ceilings. */
export const CDWALLCOLORS = YELLOWS;
/** Vanilla draws secret walls in the plain wall colour, so they don't stand out. */
export const SECRETWALLCOLORS = WALLCOLORS;
/** The dot in the middle of the frame. */
export const XHAIRCOLORS = GRAYS;

/** The line special for a walk-over teleporter, drawn in a darker red. */
const TELEPORT_SPECIAL = 39;

/** How far one tic of panning moves the window, in frame pixels. */
export const F_PANINC = 4;
/** Zoom multipliers applied once per tic while a zoom key is held: `(int)(1.02*FRACUNIT)`, `(int)(FRACUNIT/1.02)`. */
export const M_ZOOMIN = 66846;
export const M_ZOOMOUT = 64250;
/** The starting zoom divides the whole-map scale by 0.7: `(int)(0.7*FRACUNIT)` in `AM_LevelInit`. */
export const INITSCALEMTOF = 45875;
/**
 * The player's radius (p_local.h). The automap borrows it to cap zooming in:
 * the frame's height never shows less than one player's width, 32 units.
 * It moves to the playsim when there's a player (Lesson 15).
 */
export const PLAYERRADIUS = 16 * FRACUNIT;

/**
 * What the automap is looking at. Map values are 16.16 fixed; frame values
 * are whole pixels. Field names map onto am_map.c's globals as noted.
 */
export interface AutomapView {
  /** The frame's size in pixels (`f_w`, `f_h`). */
  fw: number;
  fh: number;
  /** The window's bottom-left corner in map space (`m_x`, `m_y`). */
  x: number;
  y: number;
  /** The window's size in map space (`m_w`, `m_h`): the frame's size at the current scale. */
  w: number;
  h: number;
  /** Pixels per map unit (`scale_mtof`), and its inverse (`scale_ftom`). */
  scaleMtof: number;
  scaleFtom: number;
  /** The zoom limits: whole map on screen, and 32 units filling the frame's height. */
  minScaleMtof: number;
  maxScaleMtof: number;
  /** The level's bounding box, from its vertexes (`min_x` … `max_y`). */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** C's `v / 2` on a positive or negative int: truncates toward zero. */
const half = (v: number): number => (v / 2) | 0;

/** Map distance → frame pixels (`MTOF`). */
export function mtof(view: AutomapView, v: number): number {
  return FixedMul(v, view.scaleMtof) >> FRACBITS;
}

/** Frame pixels → map distance (`FTOM`). */
export function ftom(view: AutomapView, px: number): number {
  return FixedMul(px << FRACBITS, view.scaleFtom);
}

/** A map x → frame column (`CXMTOF`). */
export function cxmtof(view: AutomapView, x: number): number {
  return mtof(view, (x - view.x) | 0);
}

/** A map y → frame row (`CYMTOF`). Map y grows north, frame y grows down, so flip it. */
export function cymtof(view: AutomapView, y: number): number {
  return view.fh - mtof(view, (y - view.y) | 0);
}

/**
 * Sets up the automap for a level, on a fw×fh frame: our `AM_LevelInit` plus
 * `AM_initVariables` (am_map.c). The scale starts zoomed in a little past
 * "whole map", and the window is centred on the player 1 start. Vanilla
 * centres on the player, which we don't have yet; at the start of a level
 * they're in the same place.
 */
export function createAutomapView(level: Level, fw: number, fh: number): AutomapView {
  // AM_findMinMaxBoundaries
  let minX = MAXINT;
  let minY = MAXINT;
  let maxX = -MAXINT;
  let maxY = -MAXINT;
  for (const v of level.vertexes) {
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
  }
  const a = FixedDiv(fw << FRACBITS, (maxX - minX) | 0);
  const b = FixedDiv(fh << FRACBITS, (maxY - minY) | 0);
  const minScaleMtof = a < b ? a : b;
  const maxScaleMtof = FixedDiv(fh << FRACBITS, 2 * PLAYERRADIUS);

  // AM_LevelInit
  let scaleMtof = FixedDiv(minScaleMtof, INITSCALEMTOF);
  if (scaleMtof > maxScaleMtof) scaleMtof = minScaleMtof;

  const view: AutomapView = {
    fw,
    fh,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    scaleMtof,
    scaleFtom: FixedDiv(FRACUNIT, scaleMtof),
    minScaleMtof,
    maxScaleMtof,
    minX,
    maxX,
    minY,
    maxY,
  };

  // AM_initVariables: size the window, centre it, then clamp it.
  view.w = ftom(view, fw);
  view.h = ftom(view, fh);
  const start = level.things.find((t) => t.type === 1);
  const cx = start ? start.x << FRACBITS : (minX + half((maxX - minX) | 0)) | 0;
  const cy = start ? start.y << FRACBITS : (minY + half((maxY - minY) | 0)) | 0;
  view.x = (cx - half(view.w)) | 0;
  view.y = (cy - half(view.h)) | 0;
  panAutomap(view, 0, 0);
  return view;
}

/**
 * Moves the window by (fdx, fdy) frame pixels' worth of map units: positive
 * is east and north. Our `AM_changeWindowLoc`, with `m_paninc` passed in.
 * The window's centre is kept inside the map's bounds, so you can't lose the
 * map off the screen.
 */
export function panAutomap(view: AutomapView, fdx: number, fdy: number): void {
  view.x = (view.x + ftom(view, fdx)) | 0;
  view.y = (view.y + ftom(view, fdy)) | 0;

  const hw = half(view.w);
  const hh = half(view.h);
  if (view.x + hw > view.maxX) view.x = (view.maxX - hw) | 0;
  else if (view.x + hw < view.minX) view.x = (view.minX - hw) | 0;
  if (view.y + hh > view.maxY) view.y = (view.maxY - hh) | 0;
  else if (view.y + hh < view.minY) view.y = (view.minY - hh) | 0;
}

/**
 * Multiplies the scale by `mul` (`M_ZOOMIN` or `M_ZOOMOUT`, once per tic),
 * clamped to the zoom limits. Our `AM_changeWindowScale`.
 */
export function zoomAutomap(view: AutomapView, mul: number): void {
  view.scaleMtof = FixedMul(view.scaleMtof, mul);
  view.scaleFtom = FixedDiv(FRACUNIT, view.scaleMtof);
  if (view.scaleMtof < view.minScaleMtof) setScale(view, view.minScaleMtof);
  else if (view.scaleMtof > view.maxScaleMtof) setScale(view, view.maxScaleMtof);
  else activateNewScale(view);
}

/** Zooms straight out to the whole-map scale (the 0 key). Our `AM_minOutWindowScale`. */
export function zoomOutFull(view: AutomapView): void {
  setScale(view, view.minScaleMtof);
}

/** `AM_minOutWindowScale` / `AM_maxOutWindowScale`: pin the scale to a limit. */
function setScale(view: AutomapView, scaleMtof: number): void {
  view.scaleMtof = scaleMtof;
  view.scaleFtom = FixedDiv(FRACUNIT, scaleMtof);
  activateNewScale(view);
}

/** Resizes the window for the new scale, keeping its centre. Our `AM_activateNewScale`. */
function activateNewScale(view: AutomapView): void {
  view.x = (view.x + half(view.w)) | 0;
  view.y = (view.y + half(view.h)) | 0;
  view.w = ftom(view, view.fw);
  view.h = ftom(view, view.fh);
  view.x = (view.x - half(view.w)) | 0;
  view.y = (view.y - half(view.h)) | 0;
}

/**
 * Which colour a line is drawn in, or null for "not drawn". The decision tree
 * of `AM_drawWalls` (am_map.c).
 *
 * `reveal` is vanilla's `cheating` (the IDDT cheat): show every line. Without
 * it, only lines the player has seen (`ML_MAPPED`, set by the renderer from
 * Lesson 19 on) are drawn, as in a normal game. Until there's a player, the
 * shell always reveals. (The computer area map power-up, which draws unseen
 * lines in grey, comes with items in Lesson 40.)
 *
 * The order matters: a secret door is a two-sided line with a ceiling
 * change, but the `ML_SECRET` test comes first, so it's drawn as a plain
 * wall and doesn't give itself away.
 */
export function wallColor(line: Line, reveal: boolean): number | null {
  if (!reveal) {
    if (!(line.flags & ML_MAPPED)) return null;
    if (line.flags & ML_DONTDRAW) return null;
  }
  const back = line.backsector;
  if (!back) return WALLCOLORS;
  if (line.special === TELEPORT_SPECIAL) return WALLCOLORS + WALLRANGE / 2;
  if (line.flags & ML_SECRET) return reveal ? SECRETWALLCOLORS : WALLCOLORS;
  if (back.floorheight !== line.frontsector.floorheight) return FDWALLCOLORS;
  if (back.ceilingheight !== line.frontsector.ceilingheight) return CDWALLCOLORS;
  return reveal ? TSWALLCOLORS : null;
}

/**
 * Draws the automap into the frame: our `AM_Drawer` (am_map.c), the parts
 * that exist so far: clear, walls, crosshair. The player arrow arrives in
 * Lesson 15; the grid, things and marks aren't built.
 */
export function drawAutomap(fb: Framebuffer, level: Level, view: AutomapView, reveal = true): void {
  fb.fillRect(0, 0, view.fw, view.fh, BACKGROUND); // AM_clearFB

  for (const line of level.lines) {
    // AM_drawWalls
    const color = wallColor(line, reveal);
    if (color === null) continue;
    const fl = clipMline(view, line.v1, line.v2);
    if (fl) drawFline(fb, fl, color); // AM_drawMline
  }

  // AM_drawCrosshair: one pixel, at vanilla's (slightly odd) centre index.
  fb.pixels[(view.fw * (view.fh + 1)) / 2] = XHAIRCOLORS;
}

/**
 * A map-space line → a frame-space line on the frame, or null if none of it
 * shows. Our `AM_clipMline`.
 *
 * First a cheap test in map units: if both ends are beyond the same edge of
 * the window, skip the line before doing any multiplies. Most of a big
 * level fails this test when zoomed in. Then transform both ends and let
 * Cohen–Sutherland do the rest in pixels.
 */
function clipMline(view: AutomapView, a: Vertex, b: Vertex): FLine | null {
  const x2 = (view.x + view.w) | 0; // m_x2
  const y2 = (view.y + view.h) | 0; // m_y2
  const mapOutcode = (v: Vertex): number =>
    (v.y > y2 ? TOP : v.y < view.y ? BOTTOM : 0) | (v.x < view.x ? LEFT : v.x > x2 ? RIGHT : 0);
  if (mapOutcode(a) & mapOutcode(b)) return null;

  const fl: FLine = {
    a: { x: cxmtof(view, a.x), y: cymtof(view, a.y) },
    b: { x: cxmtof(view, b.x), y: cymtof(view, b.y) },
  };
  return clipFline(fl, view.fw, view.fh);
}
