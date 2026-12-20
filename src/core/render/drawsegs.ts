// Drawsegs: the note the wall pass leaves for each piece of wall it draws,
// for the masked pass at the end of the frame (sprites and see-through
// middle textures). Our drawseg_t (r_defs.h), drawsegs[] (r_bsp.c) and the
// openings[] pool the window copies live in (r_plane.c).
//
// A sprite is drawn after every wall, so by then the screen shows whatever
// is in front of it. Each drawseg says which columns its wall covered, how
// near it was (its scale at both ends) and which rows of each column it
// hid: copies of the open window (ceilingclip / floorclip) just after it
// was drawn. That's enough to clip a sprite to what's really visible.
import { MAXINT, MININT } from '../math/fixed';
import { SCREENWIDTH } from './Framebuffer';
import type { ColumnClips, WallRange, WallSeg } from './walls';

/** Which edges of a drawseg can hide a sprite behind it (r_defs.h). */
export const SIL_NONE = 0;
/** Its bottom: a ledge, or a floor above the eye. Clips with `sprbottomclip`. */
export const SIL_BOTTOM = 1;
/** Its top: a lintel, or a ceiling below the eye. Clips with `sprtopclip`. */
export const SIL_TOP = 2;
/** Both: a solid wall or a shut door. */
export const SIL_BOTH = 3;

/**
 * At most this many drawsegs a frame (r_defs.h). VANILLA QUIRK: past it,
 * `R_StoreWallRange` returns at once, so the wall isn't drawn at all (but
 * its columns are still marked solid): a hall-of-mirrors smear.
 */
export const MAXDRAWSEGS = 256;

/** `openings[]`'s size (r_plane.c): 64 columns' worth per screen column. */
export const MAXOPENINGS = SCREENWIDTH * 64;

/** A `maskedtexturecol` entry that has been drawn already (vanilla's `MAXSHORT`). */
export const MAXSHORT = 0x7fff;

/** One piece of wall the wall pass drew, and how it hides what's behind it (`drawseg_t`). */
export interface DrawSeg {
  /** The seg it came from: its side, sectors and middle texture. */
  readonly curline: WallSeg;
  /** First and last column drawn, both included. */
  readonly x1: number;
  readonly x2: number;
  /** Scale (fixed) at `x1` and `x2`, and the change per column: how near it is. */
  readonly scale1: number;
  readonly scale2: number;
  readonly scalestep: number;
  /** `SIL_*`: which edges can hide a sprite. */
  silhouette: number;
  /** A sprite whose feet are at or above this height (fixed) isn't hidden by the bottom edge. */
  bsilheight: number;
  /** A sprite whose top is at or below this height (fixed) isn't hidden by the top edge. */
  tsilheight: number;
  /**
   * Per screen column, the last row covered from the top (`ceilingclip`
   * when the wall was drawn), and the first row covered from the bottom
   * (`floorclip`). Indexed by screen x. Null: not needed.
   */
  sprtopclip: Int16Array | null;
  sprbottomclip: Int16Array | null;
  /**
   * A two-sided seg's middle texture (railings, grates): the texture column
   * in each screen column, indexed by screen x, set to `MAXSHORT` once it's
   * drawn. Null: no masked texture.
   */
  maskedtexturecol: Int16Array | null;
}

/** This frame's drawsegs, and the pool their per-column arrays come from. */
export class DrawSegs {
  /** In the order the walls were drawn: nearest first. */
  readonly list: DrawSeg[] = [];
  /** Every column covered from the top: a solid wall's `sprtopclip` (vanilla's `screenheightarray`). */
  readonly screenheightarray: Int16Array;
  /** Every column covered from the bottom: a solid wall's `sprbottomclip` (vanilla's `negonearray`). */
  readonly negonearray: Int16Array;
  /** Set when a frame needed more than `MAXOPENINGS`; vanilla would have run past the end of the array. */
  overflow = false;

  private openings: Int16Array;
  /**
   * The next free entry. It starts at `viewwidth`, so `lastopening − start`
   * is never negative: a view starting there is indexed by screen x, which
   * is vanilla's `lastopening - start` pointer arithmetic.
   */
  private lastopening: number;

  constructor(
    private readonly viewwidth: number,
    viewheight: number,
  ) {
    this.screenheightarray = new Int16Array(viewwidth).fill(viewheight);
    this.negonearray = new Int16Array(viewwidth).fill(-1);
    this.openings = new Int16Array(viewwidth + MAXOPENINGS);
    this.lastopening = viewwidth;
  }

  /** A new frame (`R_ClearDrawSegs`, and the `lastopening = openings` of `R_ClearPlanes`). */
  clear(): void {
    this.list.length = 0;
    this.lastopening = this.viewwidth;
    this.overflow = false;
  }

  /** Whether the frame has its `MAXDRAWSEGS`: further walls are dropped. */
  get full(): boolean {
    return this.list.length >= MAXDRAWSEGS;
  }

  /** Room for columns `start..stop` from the pool, indexed by screen x. Contents undefined. */
  allocColumns(start: number, stop: number): Int16Array {
    const count = stop - start + 1;
    if (this.lastopening + count > this.openings.length) {
      // Earlier views keep the old pool alive; carry on in a fresh one.
      this.overflow = true;
      this.openings = new Int16Array(this.viewwidth + MAXOPENINGS);
      this.lastopening = this.viewwidth;
    }
    const view = this.openings.subarray(this.lastopening - start);
    this.lastopening += count;
    return view;
  }

  /** A copy of `columns[start..stop]` from the pool, indexed by screen x (the `memcpy` into `lastopening`). */
  copyColumns(columns: Int16Array, start: number, stop: number): Int16Array {
    const view = this.allocColumns(start, stop);
    view.set(columns.subarray(start, stop + 1), start);
    return view;
  }
}

/**
 * A new drawseg for `seg` across columns `start..stop`, with the
 * silhouette its sectors give it: the drawseg half of `R_StoreWallRange`
 * (r_segs.c) before the columns are drawn. `maskedtexture` is the seg's
 * middle texture number if it's two-sided and has one (0: none); its
 * texture columns are filled in as the wall is drawn.
 */
export function beginDrawSeg(
  drawsegs: DrawSegs,
  seg: WallSeg,
  viewz: number,
  range: Pick<WallRange, 'start' | 'stop' | 'scale1' | 'scale2' | 'scalestep' | 'maskedtexture'>,
): DrawSeg {
  const { start, stop } = range;
  const ds: DrawSeg = {
    curline: seg,
    x1: start,
    x2: stop,
    scale1: range.scale1,
    scale2: range.scale2,
    scalestep: range.scalestep,
    silhouette: SIL_NONE,
    bsilheight: 0,
    tsilheight: 0,
    sprtopclip: null,
    sprbottomclip: null,
    maskedtexturecol: null,
  };
  const front = seg.frontsector;
  const back = seg.backsector;
  if (!back) {
    // A solid wall hides every row of every column, whatever the sprite's
    // height: no copies needed, the shared whole-column arrays will do.
    ds.silhouette = SIL_BOTH;
    ds.sprtopclip = drawsegs.screenheightarray;
    ds.sprbottomclip = drawsegs.negonearray;
    ds.bsilheight = MAXINT;
    ds.tsilheight = MININT;
    return ds;
  }

  // The bottom edge hides things below it: our floor's edge, when we look
  // down over a ledge (only things whose feet are below our floor), or a
  // back floor above the eye (anything).
  if (front.floorheight > back.floorheight) {
    ds.silhouette = SIL_BOTTOM;
    ds.bsilheight = front.floorheight;
  } else if (back.floorheight > viewz) {
    ds.silhouette = SIL_BOTTOM;
    ds.bsilheight = MAXINT;
  }
  // The top edge, the same way up: our ceiling's lip under a taller room,
  // or a back ceiling below the eye.
  if (front.ceilingheight < back.ceilingheight) {
    ds.silhouette |= SIL_TOP;
    ds.tsilheight = front.ceilingheight;
  } else if (back.ceilingheight < viewz) {
    ds.silhouette |= SIL_TOP;
    ds.tsilheight = MININT;
  }
  // A shut door: nothing shows through below it, or above it.
  if (back.ceilingheight <= front.floorheight) {
    ds.sprbottomclip = drawsegs.negonearray;
    ds.bsilheight = MAXINT;
    ds.silhouette |= SIL_BOTTOM;
  }
  if (back.floorheight >= front.ceilingheight) {
    ds.sprtopclip = drawsegs.screenheightarray;
    ds.tsilheight = MININT;
    ds.silhouette |= SIL_TOP;
  }
  // A middle texture's columns are saved as the wall is drawn, for the
  // masked pass to draw it from later.
  if (range.maskedtexture) ds.maskedtexturecol = drawsegs.allocColumns(start, stop);
  return ds;
}

/**
 * Saves the window copies a drawseg needs, now its columns are drawn, and
 * keeps it: the end of `R_StoreWallRange` (r_segs.c, "save sprite clipping
 * info").
 */
export function finishDrawSeg(drawsegs: DrawSegs, ds: DrawSeg, clips: Pick<ColumnClips, 'ceilingclip' | 'floorclip'>): void {
  const masked = ds.maskedtexturecol !== null;
  if ((ds.silhouette & SIL_TOP || masked) && !ds.sprtopclip) {
    ds.sprtopclip = drawsegs.copyColumns(clips.ceilingclip, ds.x1, ds.x2);
  }
  if ((ds.silhouette & SIL_BOTTOM || masked) && !ds.sprbottomclip) {
    ds.sprbottomclip = drawsegs.copyColumns(clips.floorclip, ds.x1, ds.x2);
  }
  // A masked texture can hide a sprite behind it anywhere up its height:
  // both edges always clip (the texture is drawn inside the window).
  if (masked && !(ds.silhouette & SIL_TOP)) {
    ds.silhouette |= SIL_TOP;
    ds.tsilheight = MININT;
  }
  if (masked && !(ds.silhouette & SIL_BOTTOM)) {
    ds.silhouette |= SIL_BOTTOM;
    ds.bsilheight = MAXINT;
  }
  drawsegs.list.push(ds);
}
