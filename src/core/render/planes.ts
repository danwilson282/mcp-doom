// Floors and ceilings, as the walls leave them: visplanes. Our r_plane.c
// (R_ClearPlanes, R_FindPlane, R_CheckPlane).
//
// The renderer never projects a floor polygon. Each wall column already
// knows where its top and bottom edges are and how much of the column is
// still open; the open rows above the top edge are the ceiling of the room
// you're looking across, and the rows below the bottom edge its floor.
// renderSegLoop (walls.ts) writes those rows into a visplane: one surface
// (height, flat, light) and, per screen column, the run of rows it covers.

/** The flat that means "sky" (vanilla's `SKYFLATNAME`). The sky itself is Lesson 28. */
export const SKYFLATNAME = 'F_SKY1';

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
  /** The flat's name. Vanilla's `picnum` is a flat number; we resolve names in Lesson 27. */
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
