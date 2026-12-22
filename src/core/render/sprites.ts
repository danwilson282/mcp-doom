// Things' pictures: sprites. Our r_things.c: indexing them at startup
// (R_InitSprites, Lesson 29), and placing them in the 3D view each frame
// (R_ProjectSprite and friends, Lesson 30).
//
// Monsters, items and decorations are flat pictures (patches) drawn from up
// to 8 directions for every pose. The WAD has no table saying which picture
// is which: the lump's name is the index. `TROOA2A8` is sprite TROO, frame A
// seen from direction 2, and the same picture flipped is direction 8.
import { lumpsBetween } from '../wad/namespaces';
import { ANG45 } from '../math/angle';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import type { Sector } from '../map/types';
import { MF_SHADOW } from '../sim/mobjFlags';
import type { Wad } from '../wad/Wad';
import { LIGHTLEVELS, LIGHTSCALESHIFT, LIGHTSEGSHIFT, type LightTables, MAXLIGHTSCALE } from './lighting';
import { type ColumnDraw, drawColumn, IDENTITY_COLORMAP } from './drawColumn';
import type { Framebuffer } from './Framebuffer';
import { decodePatch, type Patch, type Post } from './patch';
import type { ViewSetup, ViewTables } from './view';

/** Frame letters run 'A' to 'Z', then '[', '\\' and ']': vanilla's `sprtemp[29]` (r_things.c). */
export const MAXSPRITEFRAMES = 29;

/**
 * The frame-number bits of a state's `frame`; the bit above them,
 * `FF_FULLBRIGHT` (0x8000), says "draw unlit" (p_pspr.h). The states
 * table (sim/info) sets it on glowing frames.
 */
export const FF_FRAMEMASK = 0x7fff;

/** The bit of a state's `frame` that says "draw unlit": lamps, torches, fireballs (p_pspr.h). */
export const FF_FULLBRIGHT = 0x8000;

/** One frame-and-rotation a sprite lump fills in. */
export interface SpriteInstall {
  /** The frame letter as a number: 'A' = 0. */
  readonly frame: number;
  /** 1–8 for one direction, 0 for every direction. */
  readonly rotation: number;
  /** The second pair in a name: the picture drawn mirrored. */
  readonly flipped: boolean;
}

/** What a sprite lump's name says: which sprite, and the one or two frames it fills in. */
export interface SpriteLumpName {
  readonly sprite: string;
  readonly installs: readonly SpriteInstall[];
}

/**
 * Splits a sprite lump name: 4 characters of sprite name, then a frame
 * letter and a rotation digit, then optionally a second frame and rotation
 * for the mirrored copy. This is the name-reading in `R_InitSpriteDefs`,
 * plus the range check that opens `R_InstallSpriteLump` (r_things.c).
 */
export function parseSpriteLumpName(name: string): SpriteLumpName {
  if (name.length !== 6 && name.length !== 8) throw badFrame(name);
  const installs = [install(name, 4, false)];
  if (name.length === 8) installs.push(install(name, 6, true));
  return { sprite: name.slice(0, 4), installs };
}

function install(name: string, at: number, flipped: boolean): SpriteInstall {
  // Vanilla subtracts as unsigned, so a character below 'A' or '0' wraps to a
  // huge number and fails the same check.
  const frame = name.charCodeAt(at) - 'A'.charCodeAt(0);
  const rotation = name.charCodeAt(at + 1) - '0'.charCodeAt(0);
  if (frame < 0 || frame >= MAXSPRITEFRAMES || rotation < 0 || rotation > 8) throw badFrame(name);
  return { frame, rotation, flipped };
}

function badFrame(name: string): Error {
  return new Error(`R_InstallSpriteLump: bad frame characters in sprite lump ${JSON.stringify(name)}`);
}

/**
 * One pose of a sprite, from every direction (`spriteframe_t`, r_defs.h).
 * Index r of `lump` and `flip` is rotation r + 1: index 0 is the front.
 */
export interface SpriteFrame {
  /** False: one picture for every direction (rotation 0), repeated 8 times. */
  readonly rotate: boolean;
  /** Sprite lump numbers, counted from `firstspritelump`. */
  readonly lump: readonly number[];
  /** Draw that lump mirrored left to right. */
  readonly flip: readonly boolean[];
}

/** All the poses of one sprite, frame A first (`spritedef_t`, r_defs.h). */
export interface SpriteDef {
  readonly name: string;
  /** `numframes` is `frames.length`; 0 if the WAD has none of this sprite's lumps. */
  readonly frames: readonly SpriteFrame[];
}

/**
 * Every sprite, indexed by its number in the names list it was built from
 * (`sprites[]`, r_things.c), and the sprite lumps' pictures.
 */
export class Sprites {
  private readonly cache = new Map<number, Patch>();

  /** Each sprite lump's width, fixed (`spritewidth[]`, r_things.c). */
  readonly spritewidth: Int32Array;
  /** Each sprite lump's `leftoffset`, fixed: how far its hot spot is from its left edge (`spriteoffset[]`). */
  readonly spriteoffset: Int32Array;
  /** Each sprite lump's `topoffset`, fixed: how far its top is above the thing's feet (`spritetopoffset[]`). */
  readonly spritetopoffset: Int32Array;

  constructor(
    private readonly wad: Wad,
    /** The lump just after S_START: sprite lump 0. */
    readonly firstspritelump: number,
    readonly numspritelumps: number,
    readonly defs: readonly SpriteDef[],
  ) {
    // R_InitSpriteLumps (r_data.c): read every sprite lump's header once at
    // startup, so placing a sprite each frame never opens its picture.
    this.spritewidth = new Int32Array(numspritelumps);
    this.spriteoffset = new Int32Array(numspritelumps);
    this.spritetopoffset = new Int32Array(numspritelumps);
    for (let i = 0; i < numspritelumps; i++) {
      const data = wad.lumpData(firstspritelump + i);
      // A nested marker (S1_START) is an empty lump in the range: no picture, all 0.
      if (data.byteLength < 8) continue;
      const header = new DataView(data.buffer, data.byteOffset, 8);
      this.spritewidth[i] = header.getInt16(0, true) << FRACBITS;
      this.spriteoffset[i] = header.getInt16(4, true) << FRACBITS;
      this.spritetopoffset[i] = header.getInt16(6, true) << FRACBITS;
    }
  }

  /** Sprite lump `lump`'s name, e.g. `TROOA2A8`. */
  lumpName(lump: number): string {
    return this.wad.lumps[this.firstspritelump + lump]!.name;
  }

  /** Sprite lump `lump`'s picture, decoded on first use (`W_CacheLumpNum(firstspritelump + lump)`). */
  patch(lump: number): Patch {
    let patch = this.cache.get(lump);
    if (!patch) {
      patch = decodePatch(this.wad.lumpData(this.firstspritelump + lump));
      this.cache.set(lump, patch);
    }
    return patch;
  }
}

/** A frame being filled in: vanilla's `sprtemp[]` entry, `rotate` starting at -1 (nothing yet). */
interface FrameInProgress {
  rotate: -1 | 0 | 1;
  lump: number[];
  flip: boolean[];
}

/**
 * Indexes every sprite lump between S_START and S_END into the sprites
 * named in `names` (vanilla passes `sprnames`, from info.c). Our
 * `R_InitSprites` / `R_InitSpriteDefs` (r_things.c), with the same checks:
 * a broken set throws where vanilla quits with an I_Error.
 */
export function initSprites(wad: Wad, names: readonly string[]): Sprites {
  const lumps = lumpsBetween(wad, 'S_START', 'S_END');
  const firstspritelump = wad.findLumpIndex('S_START') + 1;

  // Vanilla rescans the whole range once per name, comparing the first 4
  // bytes. Grouping by those 4 characters first gives the same lumps in the
  // same (directory) order.
  const byName = new Map<string, number[]>();
  for (const l of lumps) {
    const prefix = wad.lumps[l]!.name.slice(0, 4);
    const group = byName.get(prefix) ?? [];
    group.push(l - firstspritelump);
    byName.set(prefix, group);
  }

  const defs = names.map((name) => {
    const frames: FrameInProgress[] = [];
    for (const lump of byName.get(name) ?? []) {
      for (const at of parseSpriteLumpName(wad.lumps[firstspritelump + lump]!.name).installs) {
        installSpriteLump(name, frames, lump, at);
      }
    }
    return { name, frames: frames.map((f, i) => checkFrame(name, f, i)) };
  });
  return new Sprites(wad, firstspritelump, lumps.length, defs);
}

/** Fills in one direction (or all 8, for rotation 0) of a frame. Our `R_InstallSpriteLump`. */
function installSpriteLump(name: string, frames: FrameInProgress[], lump: number, at: SpriteInstall): void {
  const { frame, rotation, flipped } = at;
  // Frames up to this one exist from now on, even if still empty: the "maxframe" of vanilla.
  for (let f = frames.length; f <= frame; f++) frames.push({ rotate: -1, lump: Array(8).fill(-1), flip: Array(8).fill(false) });
  const sprframe = frames[frame]!;
  const where = `sprite ${name} frame ${frameLetter(frame)}`;

  if (rotation === 0) {
    if (sprframe.rotate === 0) throw new Error(`R_InitSprites: ${where} has multiple rot=0 lumps`);
    if (sprframe.rotate === 1) throw new Error(`R_InitSprites: ${where} has rotations and a rot=0 lump`);
    sprframe.rotate = 0;
    sprframe.lump.fill(lump);
    sprframe.flip.fill(flipped);
    return;
  }
  if (sprframe.rotate === 0) throw new Error(`R_InitSprites: ${where} has rotations and a rot=0 lump`);
  sprframe.rotate = 1;
  if (sprframe.lump[rotation - 1] !== -1) {
    throw new Error(`R_InitSprites: ${where} rotation ${rotation} has two lumps mapped to it`);
  }
  sprframe.lump[rotation - 1] = lump;
  sprframe.flip[rotation - 1] = flipped;
}

/** The completeness check at the end of `R_InitSpriteDefs`: every frame up to the last is whole. */
function checkFrame(name: string, f: FrameInProgress, frame: number): SpriteFrame {
  if (f.rotate === -1) throw new Error(`R_InitSprites: no patches found for ${name} frame ${frameLetter(frame)}`);
  if (f.lump.includes(-1)) throw new Error(`R_InitSprites: sprite ${name} frame ${frameLetter(frame)} is missing rotations`);
  return { rotate: f.rotate === 1, lump: f.lump, flip: f.flip };
}

/** Frame 0 → 'A'. */
export function frameLetter(frame: number): string {
  return String.fromCharCode('A'.charCodeAt(0) + frame);
}

/**
 * Sprite `sprite`'s frame `frame` (full-bright bit ignored): the lookup at
 * the top of `R_ProjectSprite` (r_things.c), with its RANGECHECK errors.
 */
export function getSpriteFrame(sprites: Sprites, sprite: number, frame: number): SpriteFrame {
  const sprdef = sprites.defs[sprite];
  if (!sprdef) throw new Error(`R_ProjectSprite: invalid sprite number ${sprite}`);
  const sprframe = sprdef.frames[frame & FF_FRAMEMASK];
  if (!sprframe) throw new Error(`R_ProjectSprite: invalid sprite frame ${sprite} : ${frame}`);
  return sprframe;
}

/**
 * Which of a frame's 8 pictures (index 0–7, rotation 1–8) to draw, given
 * the angle from the viewer to the thing and the thing's facing (both BAM).
 * The rotation line of `R_ProjectSprite` (r_things.c):
 *
 *   rot = (ang - thing->angle + (unsigned)(ANG45/2)*9) >> 29;
 *
 * Facing the viewer, `ang - angle` is 180°. Adding 9 × 22.5° = 202.5° turns
 * that into 22.5°, the middle of slice 0, and the top 3 bits of the angle
 * pick one of 8 slices of 45°.
 */
export function pickRotation(viewToThing: number, thingAngle: number): number {
  return (viewToThing - thingAngle + (ANG45 / 2) * 9) >>> 29;
}

// --- Placing things in the view: R_ProjectSprite (Lesson 30) ---

/**
 * Nearer than this to the eye (4 units, fixed), a thing isn't drawn: it's
 * behind you, or it *is* you (`MINZ`, r_things.c).
 */
export const MINZ = FRACUNIT * 4;

/**
 * What the renderer reads from a thing: the fields of `mobj_t` that
 * `R_ProjectSprite` uses. Positions fixed, `angle` BAM; `sprite` is a number
 * into the names list, `frame` a frame number with maybe `FF_FULLBRIGHT`.
 * The playsim's mobjs (sim/Mobj.ts) have all of these.
 */
export interface SpriteThing {
  readonly x: number;
  readonly y: number;
  /** The thing's feet: its floor, or lower than its ceiling for things that hang. */
  readonly z: number;
  readonly angle: number;
  readonly sprite: number;
  readonly frame: number;
  /** MF_* flags: only MF_SHADOW matters here (drawn as fuzz). */
  readonly flags: number;
}

/**
 * A thing that will be drawn this frame, and how (`vissprite_t`, r_defs.h).
 * Made during the BSP walk; drawn after the walls and floors, far to near.
 */
export interface VisSprite {
  /** First and last screen column, already clipped to the view. */
  x1: number;
  x2: number;
  /** The thing's position, fixed: Lesson 31 uses it to tell which walls are in front. */
  gx: number;
  gy: number;
  /** Its feet and the top of its picture, fixed: Lesson 31's silhouette checks. */
  gz: number;
  gzt: number;
  /** Picture column (fixed) at column x1. */
  startfrac: number;
  /** Screen pixels per picture pixel, fixed: projection / distance. Sorting key: smaller is farther. */
  scale: number;
  /** Picture columns per screen column, fixed: 1 / scale, negative for a flipped picture. */
  xiscale: number;
  /** The picture's top relative to the eye, fixed: `gzt − viewz`. */
  texturemid: number;
  /** The sprite lump to draw, counted from `firstspritelump`. */
  patch: number;
  /**
   * The COLORMAP to draw it through: 0 is full bright. Null for an
   * MF_SHADOW thing, drawn as fuzz. Vanilla stores a pointer, NULL for fuzz.
   */
  colormap: number | null;
}

/**
 * Where on screen `thing` lands and how big, or null if it doesn't: our
 * `R_ProjectSprite` (r_things.c). `spritelights` is its sector's row of
 * `scalelight` (picked once per sector by `addSprites`); `fixedcolormap`,
 * if not 0, is the one colormap the whole view is drawn through.
 */
export function projectSprite(
  tables: Pick<ViewTables, 'viewwidth' | 'centerxfrac' | 'projection'>,
  view: ViewSetup,
  sprites: Sprites,
  thing: SpriteThing,
  spritelights: Uint8Array,
  fixedcolormap = 0,
): VisSprite | null {
  // The thing relative to the eye, turned so the view looks along +z:
  // tz is how far ahead it is, tx how far to the right.
  const trX = (thing.x - view.viewx) | 0;
  const trY = (thing.y - view.viewy) | 0;
  let gxt = FixedMul(trX, view.viewcos);
  let gyt = -FixedMul(trY, view.viewsin);
  const tz = (gxt - gyt) | 0;
  // Behind the eye, or too close to divide by.
  if (tz < MINZ) return null;

  // Perspective, as for walls: twice as far, half as big.
  const xscale = FixedDiv(tables.projection, tz);

  gxt = -FixedMul(trX, view.viewsin);
  gyt = FixedMul(trY, view.viewcos);
  let tx = -(gyt + gxt) | 0;
  // Far more off to the side than ahead: well outside the 90° view. A
  // cheap test before the columns are worked out.
  // VANILLA QUIRK: tz << 2 overflows past 8192 units ahead and goes
  // negative, so a thing that far away is never drawn.
  if (Math.abs(tx) > tz << 2) return null;

  // Which picture (Lesson 29): by where the viewer stands, if it rotates.
  const sprframe = getSpriteFrame(sprites, thing.sprite, thing.frame);
  const rot = sprframe.rotate ? pickRotation(pointToAngle2(view.viewx, view.viewy, thing.x, thing.y), thing.angle) : 0;
  const lump = sprframe.lump[rot]!;
  const flip = sprframe.flip[rot]!;

  // The picture's left and right edges: the hot spot goes on the thing's
  // position. VANILLA QUIRK: a flipped picture uses the same left offset,
  // not a mirrored one, so it sits a little off from its unflipped twin.
  tx = (tx - sprites.spriteoffset[lump]!) | 0;
  const x1 = (tables.centerxfrac + FixedMul(tx, xscale)) >> FRACBITS;
  if (x1 > tables.viewwidth) return null; // off the right
  tx = (tx + sprites.spritewidth[lump]!) | 0;
  const x2 = ((tables.centerxfrac + FixedMul(tx, xscale)) >> FRACBITS) - 1;
  if (x2 < 0) return null; // off the left

  const gzt = (thing.z + sprites.spritetopoffset[lump]!) | 0;
  const iscale = FixedDiv(FRACUNIT, xscale);
  const vis: VisSprite = {
    x1: x1 < 0 ? 0 : x1,
    x2: x2 >= tables.viewwidth ? tables.viewwidth - 1 : x2,
    gx: thing.x,
    gy: thing.y,
    gz: thing.z,
    gzt,
    // A flipped picture is read from its last column backwards.
    startfrac: flip ? sprites.spritewidth[lump]! - 1 : 0,
    scale: xscale,
    xiscale: flip ? -iscale : iscale,
    texturemid: (gzt - view.viewz) | 0,
    patch: lump,
    colormap: 0,
  };
  // Columns clipped off the left: skip them in the picture too.
  if (vis.x1 > x1) vis.startfrac = (vis.startfrac + Math.imul(vis.xiscale, vis.x1 - x1)) | 0;

  // Light: fuzz for a shadow, then the fixed colormap (power-ups), then
  // full bright, or by size as for walls (nearer is brighter).
  if (thing.flags & MF_SHADOW) vis.colormap = null;
  else if (fixedcolormap) vis.colormap = fixedcolormap;
  else if (!(thing.frame & FF_FULLBRIGHT)) {
    let index = xscale >> LIGHTSCALESHIFT;
    if (index >= MAXLIGHTSCALE) index = MAXLIGHTSCALE - 1;
    vis.colormap = spritelights[index]!;
  }
  return vis;
}

// --- This frame's vissprites: R_ClearSprites, R_AddSprites, R_SortVisSprites ---

/** At most this many sprites a frame; vanilla drops the rest (`MAXVISSPRITES`, r_things.h). */
export const MAXVISSPRITES = 128;

/** This frame's vissprites, and the sectors whose things are already in. */
export class VisSprites {
  /** In the order they were made: nearest sectors first, roughly. */
  readonly list: VisSprite[] = [];
  /**
   * Sectors already added this frame. Vanilla marks each with `validcount`,
   * which goes up by one every frame, so nothing needs clearing.
   */
  private readonly added = new Set<object>();

  /** A new frame: no vissprites yet (`R_ClearSprites`). */
  clear(): void {
    this.list.length = 0;
    this.added.clear();
  }

  /** True the first time `sector` is seen this frame (the `validcount` check). */
  firstVisit(sector: object): boolean {
    if (this.added.has(sector)) return false;
    this.added.add(sector);
    return true;
  }

  /**
   * Keeps `vis`, unless the frame already has `MAXVISSPRITES`.
   * VANILLA QUIRK: `R_NewVisSprite` hands back a spare `overflowsprite`
   * that is never drawn, so the extra things just don't appear.
   */
  add(vis: VisSprite): void {
    if (this.list.length < MAXVISSPRITES) this.list.push(vis);
  }
}

/** Everything `addSprites` needs about this frame. */
export interface SpriteFrameContext {
  tables: Pick<ViewTables, 'viewwidth' | 'centerxfrac' | 'projection'>;
  view: ViewSetup;
  sprites: Sprites;
  lights: LightTables;
  /** Light bands added for the muzzle flash, as for walls. */
  extralight: number;
  /** The colormap the whole view is drawn through (power-ups), or 0 for none. */
  fixedcolormap?: number;
}

/**
 * Projects the things in `sector`, the first time the BSP walk reaches it
 * this frame. Our `R_AddSprites` (r_things.c), called by `R_Subsector`.
 * A sector can be split into many subsectors; its things are added once.
 */
export function addSprites(
  vissprites: VisSprites,
  ctx: SpriteFrameContext,
  sector: { readonly lightlevel: number },
  things: Iterable<SpriteThing>,
): void {
  if (!vissprites.firstVisit(sector)) return;
  // The sector's light band, once: every thing in it is lit from this row.
  let lightnum = (sector.lightlevel >> LIGHTSEGSHIFT) + ctx.extralight;
  if (lightnum < 0) lightnum = 0;
  else if (lightnum >= LIGHTLEVELS) lightnum = LIGHTLEVELS - 1;
  const spritelights = ctx.lights.scalelight[lightnum]!;
  for (const thing of things) {
    const vis = projectSprite(ctx.tables, ctx.view, ctx.sprites, thing, spritelights, ctx.fixedcolormap);
    if (vis) vissprites.add(vis);
  }
}

/**
 * The vissprites in drawing order: farthest (smallest scale) first. Our
 * `R_SortVisSprites` (r_things.c). Vanilla does a selection sort on a
 * linked list, taking the first of equal scales each time; a stable sort
 * gives the same order.
 */
export function sortVisSprites(list: readonly VisSprite[]): VisSprite[] {
  return [...list].sort((a, b) => a.scale - b.scale);
}

// --- Drawing them: R_DrawVisSprite, R_DrawMaskedColumn ---

/**
 * Draws one column of a sprite: each post stretched to `spryscale` and
 * drawn with `drawColumn`, the gaps between posts left alone. Our
 * `R_DrawMaskedColumn` (r_things.c). `sprtopscreen` is the picture's top
 * row (fixed). Only rows strictly between `ceilingclip` and `floorclip` are
 * drawn: what the walls in front leave of this column.
 */
export function drawMaskedColumn(
  fb: Framebuffer,
  dc: ColumnDraw,
  posts: readonly Post[],
  sprtopscreen: number,
  spryscale: number,
  floorclip: number,
  ceilingclip: number,
  colfunc: (fb: Framebuffer, dc: ColumnDraw) => void = drawColumn,
): void {
  const basetexturemid = dc.texturemid;
  for (const post of posts) {
    // The post's top and bottom on screen, fixed, before clipping. C's int
    // multiply wraps; Math.imul does the same.
    const topscreen = (sprtopscreen + Math.imul(spryscale, post.topdelta)) | 0;
    const bottomscreen = (topscreen + Math.imul(spryscale, post.pixels.length)) | 0;
    // Rows whose top edge is inside the post.
    dc.yl = (topscreen + FRACUNIT - 1) >> FRACBITS;
    dc.yh = (bottomscreen - 1) >> FRACBITS;
    if (dc.yh >= floorclip) dc.yh = floorclip - 1;
    if (dc.yl <= ceilingclip) dc.yl = ceilingclip + 1;
    if (dc.yl <= dc.yh) {
      // The post's pixels, and the eye-level texture row measured from them.
      // VANILLA QUIRK: rounding can reach one row past the post, and vanilla
      // reads the lump's pad byte there; `source` includes it.
      dc.source = post.source ?? post.pixels;
      dc.texturemid = (basetexturemid - (post.topdelta << FRACBITS)) | 0;
      colfunc(fb, dc);
    }
  }
  dc.texturemid = basetexturemid;
}

/**
 * Draws a vissprite over whatever is on screen, column by column, through
 * `colormap`. Our `R_DrawVisSprite` (r_things.c). Each column x draws only
 * strictly between `mceilingclip[x]` and `mfloorclip[x]` (vanilla's
 * globals of those names): the rows the walls in front leave open, from
 * `drawSprite`. Without them, the whole view. `colfunc` draws each post:
 * `drawColumn`, or fuzz for a shadow (vanilla's `colfunc` pointer).
 */
export function drawVisSprite(
  fb: Framebuffer,
  tables: Pick<ViewTables, 'viewheight' | 'centery' | 'centeryfrac'>,
  sprites: Sprites,
  vis: VisSprite,
  colormap: Uint8Array,
  mfloorclip?: Int16Array,
  mceilingclip?: Int16Array,
  colfunc: (fb: Framebuffer, dc: ColumnDraw) => void = drawColumn,
): void {
  const patch = sprites.patch(vis.patch);
  const dc: ColumnDraw = {
    x: 0,
    yl: 0,
    yh: 0,
    centery: tables.centery,
    // Picture rows per screen row: the same step as across, unflipped.
    iscale: Math.abs(vis.xiscale),
    texturemid: vis.texturemid,
    source: IDENTITY_COLORMAP,
    colormap,
  };
  const spryscale = vis.scale;
  // The picture's top row on screen: eye level, minus its height above the eye.
  const sprtopscreen = (tables.centeryfrac - FixedMul(vis.texturemid, spryscale)) | 0;
  let frac = vis.startfrac;
  for (dc.x = vis.x1; dc.x <= vis.x2; dc.x++, frac = (frac + vis.xiscale) | 0) {
    const texturecolumn = frac >> FRACBITS;
    const posts = patch.columns[texturecolumn];
    if (!posts) throw new Error(`R_DrawSpriteRange: bad texturecolumn ${texturecolumn}`);
    // Unclipped: vanilla's screenheightarray and negonearray, the view's bottom and top.
    drawMaskedColumn(fb, dc, posts, sprtopscreen, spryscale, mfloorclip?.[dc.x] ?? tables.viewheight, mceilingclip?.[dc.x] ?? -1, colfunc);
  }
}

/**
 * The things in a sector's thing list, first to last: what `addSprites`
 * projects when the walk reaches the sector. Vanilla's `R_AddSprites` loop,
 * `for (thing = sec->thinglist; thing; thing = thing->snext)`.
 */
export function* sectorThings(sector: Pick<Sector, 'thinglist'>): Generator<SpriteThing> {
  for (let thing = sector.thinglist; thing; thing = thing.snext) yield thing;
}
