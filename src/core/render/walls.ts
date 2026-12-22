// Walls, vertically: how tall each column of a wall is on screen. Our
// R_StoreWallRange and R_RenderSegLoop (r_segs.c), with R_PointToDist and
// R_ScaleFromGlobalAngle (r_main.c).
//
// The idea: a wall's size on screen is projection ÷ depth (its "scale").
// Work the scale out exactly at the wall's first and last column, then step
// across the columns in between with one addition each. No divide per column.
import { type Line, ML_DONTPEGBOTTOM, ML_DONTPEGTOP, ML_MAPPED, type Sector, type Side, type Vertex } from '../map/types';
import { ANG90, ANG180, ANGLETOFINESHIFT, FINEANGLES } from '../math/angle';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { finesine, finetangent, SLOPERANGE, tantoangle } from '../math/tables';
import { beginDrawSeg, type DrawSegs, finishDrawSeg } from './drawsegs';
import type { SegPlanes } from './planes';
import { SKYFLATNAME } from './sky';
import { type PicTranslation, translateTexture } from './translation';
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
  /** The distance from the viewer to v1, fixed (`hyp`). Texture mapping reuses it. */
  hyp: number;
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
  return { normalangle, distance: FixedMul(hyp, sineval), hyp };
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
  wall: Pick<SegDistance, 'normalangle' | 'distance'>,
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
  /**
   * The texture number of each piece this seg draws, 0 for none: a
   * one-sided wall's `midtexture`, a two-sided seg's `toptexture` (upper)
   * and `bottomtexture` (lower). Vanilla's names.
   */
  midtexture: number;
  toptexture: number;
  bottomtexture: number;
  /**
   * A two-sided seg's middle texture (railings, grates), 0 for none. Not
   * drawn here: the wall pass saves its columns in the drawseg, and the
   * masked pass draws it after the sprites behind it. Vanilla's
   * `maskedtexture` flag, with the number from `sidedef->midtexture`.
   */
  maskedtexture: number;
  /**
   * The texture column (fixed) where the wall's line meets the
   * perpendicular from the viewer, plus the seg's and sidedef's offsets.
   * `rw_offset`: each column subtracts tan(its angle off the normal) ×
   * distance from it.
   */
  offset: number;
  /** viewangle + 90° − normalangle: added to a column's view angle, it gives the ray's angle off the normal + 90°. `rw_centerangle`. */
  centerangle: number;
  /**
   * Each piece's texture row (fixed) at eye level: where its texture is
   * pinned vertically. Set by the pegging rules and the sidedef's
   * `rowoffset`. `rw_midtexturemid`, `rw_toptexturemid`, `rw_bottomtexturemid`.
   */
  midtexturemid: number;
  toptexturemid: number;
  bottomtexturemid: number;
  /**
   * Whether this seg marks the ceiling / floor: it changes here, so the
   * window narrows to the wall's edges even where no piece is drawn, and
   * the rows beyond the edge go into the visplane. Off for a surface that
   * faces away from the eye. Vanilla's `markceiling` / `markfloor`.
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

/** How to texture one column of one piece. One object is reused for every column: read it during the call. */
export interface WallColumnTexture {
  /** The piece's texture number. */
  texture: number;
  /** Which column of it this screen column shows (whole texels, unwrapped). */
  texturecolumn: number;
  /** Texture rows per screen row, fixed: 1 / the scale in this column. `dc_iscale`. */
  iscale: number;
  /** The piece's texture row at eye level, fixed. `dc_texturemid`. */
  texturemid: number;
  /** The wall's scale in this column, fixed (`rw_scale`): how near it is, which lighting reads. */
  scale: number;
}

/** Draws rows `yl..yh` (both included) of column `x`, for one piece of the wall. */
export type DrawWallColumn = (x: number, yl: number, yh: number, part: WallPart, tex: Readonly<WallColumnTexture>) => void;

/**
 * Texture numbers and heights, by sidedef name. `Textures` (Lesson 23) is
 * one; `UNTEXTURED` stands in when there are none.
 */
export interface WallTextures {
  /** The texture's number, 0 for `-`, −1 if there's no such texture. */
  checkNumForName(name: string): number;
  /** The texture's height in map units, fixed (vanilla's `textureheight[]`). */
  textureHeight(tex: number): number;
}

/**
 * For drawing without textures (a WAD with no TEXTURE1, and tests about a
 * wall's shape): every named texture is number 1, and 128 tall.
 */
export const UNTEXTURED: WallTextures = {
  checkNumForName: (name) => (name.startsWith('-') ? 0 : 1),
  textureHeight: () => 128 * FRACUNIT,
};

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
  v2: Vertex;
  angle: number;
  /** How far along its linedef the seg starts, fixed. */
  offset: number;
  linedef: Pick<Line, 'flags'>;
  frontsector: Pick<Sector, 'floorheight' | 'ceilingheight' | 'floorpic' | 'ceilingpic' | 'lightlevel'>;
  backsector: WallSeg['frontsector'] | null;
  sidedef: Pick<Side, 'toptexture' | 'bottomtexture' | 'midtexture' | 'textureoffset' | 'rowoffset'>;
}

/**
 * Sets up the seg across columns `start..stop` (one open gap from the clip
 * list) and draws it into the window `clips` leaves. Our `R_StoreWallRange`
 * (r_segs.c): distance, scale at both ends, the steps, the edges of the
 * wall and, for a two-sided seg, of its upper and lower pieces, where its
 * textures go, and (given `planes`) the floor and ceiling rows it leaves
 * open. Given `drawsegs`, leaves a drawseg there for the masked pass
 * (sprite clipping and see-through middle textures). Each piece draws
 * the texture `translation` (animated walls) says its own is now; none
 * draws every texture as itself. Returns the setup.
 */
export function storeWallRange(
  tables: Pick<ViewTables, 'projection' | 'xtoviewangle' | 'centeryfrac'>,
  view: ViewSetup,
  seg: WallSeg,
  rwAngle1: number,
  start: number,
  stop: number,
  textures: WallTextures,
  clips: ColumnClips,
  drawColumn: DrawWallColumn,
  planes?: SegPlanes,
  drawsegs?: DrawSegs,
  translation: PicTranslation | null = null,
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
  let midtexture = 0;
  let toptexture = 0;
  let bottomtexture = 0;
  let maskedtexture = 0;
  let markceiling: boolean;
  let markfloor: boolean;
  // Vanilla turns names into numbers when the level loads, and quits on an
  // unknown one (R_TextureNumForName). We draw it as "no texture".
  const texnum = (name: string) => Math.max(0, textures.checkNumForName(name));
  // Each piece draws its texture's translation (animated walls, Lesson
  // 39a). VANILLA QUIRK: the middle and upper are pegged by the height of
  // the side's own texture, not the one drawn; the runs' pictures are all
  // one height, so it never shows.
  const drawn = (tex: number) => translateTexture(translation, tex);

  // Pegging: which height each piece's texture is pinned to, as the texture
  // row at eye level. A texture whose top row is at height h above the eye
  // has row 0 there, so its texturemid is h.
  // Seen: the automap draws this line from now on (with cheating off).
  seg.linedef.flags |= ML_MAPPED;
  const flags = seg.linedef.flags;
  const rowoffset = seg.sidedef.rowoffset;
  let midtexturemid = 0;
  let toptexturemid = 0;
  let bottomtexturemid = 0;

  if (!back) {
    // One-sided: one piece, floor to ceiling.
    const sidemid = texnum(seg.sidedef.midtexture);
    midtexture = drawn(sidemid);
    // It hangs from the ceiling, or with "lower unpegged" stands on the
    // floor (door tracks: they stay put as the door beside them moves).
    midtexturemid =
      flags & ML_DONTPEGBOTTOM
        ? (front.floorheight + textures.textureHeight(sidemid) - view.viewz) | 0
        : worldtop;
    midtexturemid = (midtexturemid + rowoffset) | 0;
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
    if (worldhigh < worldtop) {
      const sidetop = texnum(seg.sidedef.toptexture);
      toptexture = drawn(sidetop);
      // An upper hangs *up* from the opening: its bottom row sits on the
      // back ceiling, so a rising door carries its texture with it. "Upper
      // unpegged" hangs it from our ceiling instead.
      toptexturemid =
        flags & ML_DONTPEGTOP
          ? worldtop
          : (back.ceilingheight + textures.textureHeight(sidetop) - view.viewz) | 0;
    }
    if (worldlow > worldbottom) {
      bottomtexture = drawn(texnum(seg.sidedef.bottomtexture));
      // A lower starts at the back floor (each step's riser from row 0).
      // "Lower unpegged" aligns it as if it were the bottom of one wall
      // hanging from our ceiling, so it lines up with the walls around it.
      // VANILLA QUIRK: worldtop here is after the sky hack above, so under
      // two sky ceilings it's the back ceiling instead.
      bottomtexturemid = flags & ML_DONTPEGBOTTOM ? worldtop : worldlow;
    }
    toptexturemid = (toptexturemid + rowoffset) | 0;
    bottomtexturemid = (bottomtexturemid + rowoffset) | 0;
    // A middle texture on a two-sided line has holes in it: drawn later.
    maskedtexture = texnum(seg.sidedef.midtexture);
  }

  // A floor at or above the eye is seen from underneath, a ceiling at or
  // below it from above: their visible side faces away, so they're never
  // on screen. VANILLA QUIRK: except the sky, which is drawn wherever the
  // walls leave room for it.
  if (front.floorheight >= view.viewz) markfloor = false;
  if (front.ceilingheight <= view.viewz && front.ceilingpic !== SKYFLATNAME) markceiling = false;

  // Where the textures start along the wall: the texture column at the
  // foot of the perpendicular from the viewer (rw_offset). hyp × sin(the
  // angle at the viewer between v1 and the foot) is how far v1 is from the
  // foot, and it's on one side or the other.
  let offset = 0;
  let centerangle = 0;
  if (midtexture || toptexture || bottomtexture || maskedtexture) {
    let offsetangle = (dist.normalangle - rwAngle1) >>> 0;
    if (offsetangle > ANG180) offsetangle = -offsetangle >>> 0;
    if (offsetangle > ANG90) offsetangle = ANG90;
    offset = FixedMul(dist.hyp, finesine[offsetangle >>> ANGLETOFINESHIFT]!);
    // Walls run left to right as we see them. v1 left of the foot: the
    // foot is further along, a positive column. v1 right of it (the ray to
    // v1 turned right of the normal, under 180° in BAM): negative.
    if (((dist.normalangle - rwAngle1) >>> 0) < ANG180) offset = -offset;
    offset = (offset + seg.sidedef.textureoffset + seg.offset) | 0;
    centerangle = (ANG90 + view.viewangle - dist.normalangle) >>> 0;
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
    midtexture,
    toptexture,
    bottomtexture,
    maskedtexture,
    offset,
    centerangle,
    midtexturemid,
    toptexturemid,
    bottomtexturemid,
    markceiling,
    markfloor,
    // Vanilla works these out whenever the back is higher / lower, texture
    // or not; they're only read when the piece is drawn.
    pixhigh: worldhigh < worldtop ? edge(worldhigh) : 0,
    pixhighstep: worldhigh < worldtop ? step(worldhigh) : 0,
    pixlow: worldlow > worldbottom ? edge(worldlow) : 0,
    pixlowstep: worldlow > worldbottom ? step(worldlow) : 0,
  };
  // R_CheckPlane: can the planes take columns start..stop, or must they split?
  if (planes) {
    if (markceiling && planes.ceilingplane) planes.ceilingplane = planes.visplanes.checkPlane(planes.ceilingplane, start, stop);
    if (markfloor && planes.floorplane) planes.floorplane = planes.visplanes.checkPlane(planes.floorplane, start, stop);
  }
  const ds = drawsegs ? beginDrawSeg(drawsegs, seg, view.viewz, range) : null;
  renderSegLoop(tables, range, clips, drawColumn, planes, ds?.maskedtexturecol ?? undefined);
  if (ds) finishDrawSeg(drawsegs!, ds, clips);
  return range;
}

/**
 * Draws a seg column by column: round the edges to whole rows, keep them in
 * the column's window, mark the ceiling above and the floor below into
 * their visplanes, find the texture column and how fast to step down it,
 * draw the pieces, narrow (or shut) the window, step. Our `R_RenderSegLoop`
 * (r_segs.c). A two-sided seg's middle texture isn't drawn: its texture
 * column goes into `maskedtexturecol` for the masked pass.
 */
export function renderSegLoop(
  tables: Pick<ViewTables, 'xtoviewangle'>,
  wall: WallRange,
  clips: ColumnClips,
  drawColumn: DrawWallColumn,
  planes?: SegPlanes,
  maskedtexturecol?: Int16Array,
): void {
  const { ceilingclip, floorclip, viewheight } = clips;
  const ceilingplane = wall.markceiling ? (planes?.ceilingplane ?? null) : null;
  const floorplane = wall.markfloor ? (planes?.floorplane ?? null) : null;
  let { topfrac, bottomfrac, pixhigh, pixlow } = wall;
  let scale = wall.scale1;
  const segtextured = wall.midtexture || wall.toptexture || wall.bottomtexture || wall.maskedtexture;
  const tex: WallColumnTexture = { texture: 0, texturecolumn: 0, iscale: 0, texturemid: 0, scale: 0 };
  for (let x = wall.start; x <= wall.stop; x++) {
    // The first row whose centre is at or below the top edge (round up),
    // and the last at or above the bottom edge (round down), kept inside
    // the column's open window.
    let yl = (topfrac + HEIGHTUNIT - 1) >> HEIGHTBITS;
    if (yl < ceilingclip[x]! + 1) yl = ceilingclip[x]! + 1;
    // The ceiling: from the top of the window down to just above the
    // wall's top edge (and never into the covered rows at the bottom).
    if (ceilingplane) {
      const top = ceilingclip[x]! + 1;
      let bottom = yl - 1;
      if (bottom >= floorclip[x]!) bottom = floorclip[x]! - 1;
      if (top <= bottom) {
        ceilingplane.top[x] = top;
        ceilingplane.bottom[x] = bottom;
      }
    }
    let yh = bottomfrac >> HEIGHTBITS;
    if (yh >= floorclip[x]!) yh = floorclip[x]! - 1;
    // The floor: from just below the wall's bottom edge down to the bottom
    // of the window.
    if (floorplane) {
      let top = yh + 1;
      const bottom = floorclip[x]! - 1;
      if (top <= ceilingclip[x]!) top = ceilingclip[x]! + 1;
      if (top <= bottom) {
        floorplane.top[x] = top;
        floorplane.bottom[x] = bottom;
      }
    }

    if (segtextured) {
      // The ray's angle off the wall's normal, + 90° (finetangent starts at
      // −90°). tan of it × distance is how far along the wall from the foot
      // the ray lands: one lookup and one multiply, no divide. The & keeps
      // the index in the table: a front-facing wall is always within ±90°
      // of its normal, so it only matters for rounding at the very edge.
      const angle = (((wall.centerangle + tables.xtoviewangle[x]!) >>> 0) >>> ANGLETOFINESHIFT) & (FINEANGLES / 2 - 1);
      tex.texturecolumn = (wall.offset - FixedMul(finetangent[angle]!, wall.distance)) >> FRACBITS;
      // The one divide per column: texture rows per screen row. Scale is
      // at least 256 (1/256), so this fits in 24 bits.
      tex.iscale = Math.floor(0xffffffff / scale);
      // Lighting picks this column's colormap from it (lighting.ts).
      tex.scale = scale;
    }

    if (wall.midtexture) {
      // A one-sided wall fills the window and shuts the column.
      tex.texture = wall.midtexture;
      tex.texturemid = wall.midtexturemid;
      if (yh >= yl) drawColumn(x, yl, yh, 'mid', tex);
      ceilingclip[x] = viewheight;
      floorclip[x] = -1;
    } else {
      // Two-sided: the upper hangs from the top edge down to the back
      // ceiling (rounded down, like a bottom edge), and the window's top
      // moves down to it.
      if (wall.toptexture) {
        let mid = pixhigh >> HEIGHTBITS;
        pixhigh = (pixhigh + wall.pixhighstep) | 0;
        if (mid >= floorclip[x]!) mid = floorclip[x]! - 1;
        if (mid >= yl) {
          tex.texture = wall.toptexture;
          tex.texturemid = wall.toptexturemid;
          drawColumn(x, yl, mid, 'top', tex);
          ceilingclip[x] = mid;
        } else {
          ceilingclip[x] = yl - 1;
        }
      } else if (wall.markceiling) {
        ceilingclip[x] = yl - 1;
      }
      // The lower stands from the back floor (rounded up, like a top edge)
      // down to the bottom edge, and the window's bottom moves up to it.
      if (wall.bottomtexture) {
        let mid = (pixlow + HEIGHTUNIT - 1) >> HEIGHTBITS;
        pixlow = (pixlow + wall.pixlowstep) | 0;
        if (mid <= ceilingclip[x]!) mid = ceilingclip[x]! + 1;
        if (mid <= yh) {
          tex.texture = wall.bottomtexture;
          tex.texturemid = wall.bottomtexturemid;
          drawColumn(x, mid, yh, 'bottom', tex);
          floorclip[x] = mid;
        } else {
          floorclip[x] = yh + 1;
        }
      } else if (wall.markfloor) {
        floorclip[x] = yh + 1;
      }
      // VANILLA QUIRK: stored as a short, so a column past 32767 wraps.
      if (maskedtexturecol) maskedtexturecol[x] = tex.texturecolumn;
    }
    scale = (scale + wall.scalestep) | 0;
    topfrac = (topfrac + wall.topstep) | 0;
    bottomfrac = (bottomfrac + wall.bottomstep) | 0;
  }
}
