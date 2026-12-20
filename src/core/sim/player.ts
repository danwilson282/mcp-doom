// The player: where they are, which way they face, and how they move each tic.
// Our slice of p_user.c (P_Thrust, P_MovePlayer, P_PlayerThink) and of
// p_mobj.c (P_SpawnPlayer, P_XYMovement).
//
// Vanilla splits this state between `player_t` (the eyes: viewz,
// viewheight, deltaviewheight, bob) and the player's map object (`mobj_t`:
// x, y, z, radius, height, angle, momentum, floorz, ceilingz, flags). We have
// no mobjs yet, so for now the player holds the mobj fields itself; they
// move into a real mobj in Lesson 35.
import type { TicCmd } from '../game/ticcmd';
import type { Level } from '../map/Level';
import { ANG45, ANG90, angleAdd, FINEANGLES, FINEMASK, toFineIndex } from '../math/angle';
import { FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { finecosine, finesine } from '../math/tables';
import { pointInSubsector } from '../render/bsp';
import { slideMove, type SlideMover, tryMove } from './map';
import { MF_DROPOFF } from './mobjFlags';
import { type ViewHeight, zMovement } from './mobjMove';

/** The player's radius (p_local.h): 16 map units. */
export const PLAYERRADIUS = 16 * FRACUNIT;

/** How far above the floor the player's eyes are (p_local.h): 41 map units. */
export const VIEWHEIGHT = 41 * FRACUNIT;

/**
 * How tall the player is: 56 map units. Vanilla's `mobjinfo[MT_PLAYER].height`
 * (info.c); the ported table replaces this in Lesson 36.
 */
export const PLAYERHEIGHT = 56 * FRACUNIT;

/** The player's position, movement and eyes. Map values are 16.16 fixed; `angle` is BAM. */
export interface Player extends SlideMover, ViewHeight {
  x: number;
  y: number;
  /** Feet. */
  z: number;
  /** Half the width of the player's square body: PLAYERRADIUS. */
  radius: number;
  /** PLAYERHEIGHT. */
  height: number;
  /** Facing: 0 east, ANG90 north. */
  angle: number;
  /** Momentum: how far the player will move next tic, in fixed map units. */
  momx: number;
  momy: number;
  momz: number;
  /** The floor and ceiling the player's box is between. */
  floorz: number;
  ceilingz: number;
  /** MF_* bits; the player has MF_DROPOFF (and more, from Lesson 36). */
  flags: number;
  /** The eyes: where the renderer looks from this tic. Set by `calcHeight`. */
  viewz: number;
  /** Eyes above the feet: VIEWHEIGHT, less for a moment after a step up or a hard landing. */
  viewheight: number;
  /** How fast `viewheight` is getting back to VIEWHEIGHT. */
  deltaviewheight: number;
  /** How far the view bobs this tic, before the sine wave: from the square of the speed, at most MAXBOB. */
  bob: number;
}

/**
 * Puts the player on the map's player 1 start (THINGS type 1), standing on
 * the floor there. Our `P_SpawnPlayer` (p_mobj.c), with the parts of
 * `P_SpawnMobj` it relies on (feet on the floor: `ONFLOORZ`).
 */
export function spawnPlayer(level: Level): Player {
  const start = level.things.find((t) => t.type === 1);
  if (!start) throw new Error('map has no player 1 start (THINGS type 1)');
  // VANILLA QUIRK: `ANG45 * (mthing->angle / 45)`: C's integer division
  // snaps every facing down to a multiple of 45°, so a start at 89° faces 45°.
  const angle = Math.imul(ANG45, Math.trunc(start.angle / 45)) >>> 0;
  return placePlayer(level, start.x << FRACBITS, start.y << FRACBITS, angle);
}

/**
 * A player at rest at (x, y) (fixed), facing `angle`, feet on the floor of
 * the sector under that point, eyes VIEWHEIGHT above them. Used to spawn
 * and by the shell's debug teleport. Like vanilla's `P_SpawnMobj`, the
 * floor and ceiling come from the one sector under the centre, not from the
 * lines the box straddles; the first move fixes them up.
 *
 * `viewz` is set here so a frame can be drawn before the first tic; vanilla
 * leaves it to the first `P_CalcHeight`.
 */
export function placePlayer(level: Pick<Level, 'nodes' | 'subsectors'>, x: number, y: number, angle: number): Player {
  const { sector } = pointInSubsector(level, x, y);
  return {
    x,
    y,
    z: sector.floorheight,
    radius: PLAYERRADIUS,
    height: PLAYERHEIGHT,
    angle,
    momx: 0,
    momy: 0,
    momz: 0,
    floorz: sector.floorheight,
    ceilingz: sector.ceilingheight,
    flags: MF_DROPOFF,
    viewz: (sector.floorheight + VIEWHEIGHT) | 0,
    viewheight: VIEWHEIGHT,
    deltaviewheight: 0,
    bob: 0,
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
 * new facing, but only with the feet on the ground: in the air you can
 * turn but not steer. Our `P_MovePlayer` (p_user.c).
 */
export function movePlayer(player: Player, cmd: TicCmd): void {
  // angleturn is the top 16 bits of a BAM angle.
  player.angle = angleAdd(player.angle, cmd.angleturn << 16);
  const onground = player.z <= player.floorz;
  if (cmd.forwardmove && onground) thrust(player, player.angle, cmd.forwardmove * MOVESCALE);
  // Strafing pushes 90° clockwise of the facing, so a positive sidemove is to the right.
  if (cmd.sidemove && onground) thrust(player, angleAdd(player.angle, -ANG90), cmd.sidemove * MOVESCALE);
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

  // Friction, on the ground only: in the air you keep your speed.
  if (player.z > player.floorz) return;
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

/** The most the view can bob (p_user.c): 16 map units, so the eyes swing ±8. */
export const MAXBOB = 0x100000;

/**
 * Where the eyes are this tic: sets `viewz` (and `bob`, `viewheight`,
 * `deltaviewheight`). Our `P_CalcHeight` (p_user.c). `leveltime` (tics
 * since the level started) drives the bob's wave.
 *
 * - The bob's size is a quarter of the speed squared (no square root:
 *   `momx² + momy²`), capped at MAXBOB. At walking speed it's always capped.
 * - On the ground, the eyes ride a sine wave of half that size, about 20
 *   tics a cycle, and `viewheight` eases back to VIEWHEIGHT after a step up
 *   or a hard landing, never dropping below half of it.
 * - The eyes stay at least 4 units under the ceiling.
 *
 * Not built yet: the no-momentum cheat (`CF_NOMOMENTUM`), and only living
 * players ease (`PST_LIVE`: dying is Lesson 47).
 */
export function calcHeight(player: Player, leveltime: number): void {
  // Worked out even in the air: the weapon sways with it (Lesson 42).
  player.bob = (FixedMul(player.momx, player.momx) + FixedMul(player.momy, player.momy)) | 0;
  player.bob >>= 2;
  if (player.bob > MAXBOB) player.bob = MAXBOB;

  if (player.z > player.floorz) {
    // In the air (vanilla's `!onground`): no bob, no easing.
    // VANILLA QUIRK: the eyes are clamped under the ceiling and then
    // overwritten, so in the air they aren't clamped at all.
    player.viewz = (player.z + VIEWHEIGHT) | 0;
    if (player.viewz > player.ceilingz - 4 * FRACUNIT) player.viewz = (player.ceilingz - 4 * FRACUNIT) | 0;
    player.viewz = (player.z + player.viewheight) | 0;
    return;
  }

  // VANILLA QUIRK: FINEANGLES / 20 is 409.6, truncated to 409, so twenty
  // tics come 12 fine angles short of a full turn and the wave slowly drifts.
  const angle = (Math.trunc(FINEANGLES / 20) * leveltime) & FINEMASK;
  const bob = FixedMul(player.bob >> 1, finesine[angle]!);

  // Ease viewheight back towards VIEWHEIGHT.
  player.viewheight = (player.viewheight + player.deltaviewheight) | 0;
  if (player.viewheight > VIEWHEIGHT) {
    player.viewheight = VIEWHEIGHT;
    player.deltaviewheight = 0;
  }
  if (player.viewheight < VIEWHEIGHT / 2) {
    player.viewheight = VIEWHEIGHT / 2;
    if (player.deltaviewheight <= 0) player.deltaviewheight = 1;
  }
  if (player.deltaviewheight) {
    // The push grows by a quarter unit a tic: a squat (negative) turns into
    // a climb, and a climb speeds up. 1, not 0, if it lands on 0 exactly,
    // so the eyes keep climbing.
    player.deltaviewheight = (player.deltaviewheight + FRACUNIT / 4) | 0;
    if (!player.deltaviewheight) player.deltaviewheight = 1;
  }

  player.viewz = (player.z + player.viewheight + bob) | 0;
  if (player.viewz > player.ceilingz - 4 * FRACUNIT) player.viewz = (player.ceilingz - 4 * FRACUNIT) | 0;
}

/**
 * One tic for the player: apply the cmd, place the eyes, then move. In
 * vanilla these are two steps of `P_Ticker`: `P_PlayerThink` (→
 * `P_MovePlayer`, `P_CalcHeight`) for each player, then the thinker list,
 * where the player's mobj runs `P_MobjThinker` (→ `P_XYMovement`,
 * `P_ZMovement`). With no thinker list yet (Lesson 35) we call them all
 * here, in the same order.
 *
 * So the eyes (`viewz`) are placed *before* this tic's move: the frame
 * drawn after a tic shows the body where it now is, with the eyes from the
 * start of the tic. Vanilla does the same.
 */
export function playerThink(level: Level, player: Player, cmd: TicCmd, leveltime: number): void {
  movePlayer(player, cmd);
  calcHeight(player, leveltime);
  xyMovement(level, player, cmd);
  if (player.z !== player.floorz || player.momz) zMovement(player, player);
}
