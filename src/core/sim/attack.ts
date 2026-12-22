// Hitscan: shots that land the moment they're fired, by tracing a line.
// Our "LINE ATTACK" slice of p_map.c (P_AimLineAttack, PTR_AimTraverse,
// P_LineAttack, PTR_ShootTraverse) and the puffs and blood it leaves
// (P_SpawnPuff, P_SpawnBlood, p_mobj.c). Every trace is a `pathTraverse`
// (Lesson 41) from the shooter's centre.
import type { Level } from '../map/Level';
import { ML_TWOSIDED } from '../map/types';
import { toFineIndex } from '../math/angle';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { finecosine, finesine } from '../math/tables';
import { SKYFLATNAME } from '../render/sky';
import { mobjinfo, mobjType, stateNum } from './info';
import { lineOpening } from './map';
import type { Mobj } from './Mobj';
import { damageMobj } from './interaction';
import { MF_NOBLOOD, MF_SHOOTABLE } from './mobjFlags';
import { setMobjState } from './mobjState';
import { type Intercept, pathTraverse, PT_ADDLINES, PT_ADDTHINGS } from './pathTraverse';
import { spawnMobj, type World } from './spawn';

/** What a shot needs of the world: the level to trace through, dice, and the thinker list for its puffs. */
export type AttackWorld = Pick<World, 'level' | 'rng' | 'thinkers'>;

/** How far a hitscan shot reaches (p_local.h): 2048 units. */
export const MISSILERANGE = 32 * 64 * FRACUNIT;
/** How far a punch (and a monster's bite) reaches (p_local.h): 64 units. */
export const MELEERANGE = 64 * FRACUNIT;

/** The widest autoaim looks up or down (p_map.c's `100*FRACUNIT/160`): the 320×200 screen's half-height over its projection distance, about ±32°. */
const AIM_SLOPE = ((100 * FRACUNIT) / 160) | 0;

/** What autoaim found: the slope to shoot along (0 if nothing), and at whom. */
export interface Aim {
  /** Height change per unit of distance, fixed: vanilla's `aimslope` (or 0). */
  slope: number;
  /** The shootable thing aimed at, or null: vanilla's `linetarget` global. */
  linetarget: Mobj | null;
}

/** The height a shot leaves from: 8 units above the middle of the shooter (`shootz`). */
const shootZ = (t1: Mobj): number => (t1.z + (t1.height >> 1) + 8 * FRACUNIT) | 0;

/**
 * The end of a shot from `t1` heading `angle` (BAM) for `distance` (fixed).
 * VANILLA QUIRK: the distance is cut to whole units first, and the multiply
 * wraps like a C int.
 */
function traceEnd(t1: Mobj, angle: number, distance: number): [x: number, y: number] {
  const an = toFineIndex(angle);
  return [
    (t1.x + Math.imul(distance >> FRACBITS, finecosine[an]!)) | 0,
    (t1.y + Math.imul(distance >> FRACBITS, finesine[an]!)) | 0,
  ];
}

/**
 * Looks along `angle` from `t1`, up to `distance` away, for something to
 * shoot, and finds the slope that hits it. Our `P_AimLineAttack` (p_map.c).
 *
 * The aim starts as a window from AIM_SLOPE below to AIM_SLOPE above, and
 * each two-sided line on the way narrows it (`PTR_AimTraverse`): a floor
 * step raises its bottom to the step's top, a ceiling step lowers its top.
 * A one-sided wall, a shut door or a window narrowed to nothing ends the
 * search. The first shootable thing (not `t1`) that pokes into the window
 * is the target: its top and bottom are clipped to the window, and the
 * shot aims halfway between.
 */
export function aimLineAttack(level: Pick<Level, 'blockmap' | 'blocklinks' | 'lines' | 'validcount'>, t1: Mobj, angle: number, distance: number): Aim {
  const [x2, y2] = traceEnd(t1, angle, distance);
  const shootz = shootZ(t1);
  let topslope = AIM_SLOPE;
  let bottomslope = -AIM_SLOPE;
  const aim: Aim = { slope: 0, linetarget: null };

  const aimTraverse = (ic: Intercept): boolean => {
    const dist = FixedMul(distance, ic.frac);
    if ('line' in ic) {
      const li = ic.line;
      if (!(li.flags & ML_TWOSIDED)) return false; // stop
      // Crosses a two-sided line. A two-sided line will restrict the
      // possible target ranges.
      const open = lineOpening(li);
      if (!open || open.openbottom >= open.opentop) return false; // stop
      const back = li.backsector!;
      if (li.frontsector.floorheight !== back.floorheight) {
        const slope = FixedDiv((open.openbottom - shootz) | 0, dist);
        if (slope > bottomslope) bottomslope = slope;
      }
      if (li.frontsector.ceilingheight !== back.ceilingheight) {
        const slope = FixedDiv((open.opentop - shootz) | 0, dist);
        if (slope < topslope) topslope = slope;
      }
      return topslope > bottomslope; // shot continues while the window is open
    }

    // Shoot a thing.
    const th = ic.thing;
    if (th === t1) return true; // can't shoot self
    if (!(th.flags & MF_SHOOTABLE)) return true; // corpse or something

    // Check angles to see if the thing can be aimed at.
    let thingtopslope = FixedDiv((th.z + th.height - shootz) | 0, dist);
    if (thingtopslope < bottomslope) return true; // shot over the thing
    let thingbottomslope = FixedDiv((th.z - shootz) | 0, dist);
    if (thingbottomslope > topslope) return true; // shot under the thing

    // This thing can be hit!
    if (thingtopslope > topslope) thingtopslope = topslope;
    if (thingbottomslope < bottomslope) thingbottomslope = bottomslope;
    aim.slope = ((thingtopslope + thingbottomslope) / 2) | 0; // C's int division: towards 0
    aim.linetarget = th;
    return false; // don't go any farther
  };

  pathTraverse(level, t1.x, t1.y, x2, y2, PT_ADDLINES | PT_ADDTHINGS, aimTraverse);
  if (!aim.linetarget) aim.slope = 0;
  return aim;
}

const MT_PUFF = mobjinfo[mobjType('MT_PUFF')]!;
const MT_BLOOD = mobjinfo[mobjType('MT_BLOOD')]!;
const S_PUFF3 = stateNum('S_PUFF3');
const S_BLOOD2 = stateNum('S_BLOOD2');
const S_BLOOD3 = stateNum('S_BLOOD3');

/**
 * The jitter a puff or a splash of blood gets: up to ±255/64 units up or
 * down, from two P_Random rolls. VANILLA QUIRK: C leaves the order of the
 * two calls in `P_Random() - P_Random()` to the compiler; the left one first
 * is the order the released game runs (and demos need).
 */
function jitter(world: Pick<World, 'rng'>): number {
  const first = world.rng.pRandom();
  return (first - world.rng.pRandom()) << 10;
}

/**
 * A bullet puff at (x, y, z), fixed: smoke that rises 1 unit a tic and
 * fades over its four frames. Our `P_SpawnPuff` (p_mobj.c). Four P_Random
 * rolls: two for the height's jitter, `spawnMobj`'s own, and 0–3 tics off
 * the first frame so a shotgun blast's puffs don't animate in lockstep.
 *
 * `attackrange` is the shot's reach (vanilla reads it from a global): a
 * punch's puff (MELEERANGE) starts at its third frame, so it doesn't flash.
 */
export function spawnPuff(world: AttackWorld, x: number, y: number, z: number, attackrange: number): Mobj {
  z = (z + jitter(world)) | 0;
  const th = spawnMobj(world, x, y, z, MT_PUFF);
  th.momz = FRACUNIT;
  th.tics -= world.rng.pRandom() & 3;
  if (th.tics < 1) th.tics = 1;
  // Don't make punches spark on the wall.
  if (attackrange === MELEERANGE) setMobjState(th, S_PUFF3);
  return th;
}

/**
 * A splash of blood at (x, y, z), fixed, from a hit of `damage`: thrown up
 * at 2 units a tic, then falling (MT_BLOOD has gravity). Our `P_SpawnBlood`
 * (p_mobj.c). The same four P_Random rolls as a puff. A small hit starts
 * further into the animation, so it looks smaller: 9–12 skips the first
 * frame, under 9 the first two.
 */
export function spawnBlood(world: AttackWorld, x: number, y: number, z: number, damage: number): Mobj {
  z = (z + jitter(world)) | 0;
  const th = spawnMobj(world, x, y, z, MT_BLOOD);
  th.momz = FRACUNIT * 2;
  th.tics -= world.rng.pRandom() & 3;
  if (th.tics < 1) th.tics = 1;
  if (damage <= 12 && damage >= 9) setMobjState(th, S_BLOOD2);
  else if (damage < 9) setMobjState(th, S_BLOOD3);
  return th;
}

/**
 * Fires a hitscan shot from `t1` heading `angle` (BAM), `distance` far, along
 * `slope` (usually from `aimLineAttack`), for `damage`. Our `P_LineAttack`
 * (p_map.c), with `PTR_ShootTraverse` as the trace's callback.
 *
 * The shot stops at the first of:
 * - a one-sided wall;
 * - a two-sided line whose floor step reaches above the shot, or whose
 *   ceiling step comes down below it, there: it puffs 4 units in front of
 *   the wall, unless it went into the sky (above a sky ceiling, or into the
 *   upper wall between two skies);
 * - a shootable thing (not `t1`) whose height spans the shot where it's
 *   crossed: blood 10 units in front of it (a puff if it's MF_NOBLOOD),
 *   and `damage`, blamed on `t1` (`damageMobj`). 0 damage only marks it.
 *
 * Not built: lines a shot triggers (`P_ShootSpecialLine`: gun-activated
 * doors, lifts and floors, Lesson 43).
 */
export function lineAttack(world: AttackWorld, t1: Mobj, angle: number, distance: number, slope: number, damage: number): void {
  const [x2, y2] = traceEnd(t1, angle, distance);
  const shootz = shootZ(t1);
  const aimslope = slope;

  const shootTraverse = (ic: Intercept, trace: Readonly<{ x: number; y: number; dx: number; dy: number }>): boolean => {
    if (!('line' in ic)) {
      // Shoot a thing.
      const th = ic.thing;
      if (th === t1) return true; // can't shoot self
      if (!(th.flags & MF_SHOOTABLE)) return true; // corpse or something

      // Check angles to see if the thing can be aimed at.
      const dist = FixedMul(distance, ic.frac);
      const thingtopslope = FixedDiv((th.z + th.height - shootz) | 0, dist);
      if (thingtopslope < aimslope) return true; // shot over the thing
      const thingbottomslope = FixedDiv((th.z - shootz) | 0, dist);
      if (thingbottomslope > aimslope) return true; // shot under the thing

      // Hit thing: position a bit closer, 10 units before it.
      const frac = (ic.frac - FixedDiv(10 * FRACUNIT, distance)) | 0;
      const x = (trace.x + FixedMul(trace.dx, frac)) | 0;
      const y = (trace.y + FixedMul(trace.dy, frac)) | 0;
      const z = (shootz + FixedMul(aimslope, FixedMul(frac, distance))) | 0;

      // Spawn bullet puffs or blood spots, depending on target type.
      if (th.flags & MF_NOBLOOD) spawnPuff(world, x, y, z, distance);
      else spawnBlood(world, x, y, z, damage);
      if (damage) damageMobj(world, th, damage, t1, t1);
      return false; // don't go any farther
    }
    const li = ic.line;

    // Does the shot get through this line?
    let hit = !(li.flags & ML_TWOSIDED);
    if (!hit) {
      // Crosses a two-sided line.
      const open = lineOpening(li);
      const back = li.backsector!;
      const dist = FixedMul(distance, ic.frac);
      if (!open) hit = true;
      else {
        if (li.frontsector.floorheight !== back.floorheight && FixedDiv((open.openbottom - shootz) | 0, dist) > aimslope) hit = true;
        if (li.frontsector.ceilingheight !== back.ceilingheight && FixedDiv((open.opentop - shootz) | 0, dist) < aimslope) hit = true;
      }
      if (!hit) return true; // shot continues
    }

    // Hit a line: position a bit closer, 4 units before it.
    const frac = (ic.frac - FixedDiv(4 * FRACUNIT, distance)) | 0;
    const x = (trace.x + FixedMul(trace.dx, frac)) | 0;
    const y = (trace.y + FixedMul(trace.dy, frac)) | 0;
    const z = (shootz + FixedMul(aimslope, FixedMul(frac, distance))) | 0;

    if (li.frontsector.ceilingpic === SKYFLATNAME) {
      // Don't shoot the sky!
      if (z > li.frontsector.ceilingheight) return false;
      // It's a sky hack wall.
      if (li.backsector && li.backsector.ceilingpic === SKYFLATNAME) return false;
    }

    // Spawn bullet puffs.
    spawnPuff(world, x, y, z, distance);
    return false; // don't go any farther
  };

  pathTraverse(world.level, t1.x, t1.y, x2, y2, PT_ADDLINES | PT_ADDTHINGS, shootTraverse);
}
