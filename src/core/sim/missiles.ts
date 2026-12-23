// Missiles: projectiles that fly through the level as mobjs and burst on
// whatever stops them. Our missile slice of p_mobj.c (P_ExplodeMissile,
// P_CheckMissileSpawn, P_SpawnMissile, P_SpawnPlayerMissile). The flying itself is ordinary
// movement (mobjMove.ts); what a missile does when it bumps into a thing or
// a line is in map.ts's checks.
import { startSound } from '../audio/sounds';
import { toFineIndex } from '../math/angle';
import { FixedMul, FRACUNIT } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { finecosine, finesine } from '../math/tables';
import { aimLineAttack } from './attack';
import { flyingSpeed } from './fast';
import type { MobjInfo } from './info';
import { approxDistance, tryMove } from './map';
import type { Mobj, MobjWorld } from './Mobj';
import { MF_MISSILE, MF_SHADOW } from './mobjFlags';
import { setMobjState } from './mobjState';
import { spawnMobj } from './spawn';

/**
 * A missile has hit something: it stops dead, goes to its death state (the
 * fireball), 0–3 tics short so a volley doesn't burst in lockstep, and is
 * no longer a missile, so nothing it touches from now on is hit again. Our
 * `P_ExplodeMissile` (p_mobj.c).
 * With its death sound: the bang.
 */
export function explodeMissile(mo: Mobj): void {
  mo.momx = mo.momy = mo.momz = 0;
  setMobjState(mo, mo.info.deathstate);
  mo.tics -= mo.world.rng.pRandom() & 3;
  if (mo.tics < 1) mo.tics = 1;
  mo.flags &= ~MF_MISSILE;
  if (mo.info.deathsound) startSound(mo.world, mo, mo.info.deathsound);
}

/**
 * A missile just out of the launcher: 0–3 tics off its first frame, then
 * moved half its momentum on, so it starts clear of the shooter's body. If
 * even that move is blocked (fired point-blank into a wall or a monster),
 * it explodes there and then. Our `P_CheckMissileSpawn` (p_mobj.c).
 *
 * VANILLA QUIRK: the half step is written straight into x, y and z, and
 * the move is then "tried" to where the missile already is. A blocked
 * missile stays moved, its box poking into the wall it hit.
 */
export function checkMissileSpawn(th: Mobj): void {
  th.tics -= th.world.rng.pRandom() & 3;
  if (th.tics < 1) th.tics = 1;

  // Move a little forward so an angle can be computed if it immediately explodes.
  th.x = (th.x + (th.momx >> 1)) | 0;
  th.y = (th.y + (th.momy >> 1)) | 0;
  th.z = (th.z + (th.momz >> 1)) | 0;
  if (!tryMove(th.level, th, th.x, th.y)) explodeMissile(th);
}

/**
 * A monster throws a missile of type `info` at `dest`. Our
 * `P_SpawnMissile` (p_mobj.c). Returns the missile (which may already have
 * burst, if thrown point-blank into a wall).
 *
 * It starts 32 units above the thrower's feet, blamed on it (`target`),
 * aimed at where `dest` stands now (not where the thrower faces: no
 * leading, so a sidestep dodges it). Against a shadowy target (MF_SHADOW)
 * the aim is off by `(P_Random − P_Random) << 20`. It flies at its type's
 * `speed`, and climbs or drops so as to arrive level with `dest`'s feet:
 * the height gap shared over the flight time in whole tics (distance /
 * speed, at least 1), divided as C divides, towards 0. Then the half
 * step out (`checkMissileSpawn`).
 *
 * VANILLA QUIRK: `(P_Random() - P_Random())`, the left roll first.
 *
 * Its type's `seesound` is its launch sound.
 */
export function spawnMissile(world: MobjWorld, source: Mobj, dest: Mobj, info: MobjInfo): Mobj {
  const th = spawnMobj(world, source.x, source.y, (source.z + 4 * 8 * FRACUNIT) | 0, info);
  if (info.seesound) startSound(world, th, info.seesound);
  th.target = source; // where it came from
  let an = pointToAngle2(source.x, source.y, dest.x, dest.y);
  // Fuzzy player.
  if (dest.flags & MF_SHADOW) {
    const left = world.rng.pRandom();
    an = (an + ((left - world.rng.pRandom()) << 20)) >>> 0;
  }
  th.angle = an;
  const speed = flyingSpeed(world, info);
  const fine = toFineIndex(an);
  th.momx = FixedMul(speed, finecosine[fine]!);
  th.momy = FixedMul(speed, finesine[fine]!);

  let dist = approxDistance((dest.x - source.x) | 0, (dest.y - source.y) | 0);
  dist = Math.trunc(dist / speed);
  if (dist < 1) dist = 1;
  th.momz = Math.trunc(((dest.z - source.z) | 0) / dist);

  checkMissileSpawn(th);
  return th;
}

/** How far a launcher's autoaim looks (p_mobj.c's `16*64*FRACUNIT`): 1024 units, as a gun's does. */
const MISSILE_AIMRANGE = 16 * 64 * FRACUNIT;

/** The autoaim's side tries (`1<<26`): 1/64 of a turn, 5.625°. */
const AIM_NUDGE = 1 << 26;

/**
 * Fires a missile of type `info` from `source` (a player's body). Our
 * `P_SpawnPlayerMissile` (p_mobj.c).
 *
 * Autoaim looks straight ahead, then 5.6° left, then 5.6° right, like a
 * gun's (`bulletSlope`), but the missile flies along whichever angle found
 * a target, not along the way you face. With no target, it flies straight
 * ahead and level. It starts 32 units above the shooter's feet, moving at
 * its type's `speed` along that angle and slope, blamed on `source`
 * (`target`), and steps half a move out (`checkMissileSpawn`).
 */
export function spawnPlayerMissile(world: MobjWorld, source: Mobj, info: MobjInfo): Mobj {
  // See which target is to be aimed at.
  let an = source.angle;
  let aim = aimLineAttack(world.level, source, an, MISSILE_AIMRANGE);
  if (!aim.linetarget) {
    an = (an + AIM_NUDGE) >>> 0;
    aim = aimLineAttack(world.level, source, an, MISSILE_AIMRANGE);
    if (!aim.linetarget) {
      an = (an - 2 * AIM_NUDGE) >>> 0;
      aim = aimLineAttack(world.level, source, an, MISSILE_AIMRANGE);
    }
    if (!aim.linetarget) an = source.angle; // (and the slope is 0: no target)
  }

  const th = spawnMobj(world, source.x, source.y, (source.z + 4 * 8 * FRACUNIT) | 0, info);
  if (info.seesound) startSound(world, th, info.seesound);
  th.target = source;
  th.angle = an;
  const fine = toFineIndex(an);
  th.momx = FixedMul(info.speed, finecosine[fine]!);
  th.momy = FixedMul(info.speed, finesine[fine]!);
  th.momz = FixedMul(info.speed, aim.slope);
  checkMissileSpawn(th);
  return th;
}
