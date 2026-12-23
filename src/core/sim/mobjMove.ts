// Moving map objects: momentum, friction, gravity, landing. Our slice of
// p_mobj.c (P_XYMovement, P_ZMovement, P_MobjThinker). The same code moves
// the player's body and every other mobj; where they differ, it asks
// `mo.player`.
import { startSound } from '../audio/sounds';
import { sk_nightmare } from '../game/skill';
import { FixedMul, FRACUNIT } from '../math/fixed';
import { S_PLAY, S_PLAY_RUN1, states } from './info';
import { SKYFLATNAME } from '../render/sky';
import { approxDistance, attemptMove, type Moving, slideMove } from './map';
import { explodeMissile } from './missiles';
import type { Mobj } from './Mobj';
import { MF_CORPSE, MF_COUNTKILL, MF_FLOAT, MF_INFLOAT, MF_MISSILE, MF_NOCLIP, MF_NOGRAVITY, MF_SKULLFLY } from './mobjFlags';
import { removeMobj, setMobjState } from './mobjState';
import { VIEWHEIGHT } from './player';
import { nightmareRespawn } from './spawn';

/** Momentum cap on each axis (p_local.h): 30 map units per tic. */
export const MAXMOVE = 30 * FRACUNIT;
/** Momentum kept per tic on the ground (p_local.h): 0xe800 / 0x10000 = 0.90625. */
export const FRICTION = 0xe800;
/** Below this on both axes, with no move keys held, a thing stops dead (p_mobj.c). */
export const STOPSPEED = 0x1000;
/** How much faster a falling thing falls each tic (p_local.h): 1 map unit per tic, per tic. */
export const GRAVITY = FRACUNIT;
/** How far a floating monster rises or sinks a tic (p_local.h): 4 units. */
export const FLOATSPEED = FRACUNIT * 4;
/** How long a body lies on nightmare before it may come back (p_mobj.c): 12 seconds. */
export const RESPAWN_WAIT = 12 * 35;

/**
 * One tic for any mobj: our `P_MobjThinker` (p_mobj.c), what its `think()`
 * runs. Moves it sideways if it has momentum, then up or down if it's off
 * its floor or has vertical momentum, then counts down its state's tics,
 * moving to the next state when they run out (which may remove it). A
 * move that removed the thing (a missile into the sky) ends its tic there.
 *
 * A charging lost soul (MF_SKULLFLY) goes through `xyMovement` even with no
 * momentum: that's how it notices it has been stopped.
 *
 * On nightmare, a dead monster lying in its last frame (a state that lasts
 * forever) counts tics in `movecount`. From RESPAWN_WAIT on, every 32nd tic
 * of the level it rolls P_Random, and on 0–4 comes back (`nightmareRespawn`):
 * about 47 seconds more, on average.
 *
 * VANILLA QUIRK: `movecount` still holds what was left of its last walk, so
 * the wait is up to 15 tics short of 12 seconds.
 */
export function mobjThinker(mo: Mobj): void {
  if (mo.momx || mo.momy || mo.flags & MF_SKULLFLY) {
    xyMovement(mo.level, mo);
    if (mo.removed) return; // mobj was removed
  }
  if (mo.z !== mo.floorz || mo.momz) {
    zMovement(mo);
    if (mo.removed) return;
  }

  // Cycle through states: -1 means this one lasts forever.
  if (mo.tics !== -1) {
    mo.tics--;
    if (!mo.tics) setMobjState(mo, states[mo.state]!.nextstate);
  } else if (mo.flags & MF_COUNTKILL && mo.world?.skill === sk_nightmare) {
    // Check for nightmare respawn.
    mo.movecount++;
    if (mo.movecount < RESPAWN_WAIT) return;
    if (mo.world.leveltime & 31) return;
    if (mo.world.rng.pRandom() > 4) return;
    nightmareRespawn(mo);
  }
}

/**
 * Moves `mo` by its momentum, unless a wall is in the way, then applies
 * friction. Our `P_XYMovement` (p_mobj.c).
 *
 * Each step goes through `tryMove`, which refiles the thing in its new
 * sector's and block's lists. When a step is blocked, a player slides along
 * the wall (`slideMove`); a missile explodes (`explodeMissile`), unless
 * it hit the wall under a sky, where it vanishes (the sky hack); anything
 * else stops dead. Missiles and charging lost souls never feel friction.
 *
 * A charging lost soul with no momentum has slammed into a wall (or been
 * shot) last tic: the charge ends, and it goes back to its idle state.
 *
 * Not built yet: corpses sliding off ledges
 * (MF_CORPSE) and the no-momentum cheat.
 *
 * When friction stops a player, their body goes from running back to
 * standing (`S_PLAY`).
 */
export function xyMovement(level: Moving, mo: Mobj): void {
  if (!mo.momx && !mo.momy) {
    if (mo.flags & MF_SKULLFLY) {
      // The skull slammed into something.
      mo.flags &= ~MF_SKULLFLY;
      mo.momx = mo.momy = mo.momz = 0;
      setMobjState(mo, mo.info.spawnstate);
    }
    return;
  }

  mo.momx = clamp(mo.momx, MAXMOVE);
  mo.momy = clamp(mo.momy, MAXMOVE);

  let xmove = mo.momx;
  let ymove = mo.momy;
  do {
    // Big moves go in two halves, so a step is never wider than the body
    // and can't hop over a thin wall.
    // VANILLA QUIRK: only positive moves are tested, and the first half uses
    // C's `/ 2` (rounds toward zero) while the second uses `>> 1` (rounds
    // down). An odd positive move over MAXMOVE/2 comes up 1/65536 short.
    let ptryx: number;
    let ptryy: number;
    if (xmove > MAXMOVE / 2 || ymove > MAXMOVE / 2) {
      ptryx = (mo.x + ((xmove / 2) | 0)) | 0;
      ptryy = (mo.y + ((ymove / 2) | 0)) | 0;
      xmove >>= 1;
      ymove >>= 1;
    } else {
      ptryx = (mo.x + xmove) | 0;
      ptryy = (mo.y + ymove) | 0;
      xmove = ymove = 0;
    }

    const move = attemptMove(level, mo, ptryx, ptryy);
    if (!move.moved) {
      if (mo.player) {
        // VANILLA QUIRK: the slide works from the full momentum, even when
        // it was only the second half that was blocked. And the loop then
        // carries on with any half still to go, in the old direction, from
        // wherever the slide left the player.
        slideMove(level, mo);
      } else if (mo.flags & MF_MISSILE) {
        // Explode a missile.
        const { ceilingline } = move;
        if (ceilingline?.backsector?.ceilingpic === SKYFLATNAME) {
          // Hack to prevent missiles exploding against the sky. Does not
          // handle sky floors. VANILLA QUIRK: only the line's back sector
          // is asked, so a low sky on its front side still gets a burst.
          removeMobj(mo);
          return;
        }
        // VANILLA QUIRK: the loop still tries any half to go, now as a
        // plain thing: an explosion can drift on past what it hit.
        explodeMissile(mo);
      } else {
        // Not a player: stop. (The loop still tries any half to go, from here.)
        mo.momx = mo.momy = 0;
      }
    }
  } while (xmove || ymove);

  // No friction for missiles or charging lost souls ever.
  if (mo.flags & (MF_MISSILE | MF_SKULLFLY)) return;
  // Friction, on the ground only: in the air you keep your speed.
  if (mo.z > mo.floorz) return;
  // Do not stop sliding if halfway off a step with some momentum: a body
  // held up by a ledge its centre is past goes on until it drops.
  if (
    mo.flags & MF_CORPSE &&
    (mo.momx > FRACUNIT / 4 || mo.momx < -FRACUNIT / 4 || mo.momy > FRACUNIT / 4 || mo.momy < -FRACUNIT / 4) &&
    mo.floorz !== mo.subsector.sector.floorheight
  ) {
    return;
  }
  const cmd = mo.player?.cmd;
  if (
    mo.momx > -STOPSPEED &&
    mo.momx < STOPSPEED &&
    mo.momy > -STOPSPEED &&
    mo.momy < STOPSPEED &&
    (!cmd || (cmd.forwardmove === 0 && cmd.sidemove === 0))
  ) {
    // A player in one of the four running frames stops running.
    if (mo.player && mo.state - S_PLAY_RUN1 >= 0 && mo.state - S_PLAY_RUN1 < 4) setMobjState(mo, S_PLAY);
    mo.momx = 0;
    mo.momy = 0;
  } else {
    mo.momx = FixedMul(mo.momx, FRICTION);
    mo.momy = FixedMul(mo.momy, FRICTION);
  }
}

const clamp = (v: number, max: number): number => (v > max ? max : v < -max ? -max : v);

/**
 * One tic of vertical movement for `mo`. Our `P_ZMovement` (p_mobj.c). It
 * runs only when the thing is off its floor or moving up or down. If it's a
 * player's body, `mo.player`'s eyes take part.
 *
 * In order:
 * 1. A player whose floor is now above their feet has just stepped up: the
 *    eyes drop by the step (so on screen nothing jumps) and get a push back
 *    up, an eighth of the way a tic, eased by `calcHeight`.
 * 2. Move by `momz`.
 * 3. On or below the floor: land. A player landing faster than 8 units a tic
 *    squats (the eyes dip) and grunts. Above it: gravity, −2 on the first tic of a fall
 *    and one more each tic after, unless MF_NOGRAVITY.
 * 4. Head through the ceiling: put it back under, and stop rising.
 *
 * A missile that reaches the floor or the ceiling explodes there.
 *
 * A floating monster (MF_FLOAT) with a target drifts FLOATSPEED a tic
 * towards the target's height, once it's closer across the map than
 * three times the height between them, so a cacodemon comes down to meet
 * you as it closes in.
 *
 * A charging lost soul (MF_SKULLFLY) bounces off the floor: its `momz` turns
 * round. VANILLA QUIRK: the ceiling's bounce comes after `momz` is zeroed, so
 * it does nothing and the skull just skims along. (Doom II's 1.9 program had
 * the floor's in that useless order too; we follow the released source.)
 */
export function zMovement(mo: Mobj): void {
  const { player } = mo;
  // Smooth step up.
  if (player && mo.z < mo.floorz) {
    player.viewheight = (player.viewheight - (mo.floorz - mo.z)) | 0;
    player.deltaviewheight = (VIEWHEIGHT - player.viewheight) >> 3;
  }

  mo.z = (mo.z + mo.momz) | 0;

  if (mo.flags & MF_FLOAT && mo.target) {
    // Float down towards target if too close: (and up), unless it's busy
    // clearing a step. VANILLA QUIRK: it aims its own feet at the target's
    // feet plus half its *own* height.
    if (!(mo.flags & MF_SKULLFLY) && !(mo.flags & MF_INFLOAT)) {
      const dist = approxDistance((mo.x - mo.target.x) | 0, (mo.y - mo.target.y) | 0);
      const delta = (mo.target.z + (mo.height >> 1) - mo.z) | 0;
      if (delta < 0 && dist < -Math.imul(delta, 3)) mo.z = (mo.z - FLOATSPEED) | 0;
      else if (delta > 0 && dist < Math.imul(delta, 3)) mo.z = (mo.z + FLOATSPEED) | 0;
    }
  }

  if (mo.z <= mo.floorz) {
    // Hit the floor.
    if (mo.flags & MF_SKULLFLY) mo.momz = -mo.momz | 0; // the skull slammed into something
    if (mo.momz < 0) {
      // Squat down: dip the view for a moment after landing hard.
      if (player && mo.momz < -GRAVITY * 8) {
        player.deltaviewheight = mo.momz >> 3;
        startSound(mo.world, mo, 'oof');
      }
      mo.momz = 0;
    }
    mo.z = mo.floorz;
    if (mo.flags & MF_MISSILE && !(mo.flags & MF_NOCLIP)) {
      explodeMissile(mo);
      return;
    }
  } else if (!(mo.flags & MF_NOGRAVITY)) {
    // Things that hang or float (lamps from the ceiling, bullet puffs) keep their own momz.
    if (mo.momz === 0) mo.momz = -GRAVITY * 2;
    else mo.momz = (mo.momz - GRAVITY) | 0;
  }

  if (mo.z + mo.height > mo.ceilingz) {
    // Hit the ceiling.
    if (mo.momz > 0) mo.momz = 0;
    mo.z = (mo.ceilingz - mo.height) | 0;
    if (mo.flags & MF_MISSILE && !(mo.flags & MF_NOCLIP)) explodeMissile(mo);
  }
}
