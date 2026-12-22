// The masked pass: the last thing a frame draws, after every wall, floor
// and ceiling. Sprites, far to near, each clipped to the walls in front of
// it, and see-through middle textures (railings, grates) drawn in among
// them. Our R_DrawMasked and R_DrawSprite (r_things.c), and
// R_RenderMaskedSegRange (r_segs.c).
//
// Everything here works from the drawsegs the wall pass left (drawsegs.ts):
// which columns each wall covered, how near it was, and copies of the open
// window just after it was drawn.
import { ML_DONTPEGBOTTOM, type Vertex } from '../map/types';
import { FixedMul } from '../math/fixed';
import { BACK, pointOnSide } from './bsp';
import { type DrawSeg, type DrawSegs, MAXSHORT, SIL_BOTTOM, SIL_TOP } from './drawsegs';
import { type ColumnDraw, drawFuzzColumn, FUZZCOLORMAP, type FuzzState, IDENTITY_COLORMAP } from './drawColumn';
import type { Framebuffer } from './Framebuffer';
import { columnColormap, type LightTables, wallLights } from './lighting';
import type { Colormaps } from './palette';
import { drawMaskedColumn, drawVisSprite, sortVisSprites, type Sprites, type VisSprite } from './sprites';
import type { Textures } from './textures';
import { type PicTranslation, translateTexture } from './translation';
import type { ViewSetup, ViewTables } from './view';

/** Everything the masked pass reads about this frame. */
export interface MaskedFrame {
  fb: Framebuffer;
  tables: Pick<ViewTables, 'viewwidth' | 'viewheight' | 'centery' | 'centeryfrac'>;
  view: Pick<ViewSetup, 'viewz'>;
  /** The walls this frame drew, nearest first. */
  drawsegs: DrawSegs;
  /** To draw middle textures with; null draws none. */
  textures: Textures | null;
  /** To light them with; null draws them full bright. */
  colormaps: Colormaps | null;
  /** The colormap everything is drawn through this frame (light amplification, invulnerability), or null to light as usual. */
  fixedcolormap?: Uint8Array | null;
  lights: LightTables;
  /** Light bands added for the muzzle flash, as for walls. */
  extralight: number;
  /** Which texture each draws as now (animated walls); none draws each as itself. */
  translation?: PicTranslation | null;
}

/**
 * Which side of a seg's line (x, y) is on: FRONT (0), the side it's seen
 * from, or BACK (1). Our `R_PointOnSegSide` (r_main.c): the same test as
 * `R_PointOnSide`, with the seg as the partition.
 */
export function pointOnSegSide(x: number, y: number, seg: { v1: Vertex; v2: Vertex }): 0 | 1 {
  return pointOnSide(x, y, { x: seg.v1.x, y: seg.v1.y, dx: (seg.v2.x - seg.v1.x) | 0, dy: (seg.v2.y - seg.v1.y) | 0 });
}

/** "Not clipped yet" in `clipbot` / `cliptop`: no real row is −2. */
const UNCLIPPED = -2;

/**
 * The masked pass, with the per-column scratch arrays it reuses every
 * sprite (vanilla's `clipbot` / `cliptop`, on `R_DrawSprite`'s stack).
 */
export class MaskedPass {
  private readonly clipbot: Int16Array;
  private readonly cliptop: Int16Array;
  /**
   * Where the fuzz pattern has got to. Vanilla's `fuzzpos`: never reset, so
   * it carries on from frame to frame and the shimmer crawls.
   */
  readonly fuzz: FuzzState = { pos: 0 };

  constructor(viewwidth: number) {
    this.clipbot = new Int16Array(viewwidth);
    this.cliptop = new Int16Array(viewwidth);
  }

  /**
   * Draws one sprite into the rows the walls in front of it leave open.
   * Our `R_DrawSprite` (r_things.c).
   *
   * Walk the drawsegs from the last drawn (farthest) to the first. Each one
   * that overlaps the sprite's columns and can hide something is either
   * behind the sprite (skip it) or in front, and then its window copy
   * becomes the sprite's limit in the columns they share. The first one
   * found in front wins a column: it was drawn after the nearer walls, so
   * its copy already includes them.
   */
  drawSprite(frame: MaskedFrame, sprites: Sprites, spr: VisSprite): void {
    const { clipbot, cliptop } = this;
    clipbot.fill(UNCLIPPED, spr.x1, spr.x2 + 1);
    cliptop.fill(UNCLIPPED, spr.x1, spr.x2 + 1);

    const list = frame.drawsegs.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const ds = list[i]!;
      // Not in the sprite's columns, or a plain window that hides nothing.
      if (ds.x1 > spr.x2 || ds.x2 < spr.x1 || (!ds.silhouette && !ds.maskedtexturecol)) continue;

      const r1 = ds.x1 < spr.x1 ? spr.x1 : ds.x1;
      const r2 = ds.x2 > spr.x2 ? spr.x2 : ds.x2;
      const lowscale = ds.scale1 > ds.scale2 ? ds.scale2 : ds.scale1;
      const scale = ds.scale1 > ds.scale2 ? ds.scale1 : ds.scale2;
      // Behind the sprite: farther everywhere, or farther somewhere and the
      // sprite is on its near side (between us and the wall). A fence back
      // there is drawn now, in these columns, so the sprite goes over it.
      if (scale < spr.scale || (lowscale < spr.scale && pointOnSegSide(spr.gx, spr.gy, ds.curline) !== BACK)) {
        if (ds.maskedtexturecol) this.renderMaskedSegRange(frame, ds, r1, r2);
        continue;
      }

      // In front. Each edge hides the sprite only if the sprite reaches
      // past it: feet below a ledge, a top above a lintel.
      let silhouette = ds.silhouette;
      if (spr.gz >= ds.bsilheight) silhouette &= ~SIL_BOTTOM;
      if (spr.gzt <= ds.tsilheight) silhouette &= ~SIL_TOP;
      for (let x = r1; x <= r2; x++) {
        if (silhouette & SIL_BOTTOM && clipbot[x] === UNCLIPPED) clipbot[x] = ds.sprbottomclip![x]!;
        if (silhouette & SIL_TOP && cliptop[x] === UNCLIPPED) cliptop[x] = ds.sprtopclip![x]!;
      }
    }

    // Columns no wall clipped get the whole view.
    for (let x = spr.x1; x <= spr.x2; x++) {
      if (clipbot[x] === UNCLIPPED) clipbot[x] = frame.tables.viewheight;
      if (cliptop[x] === UNCLIPPED) cliptop[x] = -1;
    }
    if (spr.colormap === null) {
      // A shadow: fuzz, darkening its neighbours through colormap 6.
      const { viewheight } = frame.tables;
      const colormap = frame.colormaps ? frame.colormaps[FUZZCOLORMAP]! : IDENTITY_COLORMAP;
      const fuzz = (fb: Framebuffer, dc: ColumnDraw) => drawFuzzColumn(fb, dc, viewheight, this.fuzz);
      drawVisSprite(frame.fb, frame.tables, sprites, spr, colormap, clipbot, cliptop, fuzz);
      return;
    }
    const colormap = frame.colormaps ? frame.colormaps[spr.colormap]! : IDENTITY_COLORMAP;
    drawVisSprite(frame.fb, frame.tables, sprites, spr, colormap, clipbot, cliptop);
  }

  /**
   * The masked pass: every sprite, far to near, each clipped to the walls
   * in front of it and drawing the fences behind it first; then whatever
   * fences no sprite needed, whole. Our `R_DrawMasked` (r_things.c), less
   * the player's weapon, which `renderFrame` draws after it (playerSprites.ts). `sprites` null draws no things.
   */
  drawMasked(frame: MaskedFrame, sprites: Sprites | null, vissprites: readonly VisSprite[]): void {
    if (sprites) for (const spr of sortVisSprites(vissprites)) this.drawSprite(frame, sprites, spr);
    const list = frame.drawsegs.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const ds = list[i]!;
      if (ds.maskedtexturecol) this.renderMaskedSegRange(frame, ds, ds.x1, ds.x2);
    }
  }

  /**
   * Draws columns `x1..x2` of a drawseg's middle texture, post by post like
   * a sprite, so its gaps show what's behind. Our `R_RenderMaskedSegRange`
   * (r_segs.c). Each column is drawn once: it's marked `MAXSHORT` after.
   */
  renderMaskedSegRange(frame: MaskedFrame, ds: DrawSeg, x1: number, x2: number): void {
    const { textures, tables, view } = frame;
    const cols = ds.maskedtexturecol;
    if (!textures || !cols) return;
    const seg = ds.curline;
    const front = seg.frontsector;
    const back = seg.backsector!;
    // Vanilla resolves the name at load time; an unknown one quits there.
    const sidemid = textures.checkNumForName(seg.sidedef.midtexture);
    if (sidemid <= 0) return;
    // The texture it draws as now (animated walls), and that one's height.
    const texnum = translateTexture(frame.translation ?? null, sidemid);

    // Lit like a wall: the sector's band, fake contrast, the muzzle flash.
    const walllights = wallLights(frame.lights, front.lightlevel, seg, frame.extralight);

    // Pegging. A middle texture hangs from the lower of the two ceilings,
    // or with "lower unpegged" stands on the higher of the two floors. It
    // doesn't repeat vertically: one copy, the height of the texture.
    let texturemid: number;
    if (seg.linedef.flags & ML_DONTPEGBOTTOM) {
      const floor = front.floorheight > back.floorheight ? front.floorheight : back.floorheight;
      texturemid = (floor + textures.textureHeight(texnum) - view.viewz) | 0;
    } else {
      const ceiling = front.ceilingheight < back.ceilingheight ? front.ceilingheight : back.ceilingheight;
      texturemid = (ceiling - view.viewz) | 0;
    }
    texturemid = (texturemid + seg.sidedef.rowoffset) | 0;

    const dc: ColumnDraw = {
      x: 0,
      yl: 0,
      yh: 0,
      centery: tables.centery,
      iscale: 0,
      texturemid,
      source: IDENTITY_COLORMAP,
      colormap: IDENTITY_COLORMAP,
    };
    // The scale at x1, stepped from the drawseg's first column.
    let spryscale = (ds.scale1 + Math.imul(x1 - ds.x1, ds.scalestep)) | 0;
    for (dc.x = x1; dc.x <= x2; dc.x++, spryscale = (spryscale + ds.scalestep) | 0) {
      const col = cols[dc.x]!;
      if (col === MAXSHORT) continue; // drawn already, behind a sprite
      if (frame.fixedcolormap) dc.colormap = frame.fixedcolormap;
      else if (frame.colormaps) dc.colormap = frame.colormaps[columnColormap(walllights, spryscale)]!;
      const sprtopscreen = (tables.centeryfrac - FixedMul(texturemid, spryscale)) | 0;
      dc.iscale = Math.floor(0xffffffff / spryscale);
      drawMaskedColumn(frame.fb, dc, textures.getMaskedColumn(texnum, col), sprtopscreen, spryscale, ds.sprbottomclip![dc.x]!, ds.sprtopclip![dc.x]!);
      cols[dc.x] = MAXSHORT;
    }
  }
}
