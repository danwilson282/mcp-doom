// Floors and ceilings, as the walls leave them: visplanes. Our r_plane.c
// (R_ClearPlanes, R_FindPlane, R_CheckPlane, R_MapPlane, R_MakeSpans,
// R_DrawPlanes).
//
// The renderer never projects a floor polygon. Each wall column already
// knows where its top and bottom edges are and how much of the column is
// still open; the open rows above the top edge are the ceiling of the room
// you're looking across, and the rows below the bottom edge its floor.
// renderSegLoop (walls.ts) writes those rows into a visplane: one surface
// (height, flat, light) and, per screen column, the run of rows it covers.
//
// Once the walls are done, each plane is drawn in rows, not columns (Lesson
// 27): along a screen row a level surface is the same distance away, so one
// row needs one distance, one light and one texture step. The sky is the
// exception (Lesson 28): drawn in columns, by view angle alone.
import { ANG90, ANGLETOFINESHIFT } from '../math/angle';
import { FixedDiv, FixedMul, FRACUNIT } from '../math/fixed';
import { finecosine, finesine } from '../math/tables';
import { type ColumnDraw, drawColumn, IDENTITY_COLORMAP } from './drawColumn';
import { drawSpan, type SpanDraw } from './drawSpan';
import type { Flats } from './flats';
import { type Framebuffer, SCREENWIDTH } from './Framebuffer';
import { type LightTables, planeLights, spanColormap } from './lighting';
import type { Colormaps } from './palette';
import { SKYFLATNAME, skyColumn, SKYTEXTUREMID } from './sky';
import type { Textures } from './textures';
import { type PicTranslation, translateFlat } from './translation';
import type { ViewSetup, ViewTables } from './view';

/**
 * Vanilla's fixed array of visplanes (r_plane.c). A view that needs more
 * crashes: "R_FindPlane: no more visplanes", or "R_DrawPlanes: visplane
 * overflow". We keep going and report it.
 */
export const MAXVISPLANES = 128;

/** `top[x]` of a column the plane doesn't cover (vanilla's memset to 0xff). No view is 255 rows tall. */
export const PLANE_EMPTY = 0xff;

/** One visible floor or ceiling surface this frame. Vanilla's `visplane_t` (r_defs.h). */
export interface Visplane {
  /** The surface's height, fixed (0 for the sky). */
  height: number;
  /**
   * The flat's name. Vanilla's `picnum` is a flat number; we compare names,
   * which picks the same planes, and look the number up when drawing.
   */
  picnum: string;
  /** The sector's light level, 0–255 (0 for the sky). */
  lightlevel: number;
  /** The first and last column marked so far (`viewwidth` and −1 while empty). */
  minx: number;
  maxx: number;
  /** Per column: the first and last row covered (both drawn), or `top[x] = PLANE_EMPTY`. */
  readonly top: Uint8Array;
  readonly bottom: Uint8Array;
}

/**
 * This frame's visplanes. Vanilla keeps a static `visplanes[MAXVISPLANES]`
 * and a `lastvisplane` pointer; we keep a pool that grows past the limit
 * (counting it as overflow) and reuses its planes from frame to frame.
 */
export class Visplanes {
  private readonly pool: Visplane[] = [];
  /** Planes in use this frame: vanilla's `lastvisplane - visplanes`. */
  count = 0;

  constructor(readonly viewwidth: number) {}

  /** Whether this frame needed more planes than vanilla has: it would have crashed. */
  get overflow(): boolean {
    return this.count > MAXVISPLANES;
  }

  /** The planes in use this frame, in the order they were started. */
  planes(): readonly Visplane[] {
    return this.pool.slice(0, this.count);
  }

  /** No planes: the start of a frame. The plane half of `R_ClearPlanes` (r_plane.c). */
  clear(): void {
    this.count = 0;
  }

  /**
   * The plane for this surface: one already started this frame if (height,
   * flat, light) all match, otherwise a new, empty one. Our `R_FindPlane`
   * (r_plane.c), a linear search like vanilla's.
   */
  findPlane(height: number, picnum: string, lightlevel: number): Visplane {
    // VANILLA QUIRK: the sky is drawn by view angle, at full bright
    // (Lesson 28), so its height and light don't matter: zero them and
    // every sky on screen shares one plane.
    if (picnum === SKYFLATNAME) {
      height = 0;
      lightlevel = 0;
    }
    for (let i = 0; i < this.count; i++) {
      const p = this.pool[i]!;
      if (p.height === height && p.picnum === picnum && p.lightlevel === lightlevel) return p;
    }
    return this.newPlane(height, picnum, lightlevel);
  }

  /**
   * Before a wall marks columns `start..stop` of `plane`: the plane to mark
   * them in. A plane holds one run of rows per column, so if any of those
   * columns is already marked, a fresh plane for the same surface takes the
   * range; otherwise the plane widens to cover it. Our `R_CheckPlane`
   * (r_plane.c).
   */
  checkPlane(plane: Visplane, start: number, stop: number): Visplane {
    // Only the overlap of start..stop with minx..maxx can clash. Outside
    // it (gaps included) every column is free, as top[] stays 0xff there.
    const intrl = Math.max(start, plane.minx);
    const intrh = Math.min(stop, plane.maxx);
    let x = intrl;
    while (x <= intrh && plane.top[x] === PLANE_EMPTY) x++;
    if (x > intrh) {
      plane.minx = Math.min(start, plane.minx);
      plane.maxx = Math.max(stop, plane.maxx);
      return plane;
    }
    // A clash: same surface, new plane. VANILLA QUIRK: vanilla doesn't check
    // the limit here, it writes past the end of the array.
    const fresh = this.newPlane(plane.height, plane.picnum, plane.lightlevel);
    fresh.minx = start;
    fresh.maxx = stop;
    return fresh;
  }

  /** The next plane from the pool, emptied, for this surface. */
  private newPlane(height: number, picnum: string, lightlevel: number): Visplane {
    let p = this.pool[this.count];
    if (!p) {
      p = {
        height,
        picnum,
        lightlevel,
        minx: 0,
        maxx: 0,
        top: new Uint8Array(this.viewwidth),
        bottom: new Uint8Array(this.viewwidth),
      };
      this.pool.push(p);
    }
    this.count++;
    p.height = height;
    p.picnum = picnum;
    p.lightlevel = lightlevel;
    p.minx = this.viewwidth;
    p.maxx = -1;
    p.top.fill(PLANE_EMPTY);
    return p;
  }
}

/**
 * The planes the walls of the subsector being drawn mark into: its floor
 * and ceiling (null if they face away from the eye), and the pool they
 * came from. storeWallRange swaps in a fresh plane when R_CheckPlane
 * splits one. Vanilla's `floorplane` / `ceilingplane` globals.
 */
export interface SegPlanes {
  readonly visplanes: Visplanes;
  floorplane: Visplane | null;
  ceilingplane: Visplane | null;
}

/**
 * Works out each span of a plane: where on the flat it starts, how far each
 * pixel steps, and its light. Our `R_MapPlane` (r_plane.c) and the globals
 * it reads (`planeheight`, `planezlight`, `basexscale`, `baseyscale`, the
 * `cached*` arrays), which live as long as the view size, like vanilla's.
 */
export class PlaneMapper {
  /** The WAD's COLORMAP, to light spans with; null draws them full bright. */
  colormaps: Colormaps | null = null;

  /** The colormap every span is drawn through this frame (light amplification, invulnerability), or null to light by distance. Vanilla's `fixedcolormap`. */
  fixedcolormap: Uint8Array | null = null;

  /** Per row: the column its current span started at. Vanilla's `spanstart`, for makeSpans. */
  readonly spanstart: Int32Array;

  /** The span being drawn: vanilla's `ds_*` globals, reused for every span. */
  private readonly ds: SpanDraw = {
    y: 0,
    x1: 0,
    x2: 0,
    xfrac: 0,
    yfrac: 0,
    xstep: 0,
    ystep: 0,
    source: IDENTITY_COLORMAP,
    colormap: IDENTITY_COLORMAP,
  };

  /**
   * Per row: the plane height its distance and steps were last worked out
   * for, and them. Rows are shared by many spans (and by planes at the same
   * height), and a 386 couldn't afford three FixedMuls per span.
   */
  private readonly cachedheight: Int32Array;
  private readonly cacheddistance: Int32Array;
  private readonly cachedxstep: Int32Array;
  private readonly cachedystep: Int32Array;

  /** The flat step per screen column at distance 1, fixed: screen-right, in flat coordinates. */
  private basexscale = 0;
  private baseyscale = 0;
  private view: ViewSetup = { viewx: 0, viewy: 0, viewz: 0, viewangle: 0, viewsin: 0, viewcos: 0 };

  /** The plane being drawn: its height above or below the eye (fixed, ≥ 0), its light row and its flat. */
  private planeheight = 0;
  private planezlight: Uint8Array = new Uint8Array(0);

  constructor(
    readonly tables: ViewTables,
    readonly lights: LightTables,
  ) {
    const rows = tables.viewheight;
    this.spanstart = new Int32Array(rows);
    this.cachedheight = new Int32Array(rows);
    this.cacheddistance = new Int32Array(rows);
    this.cachedxstep = new Int32Array(rows);
    this.cachedystep = new Int32Array(rows);
  }

  /**
   * A new frame from `view`: forget the cached rows, and work out which way
   * screen-right runs across the floor. The plane-drawing half of
   * `R_ClearPlanes` (r_plane.c).
   */
  startFrame(view: ViewSetup): void {
    this.view = view;
    this.cachedheight.fill(0);
    // Screen-right is 90° clockwise of the facing. One column at distance 1
    // is 1 / centerx units, along it. Flat y runs down the flat, which is
    // south on the map: hence the minus.
    const angle = ((view.viewangle - ANG90) >>> 0) >>> ANGLETOFINESHIFT;
    this.basexscale = FixedDiv(finecosine[angle]!, this.tables.centerxfrac);
    this.baseyscale = -FixedDiv(finesine[angle]!, this.tables.centerxfrac) | 0;
  }

  /**
   * The plane the next spans are on: `planeheight` = |plane height − viewz|
   * (fixed), its row of `zlight`, and its flat. The per-plane lines of
   * `R_DrawPlanes` (r_plane.c).
   */
  setPlane(planeheight: number, planezlight: Uint8Array, source: Uint8Array): void {
    this.planeheight = planeheight;
    this.planezlight = planezlight;
    this.ds.source = source;
  }

  /**
   * Row `y`, columns `x1..x2` of the current plane, ready for drawSpan.
   * Our `R_MapPlane` (r_plane.c). Returns the reused span object.
   */
  mapPlane(y: number, x1: number, x2: number): SpanDraw {
    const { ds, view, tables } = this;
    // How far away the row is (straight ahead), and the flat step per pixel.
    // VANILLA QUIRK: a cachedheight of 0 means "not cached", so a plane at
    // exactly eye height would read stale values. It never happens: such
    // planes face away and are never marked (Lesson 26).
    let distance: number;
    if (this.planeheight !== this.cachedheight[y]) {
      this.cachedheight[y] = this.planeheight;
      distance = this.cacheddistance[y] = FixedMul(this.planeheight, tables.yslope[y]!);
      ds.xstep = this.cachedxstep[y] = FixedMul(distance, this.basexscale);
      ds.ystep = this.cachedystep[y] = FixedMul(distance, this.baseyscale);
    } else {
      distance = this.cacheddistance[y]!;
      ds.xstep = this.cachedxstep[y]!;
      ds.ystep = this.cachedystep[y]!;
    }

    // The flat point under column x1: along x1's ray from the eye, as far as
    // the row is away (longer off to the side: distscale).
    const length = FixedMul(distance, tables.distscale[x1]!);
    const angle = ((view.viewangle + tables.xtoviewangle[x1]!) >>> 0) >>> ANGLETOFINESHIFT;
    ds.xfrac = (view.viewx + FixedMul(finecosine[angle]!, length)) | 0;
    ds.yfrac = (-view.viewy - FixedMul(finesine[angle]!, length)) | 0;

    // Nearer is brighter: 16-unit distance steps of the plane's light row.
    if (this.fixedcolormap) ds.colormap = this.fixedcolormap;
    else ds.colormap = this.colormaps ? this.colormaps[spanColormap(this.planezlight, distance)]! : IDENTITY_COLORMAP;
    ds.y = y;
    ds.x1 = x1;
    ds.x2 = x2;
    return ds;
  }
}

/** Called for each finished span: row `y`, columns `x1..x2`. */
export type MapSpan = (y: number, x1: number, x2: number) => void;

/**
 * Column x−1 of a plane covered rows `t1..b1`, column x covers `t2..b2`
 * (a top of 0xff is an empty column). Rows only x−1 had end here: each is a
 * finished span from `spanstart[row]` to x − 1. Rows only x has start here:
 * note x in `spanstart`. Rows both have carry on. Our `R_MakeSpans`
 * (r_plane.c): one start column per row is all the memory it needs.
 */
export function makeSpans(
  x: number,
  t1: number,
  b1: number,
  t2: number,
  b2: number,
  spanstart: Int32Array,
  mapPlane: MapSpan,
): void {
  // Ended: x−1's rows above x's top, then below x's bottom.
  while (t1 < t2 && t1 <= b1) {
    mapPlane(t1, spanstart[t1]!, x - 1);
    t1++;
  }
  while (b1 > b2 && b1 >= t1) {
    mapPlane(b1, spanstart[b1]!, x - 1);
    b1--;
  }
  // Started: x's rows above x−1's top, then below x−1's bottom.
  while (t2 < t1 && t2 <= b2) {
    spanstart[t2] = x;
    t2++;
  }
  while (b2 > b1 && b2 >= t2) {
    spanstart[b2] = x;
    b2--;
  }
}

/**
 * Every span of `plane`, by running makeSpans across it from minx to
 * maxx + 1. The columns either side of the plane count as empty, so every
 * row starts at minx or later and ends by maxx. The loop of `R_DrawPlanes`
 * (r_plane.c).
 */
export function planeSpans(plane: Visplane, spanstart: Int32Array, mapPlane: MapSpan): void {
  const { minx, maxx, top, bottom } = plane;
  // VANILLA QUIRK: vanilla pads visplane_t with a byte either side of top[]
  // and writes 0xff to top[minx − 1] and top[maxx + 1] so this loop can read
  // them. Our arrays are exactly viewwidth, so we treat them as empty here.
  let t1 = PLANE_EMPTY;
  let b1 = 0;
  for (let x = minx; x <= maxx + 1; x++) {
    const t2 = x <= maxx ? top[x]! : PLANE_EMPTY;
    const b2 = x <= maxx ? bottom[x]! : 0;
    makeSpans(x, t1, b1, t2, b2, spanstart, mapPlane);
    t1 = t2;
    b1 = b2;
  }
}

/** The level's sky: the wall textures and which of them it is. Vanilla's `skytexture` global. */
export interface Sky {
  readonly textures: Pick<Textures, 'getTextureColumn'>;
  readonly texture: number;
}

/**
 * Draws a sky plane: each of its columns from the sky texture column that
 * screen column looks towards, sky row 100 at eye level, one texel per row,
 * through `colormap` (the caller passes colormap 0: the sky is always full
 * bright). Nothing depends on where the eye is, only on where it faces.
 * The sky branch of `R_DrawPlanes` (r_plane.c).
 */
export function drawSky(
  fb: Framebuffer,
  plane: Visplane,
  sky: Sky,
  tables: ViewTables,
  view: ViewSetup,
  colormap: Uint8Array = IDENTITY_COLORMAP,
): void {
  const dc: ColumnDraw = {
    x: 0,
    yl: 0,
    yh: 0,
    centery: tables.centery,
    // Vanilla's pspriteiscale: one texel per screen row at full width, as
    // for the weapon sprites. 1.0 for our 320-wide view.
    iscale: FixedDiv(FRACUNIT, ((FRACUNIT * tables.viewwidth) / SCREENWIDTH) | 0),
    texturemid: SKYTEXTUREMID,
    source: IDENTITY_COLORMAP,
    colormap,
  };
  for (let x = plane.minx; x <= plane.maxx; x++) {
    const top = plane.top[x]!;
    // An unmarked column has top 0xff, below any bottom: nothing to draw.
    if (top > plane.bottom[x]!) continue;
    dc.x = x;
    dc.yl = top;
    dc.yh = plane.bottom[x]!;
    dc.source = sky.textures.getTextureColumn(sky.texture, skyColumn(view.viewangle, tables.xtoviewangle[x]!));
    drawColumn(fb, dc);
  }
}

/**
 * Draws every visplane of the frame: the sky as columns (drawSky), every
 * other plane with its flat, row by row. Our `R_DrawPlanes` (r_plane.c).
 * Runs after the walls, which shaped the planes.
 *
 * With no sky (or no flats) those planes are left as they are. A flat that
 * isn't in the WAD draws nothing; vanilla quits at load time
 * ("R_FlatNumForName: %s not found"). Each plane draws the flat
 * `translation` (animated floors) says its own is now.
 */
export function drawPlanes(
  fb: Framebuffer,
  visplanes: Visplanes,
  mapper: PlaneMapper,
  flats: Flats | null,
  view: ViewSetup,
  extralight = 0,
  sky: Sky | null = null,
  translation: PicTranslation | null = null,
): void {
  const draw: MapSpan = (y, x1, x2) => drawSpan(fb, mapper.mapPlane(y, x1, x2));
  for (const pl of visplanes.planes()) {
    if (pl.minx > pl.maxx) continue;
    if (pl.picnum === SKYFLATNAME) {
      // VANILLA QUIRK: always colormaps[0], so the sky ignores the light,
      // the distance, and the fixed colormap (invulnerability's negative).
      if (sky) drawSky(fb, pl, sky, mapper.tables, view, mapper.colormaps?.[0] ?? IDENTITY_COLORMAP);
      continue;
    }
    if (!flats) continue;
    const picnum = flats.checkNumForName(pl.picnum);
    if (picnum < 0) continue;
    // The flat it draws as now: `flattranslation[pl->picnum]`.
    const num = translateFlat(translation, picnum);
    // Floors below the eye and ceilings above it are the same sum: only how
    // far the plane is from the eye matters.
    const planeheight = Math.abs((pl.height - view.viewz) | 0) | 0;
    mapper.setPlane(planeheight, planeLights(mapper.lights, pl.lightlevel, extralight), flats.flat(num));
    planeSpans(pl, mapper.spanstart, draw);
  }
}
