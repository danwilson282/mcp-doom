// The player: where they are, which way they face, and how they move each tic.
// Our slice of p_user.c (P_Thrust, P_MovePlayer, P_PlayerThink) and of
// p_mobj.c (P_SpawnPlayer, P_XYMovement).
//
// Vanilla splits this state between `player_t` and the player's map object
// (`mobj_t`: x, y, radius, angle, momx, momy). We have no mobjs yet, so for
// now the player holds the mobj fields itself; they move into a real mobj in
// Lesson 35.
import type { TicCmd } from '../game/ticcmd';
import type { Level } from '../map/Level';
import { ANG45, ANG90, angleAdd, toFineIndex } from '../math/angle';
import { FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { finecosine, finesine } from '../math/tables';
import { slideMove, type SlideMover, tryMove } from './map';

/** The player's radius (p_local.h): 16 map units. */
export const PLAYERRADIUS = 16 * FRACUNIT;

/** How far above the floor the player's eyes are (p_local.h): 41 map units. */
export const VIEWHEIGHT = 41 * FRACUNIT;

/** The player's position and movement. Map values are 16.16 fixed; `angle` is BAM. */
export interface Player extends SlideMover {
  x: number;
  y: number;
  /** Half the width of the player's square body: PLAYERRADIUS. */
  radius: number;
  /** Facing: 0 east, ANG90 north. */
  angle: number;
  /** Momentum: how far the player will move next tic, in fixed map units. */
  momx: number;
  momy: number;
}

/**
 * Puts the player on the map's player 1 start (THINGS type 1). Our
 * `P_SpawnPlayer` (p_mobj.c), the position and facing part.
 */
export function spawnPlayer(level: Level): Player {
  const start = level.things.find((t) => t.type === 1);
  if (!start) throw new Error('map has no player 1 start (THINGS type 1)');
  return {
    x: start.x << FRACBITS,
    y: start.y << FRACBITS,
    radius: PLAYERRADIUS,
    // VANILLA QUIRK: `ANG45 * (mthing->angle / 45)`: C's integer division
    // snaps every facing down to a multiple of 45°, so a start at 89° faces 45°.
    angle: Math.imul(ANG45, Math.trunc(start.angle / 45)) >>> 0,
    momx: 0,
    momy: 0,
  };
}

/** Momentum cap on each axis (p_local.h): 30 map units per tic. */
export const MAXMOVE = 30 * FRACUNIT;
/** Momentum kept per tic on the ground (p_local.h): 0xe800 / 0x10000 = 0.90625. */
export const FRICTION = 0xe800;
/** Below this on both axes, with no move keys held, the player stops dead (p_mobj.c). */
export const STOPSPEED = 0x1000;

/**
 * A ticcmd's forwardmove/sidemove (walk 25, run 50) times this is the thrust
 * in fixed map units: 25 × 2048 = 51200 ≈ 0.78 units per tic, added per tic.
 */
const MOVESCALE = 2048;

/**
 * Pushes the player along `angle` with strength `move` (fixed): adds the
 * push's east–west and north–south parts to the momentum. Our `P_Thrust`.
 */
export function thrust(player: Player, angle: number, move: number): void {
  const fine = toFineIndex(angle);
  player.momx = (player.momx + FixedMul(move, finecosine[fine]!)) | 0;
  player.momy = (player.momy + FixedMul(move, finesine[fine]!)) | 0;
}

/**
 * Applies one tic's cmd: turn, then thrust forward and sideways along the
 * new facing. Our `P_MovePlayer` (p_user.c). Vanilla only thrusts while on
 * the ground; with no heights yet (Lesson 34) the player always is.
 */
export function movePlayer(player: Player, cmd: TicCmd): void {
  // angleturn is the top 16 bits of a BAM angle.
  player.angle = angleAdd(player.angle, cmd.angleturn << 16);
  if (cmd.forwardmove) thrust(player, player.angle, cmd.forwardmove * MOVESCALE);
  // Strafing pushes 90° clockwise of the facing, so a positive sidemove is to the right.
  if (cmd.sidemove) thrust(player, angleAdd(player.angle, -ANG90), cmd.sidemove * MOVESCALE);
}

/**
 * Moves the player by their momentum, unless a wall is in the way, then
 * applies friction. Our `P_XYMovement` (p_mobj.c).
 *
 * Each step goes through `tryMove`. When it's blocked, the player slides
 * along the wall (`slideMove`), which may change their momentum to run
 * along it. (A blocked monster stops dead instead: vanilla zeroes its
 * momentum. That arrives with monsters in Lesson 35.)
 */
export function xyMovement(level: Level, player: Player, cmd: TicCmd): void {
  if (!player.momx && !player.momy) return;

  player.momx = clamp(player.momx, MAXMOVE);
  player.momy = clamp(player.momy, MAXMOVE);

  let xmove = player.momx;
  let ymove = player.momy;
  do {
    // Big moves go in two halves, so a step is never wider than the body
    // and can't hop over a thin wall.
    // VANILLA QUIRK: only positive moves are tested, and the first half uses
    // C's `/ 2` (rounds toward zero) while the second uses `>> 1` (rounds
    // down). An odd positive move over MAXMOVE/2 comes up 1/65536 short.
    let ptryx: number;
    let ptryy: number;
    if (xmove > MAXMOVE / 2 || ymove > MAXMOVE / 2) {
      ptryx = (player.x + ((xmove / 2) | 0)) | 0;
      ptryy = (player.y + ((ymove / 2) | 0)) | 0;
      xmove >>= 1;
      ymove >>= 1;
    } else {
      ptryx = (player.x + xmove) | 0;
      ptryy = (player.y + ymove) | 0;
      xmove = ymove = 0;
    }

    if (!tryMove(level, player, ptryx, ptryy)) {
      // VANILLA QUIRK: the slide works from the full momentum, even when it
      // was only the second half that was blocked. And the loop then carries
      // on with any half still to go, in the old direction, from wherever the
      // slide left the player.
      slideMove(level, player);
    }
  } while (xmove || ymove);

  // Friction. (Vanilla skips it in mid-air; with no heights yet we're always on the floor.)
  if (
    player.momx > -STOPSPEED &&
    player.momx < STOPSPEED &&
    player.momy > -STOPSPEED &&
    player.momy < STOPSPEED &&
    cmd.forwardmove === 0 &&
    cmd.sidemove === 0
  ) {
    player.momx = 0;
    player.momy = 0;
  } else {
    player.momx = FixedMul(player.momx, FRICTION);
    player.momy = FixedMul(player.momy, FRICTION);
  }
}

const clamp = (v: number, max: number): number => (v > max ? max : v < -max ? -max : v);

/**
 * One tic for the player: apply the cmd, then move. In vanilla these are two
 * steps of `P_Ticker`: `P_PlayerThink` (→ `P_MovePlayer`) for each player,
 * then the thinker list, where the player's mobj runs `P_MobjThinker` (→
 * `P_XYMovement`). With no thinker list yet (Lesson 35) we call both here,
 * in the same order.
 */
export function playerThink(level: Level, player: Player, cmd: TicCmd): void {
  movePlayer(player, cmd);
  xyMovement(level, player, cmd);
}
