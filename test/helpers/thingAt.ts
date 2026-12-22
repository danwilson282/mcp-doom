import { emptyTicCmd } from '../../src/core/game/ticcmd';
import type { Level } from '../../src/core/map/Level';
import { toFixed } from '../../src/core/math/fixed';
import { setThingPosition } from '../../src/core/sim/map';
import { MT_PLAYER, mobjinfo } from '../../src/core/sim/info';
import { Mobj } from '../../src/core/sim/Mobj';
import { MF_DROPOFF } from '../../src/core/sim/mobjFlags';
import { type Player, VIEWHEIGHT } from '../../src/core/sim/player';

/** What `thingAt` may change, in map units (flags and angle as they are). */
export interface ThingSpec {
  /** Feet, and the floor it stands on (`floorz`): 0. */
  z?: number;
  /** `floorz`, if not the same as `z`. */
  floor?: number;
  /** `ceilingz`: 128, the two-room fixture's ceiling. */
  ceiling?: number;
  /** MF_DROPOFF, as the player has. */
  flags?: number;
  /** Facing, BAM: 0 (east). */
  angle?: number;
  momx?: number;
  momy?: number;
}

/**
 * A player-sized mobj (radius 16, height 56) at (x, y) map units, filed in
 * `level`'s sector and block lists as a spawn would file it, but with no
 * player and in no thinker list. For movement tests: `tryMove` needs a
 * linked mobj, since a move refiles it.
 */
export function thingAt(level: Level, x: number, y: number, spec: ThingSpec = {}): Mobj {
  const mo = new Mobj(mobjinfo[MT_PLAYER]!);
  mo.level = level;
  mo.x = toFixed(x);
  mo.y = toFixed(y);
  mo.z = toFixed(spec.z ?? 0);
  mo.floorz = toFixed(spec.floor ?? spec.z ?? 0);
  mo.ceilingz = toFixed(spec.ceiling ?? 128);
  mo.flags = spec.flags ?? MF_DROPOFF;
  mo.angle = spec.angle ?? 0;
  mo.momx = toFixed(spec.momx ?? 0);
  mo.momy = toFixed(spec.momy ?? 0);
  setThingPosition(level, mo);
  return mo;
}

/**
 * A player whose body is `thingAt(level, x, y, spec)`, with an empty cmd and
 * the eyes at rest VIEWHEIGHT above the feet. Like `spawnPlayer`, but
 * anywhere, with no world and no thinker list: tests run its tics by hand.
 */
export function playerAt(level: Level, x: number, y: number, spec: ThingSpec = {}): Player {
  const mo = thingAt(level, x, y, spec);
  const player: Player = { mo, cmd: emptyTicCmd(), viewz: (mo.z + VIEWHEIGHT) | 0, viewheight: VIEWHEIGHT, deltaviewheight: 0, bob: 0, usedown: false, secretcount: 0 };
  mo.player = player;
  return player;
}
