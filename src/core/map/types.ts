import type { BBox } from '../math/bbox';

/**
 * The in-memory level geometry. Our r_defs.h (vertex_t, sector_t, side_t,
 * line_t) plus the line flags from doomdata.h.
 *
 * On disk, records are 16-bit integers that point at each other by index.
 * In memory, coordinates and heights are 16.16 fixed and references are real
 * object links, so the renderer and sim never decode or look anything up.
 * All "fixed" fields below are int32 16.16 values.
 */

/** A corner point of the map (`vertex_t`). */
export interface Vertex {
  /** fixed */
  x: number;
  /** fixed */
  y: number;
}

/**
 * An area of the floor plan with one floor height and one ceiling height
 * (`sector_t`). Heights are mutable: doors and lifts move them at run time.
 */
export interface Sector {
  /** fixed */
  floorheight: number;
  /** fixed */
  ceilingheight: number;
  /** Flat (floor texture) name. Resolved to a flat number in a later lesson. */
  floorpic: string;
  ceilingpic: string;
  /** 0–255; higher is brighter. */
  lightlevel: number;
  /** Sector effect: damage floor, flicker, secret, … */
  special: number;
  /** Links the sector to linedefs with the same tag (doors, lifts). */
  tag: number;
}

/** One face of a line, the side you see from one sector (`side_t`). */
export interface Side {
  /** Horizontal texture offset, fixed. */
  textureoffset: number;
  /** Vertical texture offset, fixed. */
  rowoffset: number;
  /** Texture names; "-" means none. Resolved to texture numbers in a later lesson. */
  toptexture: string;
  bottomtexture: string;
  midtexture: string;
  /** The sector this face looks into. */
  sector: Sector;
}

/** Which way a line runs, precomputed for fast box-vs-line tests (`slopetype_t`). */
export enum SlopeType {
  /** dy = 0 */
  HORIZONTAL = 0,
  /** dx = 0 */
  VERTICAL = 1,
  /** dy/dx > 0 */
  POSITIVE = 2,
  /** dy/dx < 0 */
  NEGATIVE = 3,
}

/** A wall from v1 to v2 (`line_t`). Its right-hand side is the front. */
export interface Line {
  v1: Vertex;
  v2: Vertex;
  /** v2 - v1, fixed. */
  dx: number;
  dy: number;
  /** ML_* bit flags. */
  flags: number;
  /** Action when used, crossed or shot (doors, lifts, exits). 0 = none. */
  special: number;
  /** Sectors with this tag are the ones the special acts on. */
  tag: number;
  /** Front (right) and back (left) side numbers; -1 means no side. */
  sidenum: [front: number, back: number];
  /** The line's bounding box, fixed. */
  bbox: BBox;
  slopetype: SlopeType;
  /** The sector on the front (right) side. Every line has one. */
  frontsector: Sector;
  /** The sector on the back (left) side, or null for a one-sided line. */
  backsector: Sector | null;
}

/** Everything this lesson loads: the four geometry lumps of one map. */
export interface MapGeometry {
  vertexes: Vertex[];
  sectors: Sector[];
  sides: Side[];
  lines: Line[];
}

// Line flags (doomdata.h). Same `ML_` prefix as the lump enum, as in the original.

/** Solid: blocks players and monsters. */
export const ML_BLOCKING = 1;
/** Blocks monsters only. */
export const ML_BLOCKMONSTERS = 2;
/** Has a back side: you can see (and maybe walk) through it. */
export const ML_TWOSIDED = 4;
/** Upper texture is drawn from the top down ("unpegged"). */
export const ML_DONTPEGTOP = 8;
/** Lower texture is drawn from the bottom up. */
export const ML_DONTPEGBOTTOM = 16;
/** Shown as a one-sided wall on the automap (hides secret doors). */
export const ML_SECRET = 32;
/** Blocks sound from spreading through it (two of these in a row). */
export const ML_SOUNDBLOCK = 64;
/** Never drawn on the automap. */
export const ML_DONTDRAW = 128;
/** Already seen: drawn on the automap from the start. */
export const ML_MAPPED = 256;
