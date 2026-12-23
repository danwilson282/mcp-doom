import type { SoundOrigin } from '../audio/sounds';
import type { BBox } from '../math/bbox';
// Type only: like r_defs.h, the level's structures point at the playsim's map objects.
import type { Mobj } from '../sim/Mobj';
import type { Thinker } from '../sim/thinkers';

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
  /**
   * The first of the map objects standing in this sector (by their centre),
   * each linking to the next through `snext`; null for none. Kept by
   * `setThingPosition`, read by the renderer.
   */
  thinglist: Mobj | null;
  /**
   * The lines bordering it, in line order: a two-sided line is in both its
   * sectors' lists. Set by `groupLines` when the level loads.
   */
  lines: Line[];
  /**
   * The blockmap blocks a thing touching this sector could be filed in:
   * `[top, bottom, left, right]` block rows and columns (not fixed), its box
   * widened by MAXRADIUS and clamped to the grid. Set by `groupLines`; a
   * sector loaded on its own covers no blocks.
   */
  blockbox: BBox;
  /**
   * The thinker moving its floor or ceiling now (a door, later a lift), or
   * null. Only one at a time: a second door can't start while one runs.
   * Vanilla's `void *specialdata`.
   */
  specialdata: Thinker | null;
  /**
   * Who the monsters here last heard (`soundtarget`): the player whose shot
   * flooded this sector (`noiseAlert`), or null if none has. A sleeping
   * monster's `A_Look` wakes up to it.
   */
  soundtarget: Mobj | null;
  /**
   * How the last noise got here (`soundtraversed`): 0 never reached, 1
   * straight through open lines, 2 past one sound-blocking line.
   */
  soundtraversed: number;
  /** Where its door's or lift's sounds come from: the middle of its box (`soundorg`). Set by `groupLines`. */
  soundorg: SoundOrigin;
  /**
   * The `Level#validcount` of the last noise that flooded this sector, so a
   * flood doesn't go round in circles. Scratch space, like `Line.validcount`.
   */
  validcount: number;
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
  /**
   * The `Level#validcount` of the last collision check that tested this
   * line, so a line listed in several blocks is tested once. Mutable scratch
   * space for the sim, like vanilla's `line_t.validcount`. Starts at 0.
   */
  validcount: number;
}

/**
 * A piece of one side of a line that lies inside one subsector (`seg_t`).
 * The node builder cuts a line wherever a partition crosses it, so one line
 * side can become several segs. Segs are what the renderer actually draws.
 */
export interface Seg {
  v1: Vertex;
  v2: Vertex;
  /** How far along the linedef (from its start on this side) the seg begins, fixed. For texture alignment. */
  offset: number;
  /** Direction from v1 to v2, BAM. Precomputed by the node builder. */
  angle: number;
  /** The side of the line this seg is on. */
  sidedef: Side;
  linedef: Line;
  /** The sector this seg faces: its sidedef's sector. */
  frontsector: Sector;
  /** The sector behind it, or null for a solid wall. */
  backsector: Sector | null;
}

/**
 * A leaf of the BSP tree: a convex area, so none of its walls can hide
 * another (`subsector_t`). Its segs are `segs[firstline .. firstline + numlines - 1]`.
 * The original names say "lines" but they count segs.
 */
export interface Subsector {
  /** The sector this area is part of: the sector of its first seg. */
  sector: Sector;
  /** How many segs. */
  numlines: number;
  /** Index of the first seg. */
  firstline: number;
}

/**
 * An inner node of the BSP tree (`node_t`): a partition line that splits
 * the space below it in two. Index 0 of `bbox` and `children` is the right
 * (front) side of the partition, index 1 the left (back).
 */
export interface Node {
  /** A point on the partition line, fixed. */
  x: number;
  y: number;
  /** The partition's direction, fixed. Right of it is the front. */
  dx: number;
  dy: number;
  /** The bounding box of everything under each child, fixed. */
  bbox: [right: BBox, left: BBox];
  /** Raw child numbers: `NF_SUBSECTOR | subsector`, or a node index. */
  children: [right: number, left: number];
}

/**
 * A thing as placed in the map editor (`mapthing_t`): a player start,
 * monster, item or decoration. Kept raw, as in the original: it's only read
 * once, when the level's objects are spawned.
 */
export interface MapThing {
  /** Map units (not fixed). */
  x: number;
  y: number;
  /** Facing, in degrees: 0 east, 90 north. */
  angle: number;
  /** What to spawn (a `doomednum`): 1–4 player starts, 3004 a monster, … */
  type: number;
  /** MTF_* bit flags. */
  options: number;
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
