// Moving things up and down: gravity, landing, bumping the ceiling. Our
// slice of p_mobj.c (P_ZMovement). Side-to-side movement is still
// `xyMovement` in player.ts until there are map objects (Lesson 35).
import { FRACUNIT } from '../math/fixed';
import { VIEWHEIGHT } from './player';

/** How much faster a falling thing falls each tic (p_local.h): 1 map unit per tic, per tic. */
export const GRAVITY = FRACUNIT;

/** The slice of `mobj_t` vertical movement needs, all fixed. */
export interface ZMover {
  /** Feet. */
  z: number;
  /** Vertical momentum: how far `z` moves next tic. */
  momz: number;
  /** The floor and ceiling the box is between (`tryMove` keeps them up to date). */
  floorz: number;
  ceilingz: number;
  height: number;
}

/** The slice of `player_t` that `zMovement` touches: the eyes' height above the feet. */
export interface ViewHeight {
  /** Eyes above the feet: VIEWHEIGHT (41) at rest, less just after a step up or a hard landing. */
  viewheight: number;
  /** How fast `viewheight` is getting back to VIEWHEIGHT; `calcHeight` applies it. */
  deltaviewheight: number;
}

/**
 * One tic of vertical movement for `mo`; `player` is its player's eyes, or
 * null for a thing that isn't a player. Our `P_ZMovement` (p_mobj.c). It
 * runs only when the thing is off its floor or moving up or down.
 *
 * In order:
 * 1. A player whose floor is now above their feet has just stepped up: the
 *    eyes drop by the step (so on screen nothing jumps) and get a push back
 *    up, an eighth of the way a tic, eased by `calcHeight`.
 * 2. Move by `momz`.
 * 3. On or below the floor: land. A player landing faster than 8 units a tic
 *    squats (the eyes dip). Above it: gravity, −2 on the first tic of a fall
 *    and one more each tic after.
 * 4. Head through the ceiling: put it back under, and stop rising.
 *
 * Not built yet: MF_NOGRAVITY, floating monsters (MF_FLOAT), lost souls
 * (MF_SKULLFLY) and missiles exploding on floors and ceilings (Lessons 36 on);
 * the hard landing's "oof" sound (Lesson 53).
 */
export function zMovement(mo: ZMover, player: ViewHeight | null): void {
  // Smooth step up.
  if (player && mo.z < mo.floorz) {
    player.viewheight = (player.viewheight - (mo.floorz - mo.z)) | 0;
    player.deltaviewheight = (VIEWHEIGHT - player.viewheight) >> 3;
  }

  mo.z = (mo.z + mo.momz) | 0;

  if (mo.z <= mo.floorz) {
    // Hit the floor.
    if (mo.momz < 0) {
      // Squat down: dip the view for a moment after landing hard.
      if (player && mo.momz < -GRAVITY * 8) player.deltaviewheight = mo.momz >> 3;
      mo.momz = 0;
    }
    mo.z = mo.floorz;
  } else if (mo.momz === 0) {
    mo.momz = -GRAVITY * 2;
  } else {
    mo.momz = (mo.momz - GRAVITY) | 0;
  }

  if (mo.z + mo.height > mo.ceilingz) {
    // Hit the ceiling.
    if (mo.momz > 0) mo.momz = 0;
    mo.z = (mo.ceilingz - mo.height) | 0;
  }
}
