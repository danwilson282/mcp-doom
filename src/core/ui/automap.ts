// The automap: an overhead line drawing of the level. Our am_map.c.
//
// Vanilla keeps the automap's state in file-level globals (m_x, scale_mtof,
// …). We keep the same values in one plain AutomapView object, so the shell
// (and, later, a headless agent) can hold one per game.
import type { Level } from '../map/Level';
import { type Line, ML_DONTDRAW, ML_MAPPED, ML_SECRET, type Sector } from '../map/types';
import { angleAdd, toFineIndex } from '../math/angle';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT, MAXINT } from '../math/fixed';
import { finecosine, finesine } from '../math/tables';
import { CLIPANGLE, pointInSubsector, renderBspNode } from '../render/bsp';
import { BOTTOM, clipFline, drawFline, type FLine, LEFT, RIGHT, TOP } from '../render/drawLine';
import { drawDebugText, GLYPH_HEIGHT, textWidth } from '../render/debugText';
import type { Framebuffer } from '../render/Framebuffer';
import { Mobj } from '../sim/Mobj';
import { MF_COUNTKILL } from '../sim/mobjFlags';
import { type Divline, type Intercept, pathTraverse, PT_ADDLINES, PT_ADDTHINGS } from '../sim/pathTraverse';
import { PLAYERRADIUS } from '../sim/player';
import { checkSight } from '../sim/sight';

/** What the automap reads from the player's body (`player.mo`): where they are and which way they face. */
export type MapPlayer = Pick<Mobj, 'x' | 'y' | 'angle'>;

// Colours: the first index of a ramp in the IWAD palette (Lesson 12's swatch:
// 16 shades per row). am_map.c names the ramps, then what each is used for.
const REDS = 256 - 5 * 16;
const REDRANGE = 16;
const GRAYS = 6 * 16;
const BROWNS = 4 * 16;
const GREENS = 7 * 16;
const YELLOWS = 256 - 32 + 7;
const BLACK = 0;
/** The player arrow's colour in single player. */
export const WHITE = 256 - 47;

export const BACKGROUND = BLACK;
/** One-sided walls (and secret doors, disguised as walls). */
export const WALLCOLORS = REDS;
export const WALLRANGE = REDRANGE;
/** Two-sided lines with no height change: only shown when revealing everything. */
export const TSWALLCOLORS = GRAYS;
/** Lines not seen yet, with the computer map (`pw_allmap`): a light grey. Vanilla's `GRAYS+3`. */
export const ALLMAPCOLOR = GRAYS + 3;
/** Two-sided lines with a floor height change: steps, ledges, lifts. */
export const FDWALLCOLORS = BROWNS;
/** Two-sided lines with a ceiling height change (same floor): doors, low ceilings. */
export const CDWALLCOLORS = YELLOWS;
/** Vanilla draws secret walls in the plain wall colour, so they don't stand out. */
export const SECRETWALLCOLORS = WALLCOLORS;
/** The dot in the middle of the frame. */
export const XHAIRCOLORS = GRAYS;
/** Debug view (B), not in vanilla: the player's sector, dark, and the subsector under them, brighter. */
export const SECTOR_HIGHLIGHT = GREENS + 12;
export const SUBSECTOR_HIGHLIGHT = GREENS + 7;
/**
 * Debug view (O), not in vanilla: subsectors coloured by BSP visit order,
 * first (nearest) to last, along the palette's yellow-to-brown ramp
 * (indices 160–167), and the ones the walk culled in dim grey.
 */
export const VISIT_RAMP: readonly number[] = [160, 161, 162, 163, 164, 165, 166, 167];
export const CULLED_COLOR = GRAYS + 10;
/** The trace overlay (T): lines it crosses in bright green, each thing's tested diagonal in blue. */
export const TRACE_LINE_COLOR = GREENS;
export const TRACE_THING_COLOR = 256 - 4 * 16 + 8;
/** How far the trace overlay looks ahead: 2048 map units, as far as a bullet goes (`MISSILERANGE`, Lesson 42). */
export const TRACE_RANGE = 2048 * FRACUNIT;
/**
 * The sight overlay (S): a line from each monster to the player, green if
 * it can see them, red if it can't. Shades the walls and the trace don't use.
 */
export const SIGHT_SEES_COLOR = GREENS + 3;
export const SIGHT_BLIND_COLOR = REDS + 3;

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
  /** Keep the window centred on the player (`followplayer`); F toggles it. */
  followPlayer: boolean;
  /** Where the player was when the window last followed them (`f_oldloc`). */
  oldLocX: number;
  oldLocY: number;
  /** Debug view, not in vanilla: tint the player's sector and subsector (B). */
  showSubsector: boolean;
  /** Debug view, not in vanilla: colour subsectors by BSP visit order from the player (O). */
  showVisitOrder: boolean;
  /** Debug view, not in vanilla: trace TRACE_RANGE ahead of the player and number what it crosses (T). */
  showTrace: boolean;
  /** Debug view, not in vanilla: which monsters can see the player (S). */
  showSight: boolean;
}

/** Map-space points and lines (`mpoint_t`, `mline_t`): 16.16 fixed. */
export interface MPoint {
  x: number;
  y: number;
}
export interface MLine {
  a: MPoint;
  b: MPoint;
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
 * centres on the player; at the start of a level that's the same place, and
 * follow mode takes over from the first tic.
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
  // The player's radius caps zooming in: the frame's height never shows less than 32 units.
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
    followPlayer: true,
    oldLocX: MAXINT, // nowhere: the first follow always recentres
    oldLocY: 0,
    showSubsector: false,
    showVisitOrder: false,
    showTrace: false,
    showSight: false,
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
 * Keeps the window centred on the player, if they've moved since last time.
 * Our `AM_doFollowPlayer`. The centre is snapped to a whole frame pixel
 * (`FTOM(MTOF(x))`), so the walls don't shimmer by a pixel as the player
 * moves by fractions of a unit.
 */
export function followPlayer(view: AutomapView, player: MapPlayer): void {
  if (view.oldLocX === player.x && view.oldLocY === player.y) return;
  view.x = (ftom(view, mtof(view, player.x)) - half(view.w)) | 0;
  view.y = (ftom(view, mtof(view, player.y)) - half(view.h)) | 0;
  view.oldLocX = player.x;
  view.oldLocY = player.y;
}

/** The F key: follow the player or not (`AM_Responder`). */
export function toggleFollow(view: AutomapView): void {
  view.followPlayer = !view.followPlayer;
  view.oldLocX = MAXINT; // recentre on the next tic
}

/** The B key: the sector and subsector highlight on or off. A debug view, not vanilla. */
export function toggleSubsectorHighlight(view: AutomapView): void {
  view.showSubsector = !view.showSubsector;
}

/** The O key: the visit-order heatmap on or off. A debug view, not vanilla. */
export function toggleVisitOrder(view: AutomapView): void {
  view.showVisitOrder = !view.showVisitOrder;
}

/** The T key: the trace overlay on or off. A debug view, not vanilla. */
export function toggleTraceOverlay(view: AutomapView): void {
  view.showTrace = !view.showTrace;
}

/** The S key: the sight overlay on or off. A debug view, not vanilla. */
export function toggleSightOverlay(view: AutomapView): void {
  view.showSight = !view.showSight;
}

/**
 * Every living monster in the level (a thing counted as a kill,
 * MF_COUNTKILL, with health left), sector by sector, and whether it can
 * see `player`: `checkSight(monster, player)`, the monster looking, as
 * `A_Look` will ask it (Lesson 45). The sight overlay draws this; the
 * debug hook reports it.
 */
export function sightLines(level: Level, player: Mobj): { monster: Mobj; sees: boolean }[] {
  const lines: { monster: Mobj; sees: boolean }[] = [];
  for (const sector of level.sectors) {
    for (let mo = sector.thinglist; mo; mo = mo.snext) {
      if (!(mo.flags & MF_COUNTKILL) || mo.health <= 0) continue;
      lines.push({ monster: mo, sees: checkSight(level, mo, player) });
    }
  }
  return lines;
}

/**
 * What a trace TRACE_RANGE straight ahead of `from` crosses, lines and
 * things, nearest first, as `pathTraverse` hands them out, and the trace
 * itself. `from`'s own body is left out, as a shot leaves out its shooter.
 * The trace overlay draws this; the debug hook reports it.
 */
export function traceAhead(level: Level, from: MapPlayer): { trace: Divline; hits: Intercept[] } {
  const fine = toFineIndex(from.angle);
  // As P_LineAttack builds its end point: whole units times a fixed cosine.
  const x2 = (from.x + (TRACE_RANGE / FRACUNIT) * finecosine[fine]!) | 0;
  const y2 = (from.y + (TRACE_RANGE / FRACUNIT) * finesine[fine]!) | 0;
  const hits: Intercept[] = [];
  let trace: Divline = { x: from.x, y: from.y, dx: (x2 - from.x) | 0, dy: (y2 - from.y) | 0 };
  pathTraverse(level, from.x, from.y, x2, y2, PT_ADDLINES | PT_ADDTHINGS, (ic, t) => {
    trace = { ...t };
    if (!('thing' in ic) || ic.thing !== from) hits.push(ic);
    return true; // never stop: show everything in range
  });
  return { trace, hits };
}

/**
 * What the automap keys are asking for this tic: vanilla's `ftom_zoommul`
 * (FRACUNIT = no zoom) and `m_paninc` (here in frame pixels: ±F_PANINC).
 * The platform sets them from the keys held; `AM_Responder` does it in vanilla.
 */
export interface AutomapControls {
  zoomMul: number;
  panX: number;
  panY: number;
}
export const NO_CONTROLS: Readonly<AutomapControls> = { zoomMul: FRACUNIT, panX: 0, panY: 0 };

/** One tic of automap: follow, then zoom and pan by what's held. Our `AM_Ticker`. */
export function automapTicker(view: AutomapView, player: MapPlayer | null, controls: AutomapControls): void {
  if (view.followPlayer && player) followPlayer(view, player);
  if (controls.zoomMul !== FRACUNIT) zoomAutomap(view, controls.zoomMul);
  if (controls.panX || controls.panY) {
    // AM_changeWindowLoc: panning by hand means you've stopped following.
    view.followPlayer = false;
    view.oldLocX = MAXINT;
    panAutomap(view, controls.panX, controls.panY);
  }
}

/** `R` in am_map.c: the arrow is 8/7 of the player's radius from centre to tip. */
const R = Math.trunc((8 * PLAYERRADIUS) / 7);
const t = Math.trunc;
const line = (ax: number, ay: number, bx: number, by: number): MLine => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });

/** The player arrow, pointing east (`player_arrow`). Seven lines: shaft, head, and two pairs of fletching. */
export const PLAYER_ARROW: readonly MLine[] = [
  line(-R + t(R / 8), 0, R, 0), // -----
  line(R, 0, R - t(R / 2), t(R / 4)), // ----->
  line(R, 0, R - t(R / 2), -t(R / 4)),
  line(-R + t(R / 8), 0, -R - t(R / 8), t(R / 4)), // >---->
  line(-R + t(R / 8), 0, -R - t(R / 8), -t(R / 4)),
  line(-R + t((3 * R) / 8), 0, -R + t(R / 8), t(R / 4)), // >>--->
  line(-R + t((3 * R) / 8), 0, -R + t(R / 8), -t(R / 4)),
];

/** Turns a point counterclockwise about the origin by a BAM angle. Our `AM_rotate`. */
export function rotate(p: MPoint, angle: number): MPoint {
  const fine = toFineIndex(angle);
  const cos = finecosine[fine]!;
  const sin = finesine[fine]!;
  return {
    x: (FixedMul(p.x, cos) - FixedMul(p.y, sin)) | 0,
    y: (FixedMul(p.x, sin) + FixedMul(p.y, cos)) | 0,
  };
}

/**
 * Draws a shape made of map-space lines, turned to `angle` and moved to
 * (x, y). Our `AM_drawLineCharacter` (without its unused scale argument).
 */
function drawLineCharacter(
  fb: Framebuffer,
  view: AutomapView,
  lines: readonly MLine[],
  angle: number,
  color: number,
  x: number,
  y: number,
): void {
  for (const l of lines) {
    const a = angle ? rotate(l.a, angle) : l.a;
    const b = angle ? rotate(l.b, angle) : l.b;
    const fl = clipMline(view, { x: (a.x + x) | 0, y: (a.y + y) | 0 }, { x: (b.x + x) | 0, y: (b.y + y) | 0 });
    if (fl) drawFline(fb, fl, color); // AM_drawMline
  }
}

/**
 * Which colour a line is drawn in, or null for "not drawn". The decision tree
 * of `AM_drawWalls` (am_map.c).
 *
 * `reveal` is vanilla's `cheating` (the IDDT cheat): show every line. Without
 * it, only lines the player has seen (`ML_MAPPED`, set by the renderer from
 * Lesson 19 on) are drawn, as in a normal game; the shell reveals unless
 * you turn it off (R). `allmap` is the computer area map power-up
 * (`pw_allmap`): with it, lines not seen yet are drawn too, all in grey
 * (ALLMAPCOLOR), except `ML_DONTDRAW` ones.
 *
 * The order matters: a secret door is a two-sided line with a ceiling
 * change, but the `ML_SECRET` test comes first, so it's drawn as a plain
 * wall and doesn't give itself away.
 */
export function wallColor(line: Line, reveal: boolean, allmap = false): number | null {
  if (!reveal) {
    if (!(line.flags & ML_MAPPED)) return allmap && !(line.flags & ML_DONTDRAW) ? ALLMAPCOLOR : null;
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
 * that exist so far: clear, walls, the player, crosshair. The grid, things
 * and marks aren't built. The visit-order heatmap (O) and the
 * sector/subsector highlight (B) are our own debug views, drawn first so the
 * lines stay on top; the trace (T) and sight (S) overlays are drawn over them.
 */
export function drawAutomap(
  fb: Framebuffer,
  level: Level,
  view: AutomapView,
  player: MapPlayer | null = null,
  reveal = true,
  allmap = false,
): void {
  fb.fillRect(0, 0, view.fw, view.fh, BACKGROUND); // AM_clearFB
  if (view.showVisitOrder && player) drawVisitOrder(fb, level, view, player);
  if (view.showSubsector && player) drawSubsectorHighlight(fb, level, view, player);

  for (const line of level.lines) {
    // AM_drawWalls
    const color = wallColor(line, reveal, allmap);
    if (color === null) continue;
    const fl = clipMline(view, line.v1, line.v2);
    if (fl) drawFline(fb, fl, color); // AM_drawMline
  }

  if (view.showTrace && player) drawTrace(fb, level, view, player);
  // The sight check needs a body (height, subsector), not just a position.
  if (view.showSight && player instanceof Mobj) drawSight(fb, level, view, player);

  // AM_drawPlayers, single player. (Vanilla draws a different arrow, with
  // "IDDT" fletching, while cheating; we keep the plain one either way.)
  if (player) drawLineCharacter(fb, view, PLAYER_ARROW, player.angle, WHITE, player.x, player.y);

  // AM_drawCrosshair: one pixel, at vanilla's (slightly odd) centre index.
  fb.pixels[(view.fw * (view.fh + 1)) / 2] = XHAIRCOLORS;
}

/**
 * Debug view: tints every pixel whose map point is in the player's sector,
 * and brighter if it's in the very subsector the player is in. Each pixel
 * asks `pointInSubsector` (Lesson 16), so the picture is the BSP's own
 * answer, partition by partition.
 *
 * Only pixels inside the sector's bounding box are asked: a sector is
 * usually a small part of the map, and each question costs a tree walk.
 */
function drawSubsectorHighlight(fb: Framebuffer, level: Level, view: AutomapView, player: MapPlayer): void {
  const here = pointInSubsector(level, player.x, player.y);
  const box = sectorBox(level, here.sector);
  // The box in frame pixels, clamped to the frame. y flips: north is up.
  const x0 = Math.max(0, cxmtof(view, box.left));
  const x1 = Math.min(view.fw - 1, cxmtof(view, box.right));
  const y0 = Math.max(0, cymtof(view, box.top));
  const y1 = Math.min(view.fh - 1, cymtof(view, box.bottom));
  for (let fy = y0; fy <= y1; fy++) {
    // The map point at the centre of the pixel: the inverse of CXMTOF / CYMTOF.
    const my = (view.y + FixedMul(((view.fh - fy) << FRACBITS) - FRACUNIT / 2, view.scaleFtom)) | 0;
    for (let fx = x0; fx <= x1; fx++) {
      const mx = (view.x + FixedMul((fx << FRACBITS) + FRACUNIT / 2, view.scaleFtom)) | 0;
      const sub = pointInSubsector(level, mx, my);
      if (sub === here) fb.pixels[fy * view.fw + fx] = SUBSECTOR_HIGHLIGHT;
      else if (sub.sector === here.sector) fb.pixels[fy * view.fw + fx] = SECTOR_HIGHLIGHT;
    }
  }
}

/**
 * Debug view: walks the BSP from the player exactly as the renderer will
 * (`renderBspNode`), then paints every pixel by where its subsector came in
 * that walk: early visits bright, late ones dark, culled ones grey. Two
 * lines from the player mark the edges of the view (facing ± clipangle).
 *
 * Like the B view, each pixel asks `pointInSubsector`, so the picture is the
 * tree's own answer. Here that's the whole frame, not one sector's box.
 */
function drawVisitOrder(fb: Framebuffer, level: Level, view: AutomapView, player: MapPlayer): void {
  const rank = new Map(level.subsectors.map((s) => [s, -1]));
  let visited = 0;
  renderBspNode(level, player, (i) => rank.set(level.subsectors[i]!, visited++));

  for (let fy = 0; fy < view.fh; fy++) {
    const my = (view.y + FixedMul(((view.fh - fy) << FRACBITS) - FRACUNIT / 2, view.scaleFtom)) | 0;
    for (let fx = 0; fx < view.fw; fx++) {
      const mx = (view.x + FixedMul((fx << FRACBITS) + FRACUNIT / 2, view.scaleFtom)) | 0;
      const r = rank.get(pointInSubsector(level, mx, my))!;
      fb.pixels[fy * view.fw + fx] =
        r < 0 ? CULLED_COLOR : VISIT_RAMP[Math.trunc((r * VISIT_RAMP.length) / visited)]!;
    }
  }

  // The edges of the view: long enough to reach the frame's edge from anywhere on it.
  const reach = Math.max(view.w, view.h);
  for (const edge of [CLIPANGLE, -CLIPANGLE]) {
    const fine = toFineIndex(angleAdd(player.angle, edge));
    const end = {
      x: (player.x + FixedMul(reach, finecosine[fine]!)) | 0,
      y: (player.y + FixedMul(reach, finesine[fine]!)) | 0,
    };
    const fl = clipMline(view, player, end);
    if (fl) drawFline(fb, fl, WHITE);
  }
}

/**
 * Debug view: the trace ahead of the player (`traceAhead`) in white, every
 * line it crosses redrawn in TRACE_LINE_COLOR, every thing it passes
 * through as its box with the diagonal `pathTraverse` tested in
 * TRACE_THING_COLOR, and at each crossing a dot and its place in the order:
 * 1 is handed out first.
 */
function drawTrace(fb: Framebuffer, level: Level, view: AutomapView, player: MapPlayer): void {
  const { trace, hits } = traceAhead(level, player);
  const draw = (a: MPoint, b: MPoint, color: number): void => {
    const fl = clipMline(view, a, b);
    if (fl) drawFline(fb, fl, color);
  };
  draw(trace, { x: (trace.x + trace.dx) | 0, y: (trace.y + trace.dy) | 0 }, WHITE);

  for (const ic of hits) {
    if ('line' in ic) {
      draw(ic.line.v1, ic.line.v2, TRACE_LINE_COLOR);
      continue;
    }
    const { x, y, radius: r } = ic.thing;
    const [left, right, bottom, top] = [(x - r) | 0, (x + r) | 0, (y - r) | 0, (y + r) | 0];
    draw({ x: left, y: bottom }, { x: right, y: bottom }, TSWALLCOLORS);
    draw({ x: right, y: bottom }, { x: right, y: top }, TSWALLCOLORS);
    draw({ x: right, y: top }, { x: left, y: top }, TSWALLCOLORS);
    draw({ x: left, y: top }, { x: left, y: bottom }, TSWALLCOLORS);
    // The same choice PIT_AddThingIntercepts makes.
    if ((trace.dx ^ trace.dy) > 0) draw({ x: left, y: top }, { x: right, y: bottom }, TRACE_THING_COLOR);
    else draw({ x: left, y: bottom }, { x: right, y: top }, TRACE_THING_COLOR);
  }

  // The crossings, numbered in the order they're handed out.
  hits.forEach((ic, i) => {
    const fx = cxmtof(view, (trace.x + FixedMul(trace.dx, ic.frac)) | 0);
    const fy = cymtof(view, (trace.y + FixedMul(trace.dy, ic.frac)) | 0);
    if (fx < 1 || fy < 1 || fx >= view.fw - 1 || fy >= view.fh - 1) return;
    fb.fillRect(fx - 1, fy - 1, 3, 3, WHITE);
    // The number just to the right, on black so the lines under it don't hide it.
    const label = String(i + 1);
    const lx = Math.min(fx + 3, view.fw - textWidth(label) - 2);
    const ly = Math.min(Math.max(fy - 3, 0), view.fh - GLYPH_HEIGHT - 2);
    fb.fillRect(lx, ly, textWidth(label) + 2, GLYPH_HEIGHT + 2, BACKGROUND);
    drawDebugText(fb, lx + 1, ly + 1, label, WHITE);
  });
}

/**
 * Debug view: from every monster `sightLines` lists, a line to the player
 * and a box the size of its body, in SIGHT_SEES_COLOR if it can see them
 * and SIGHT_BLIND_COLOR if it can't.
 */
function drawSight(fb: Framebuffer, level: Level, view: AutomapView, player: Mobj): void {
  const draw = (a: MPoint, b: MPoint, color: number): void => {
    const fl = clipMline(view, a, b);
    if (fl) drawFline(fb, fl, color);
  };
  for (const { monster, sees } of sightLines(level, player)) {
    const color = sees ? SIGHT_SEES_COLOR : SIGHT_BLIND_COLOR;
    const { x, y, radius: r } = monster;
    const [left, right, bottom, top] = [(x - r) | 0, (x + r) | 0, (y - r) | 0, (y + r) | 0];
    draw({ x: left, y: bottom }, { x: right, y: bottom }, color);
    draw({ x: right, y: bottom }, { x: right, y: top }, color);
    draw({ x: right, y: top }, { x: left, y: top }, color);
    draw({ x: left, y: top }, { x: left, y: bottom }, color);
    draw(monster, player, color);
  }
}

/** The bounding box of a sector's lines, fixed. (Vanilla precomputes it in `P_GroupLines`.) */
function sectorBox(level: Level, sector: Sector): { top: number; bottom: number; left: number; right: number } {
  const box = { top: -MAXINT, bottom: MAXINT, left: MAXINT, right: -MAXINT };
  for (const line of level.lines) {
    if (line.frontsector !== sector && line.backsector !== sector) continue;
    for (const v of [line.v1, line.v2]) {
      if (v.y > box.top) box.top = v.y;
      if (v.y < box.bottom) box.bottom = v.y;
      if (v.x < box.left) box.left = v.x;
      if (v.x > box.right) box.right = v.x;
    }
  }
  return box;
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
function clipMline(view: AutomapView, a: MPoint, b: MPoint): FLine | null {
  const x2 = (view.x + view.w) | 0; // m_x2
  const y2 = (view.y + view.h) | 0; // m_y2
  const mapOutcode = (v: MPoint): number =>
    (v.y > y2 ? TOP : v.y < view.y ? BOTTOM : 0) | (v.x < view.x ? LEFT : v.x > x2 ? RIGHT : 0);
  if (mapOutcode(a) & mapOutcode(b)) return null;

  const fl: FLine = {
    a: { x: cxmtof(view, a.x), y: cymtof(view, a.y) },
    b: { x: cxmtof(view, b.x), y: cymtof(view, b.y) },
  };
  return clipFline(fl, view.fw, view.fh);
}
