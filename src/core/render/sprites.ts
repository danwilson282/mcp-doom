// Things' pictures: sprites. Our R_InitSprites (r_things.c).
//
// Monsters, items and decorations are flat pictures (patches) drawn from up
// to 8 directions for every pose. The WAD has no table saying which picture
// is which: the lump's name is the index. `TROOA2A8` is sprite TROO, frame A
// seen from direction 2, and the same picture flipped is direction 8.
import { lumpsBetween } from '../wad/namespaces';
import { ANG45 } from '../math/angle';
import type { Wad } from '../wad/Wad';
import { decodePatch, type Patch } from './patch';

/** Frame letters run 'A' to 'Z', then '[', '\\' and ']': vanilla's `sprtemp[29]` (r_things.c). */
export const MAXSPRITEFRAMES = 29;

/**
 * The frame-number bits of a state's `frame`; the bit above them,
 * `FF_FULLBRIGHT` (0x8000), says "draw unlit" (p_pspr.h). Lesson 36's states
 * use it.
 */
export const FF_FRAMEMASK = 0x7fff;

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

  constructor(
    private readonly wad: Wad,
    /** The lump just after S_START: sprite lump 0. */
    readonly firstspritelump: number,
    readonly numspritelumps: number,
    readonly defs: readonly SpriteDef[],
  ) {}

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
