import { readRecords } from './records';
import type { MapThing } from './types';

/** Size of `mapthing_t` on disk: x, y, angle, type, options. */
const MAPTHING_SIZE = 10;

// Thing options (doomdata.h): which skill levels the thing appears on, and more.

/** Appears on skills 1 and 2. */
export const MTF_EASY = 1;
/** Appears on skill 3. */
export const MTF_NORMAL = 2;
/** Appears on skills 4 and 5. */
export const MTF_HARD = 4;
/** Deaf: a monster that waits until it sees you, ignoring noise. */
export const MTF_AMBUSH = 8;
/**
 * Multiplayer only. Vanilla has no name for it (p_mobj.c tests a literal
 * `options & 16`); the name is the one later ports use.
 */
export const MTF_NOTSINGLE = 16;

/**
 * THINGS → the raw thing list. Our `P_LoadThings` minus the spawning, which
 * needs the object system (`P_SpawnMapThing`, Lesson 35).
 */
export function loadThings(lump: Uint8Array<ArrayBuffer>): MapThing[] {
  return readRecords(lump, MAPTHING_SIZE, (r) => ({
    x: r.i16(),
    y: r.i16(),
    angle: r.i16(),
    type: r.i16(),
    options: r.i16(),
  }));
}
