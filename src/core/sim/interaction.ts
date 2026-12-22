// Things getting hurt and dying. Our slice of p_inter.c (P_DamageMobj,
// P_KillMobj): only what a crusher needs, a hit with no attacker.
//
// Not built yet: the attacker and what it hit with (the push away from a
// blast, a monster turning on whoever hurt it: Lesson 46), the player's
// armour, god mode, half damage on the easiest skill and dying (Lesson 47),
// the kill tally (Lesson 52). Pickups arrive here in Lesson 40.
import { mobjinfo, mobjType, S_NULL } from './info';
import type { Mobj } from './Mobj';
import { setMobjState } from './mobjState';
import { MF_CORPSE, MF_DROPOFF, MF_DROPPED, MF_FLOAT, MF_JUSTHIT, MF_NOGRAVITY, MF_SHOOTABLE, MF_SKULLFLY } from './mobjFlags';
import { ONFLOORZ, spawnMobj, type World } from './spawn';

/** What hurting a thing needs from the world: dice to roll, and somewhere to drop a dead monster's gun. */
export type DamageWorld = Pick<World, 'level' | 'rng' | 'thinkers'>;

/**
 * `target` takes `damage` with nobody to blame (a crusher, Lesson 39c's
 * slime). Our `P_DamageMobj(target, NULL, NULL, damage)` (p_inter.c), the
 * parts that don't need an attacker or a player:
 *
 * - only shootable, living things can be hurt;
 * - a charging lost soul stops dead;
 * - health goes down by `damage`; at 0 or less the thing dies (`killMobj`);
 * - otherwise P_Random decides whether it flinches: a roll under its
 *   `painchance` (out of 256) sends it to its pain state.
 *
 * The pain roll happens on every hit that doesn't kill, so it has to be
 * here even before monsters fight back: skipping it would shift every
 * later P_Random, and demos (Lesson 57) would drift.
 */
export function damageMobj(world: DamageWorld, target: Mobj, damage: number): void {
  if (!(target.flags & MF_SHOOTABLE)) return; // shouldn't happen...
  if (target.health <= 0) return;
  if (target.flags & MF_SKULLFLY) {
    target.momx = target.momy = target.momz = 0;
  }

  target.health -= damage;
  if (target.health <= 0) {
    killMobj(world, target);
    return;
  }

  if (world.rng.pRandom() < target.info.painchance && !(target.flags & MF_SKULLFLY)) {
    target.flags |= MF_JUSTHIT; // fight back!
    setMobjState(target, target.info.painstate);
  }
}

/** What a dead monster leaves behind (`P_KillMobj`'s drop list): the gun-toting humans drop their gun or ammo. */
const DROPS: Readonly<Record<string, string>> = {
  MT_WOLFSS: 'MT_CLIP',
  MT_POSSESSED: 'MT_CLIP',
  MT_SHOTGUY: 'MT_SHOTGUN',
  MT_CHAINGUY: 'MT_CHAINGUN',
};

/**
 * `target` dies: our `P_KillMobj` (p_inter.c) with no killer.
 *
 * It stops being shootable or flying, falls (unless it's a lost soul, which
 * stays in the air), becomes a corpse a quarter of its height (so the living
 * can walk over it), and goes to its death state: the gibbed one
 * (`xdeathstate`) if it was hit so hard its health is below minus its
 * starting health. P_Random then takes 0–3 tics off the first death frame,
 * so a row of monsters killed together don't fall in lockstep. Last, a
 * zombie drops its weapon, marked MF_DROPPED (a crusher deletes those).
 */
export function killMobj(world: DamageWorld, target: Mobj): void {
  target.flags &= ~(MF_SHOOTABLE | MF_FLOAT | MF_SKULLFLY);
  if (target.info.name !== 'MT_SKULL') target.flags &= ~MF_NOGRAVITY;
  target.flags |= MF_CORPSE | MF_DROPOFF;
  target.height >>= 2;

  if (target.health < -target.info.spawnhealth && target.info.xdeathstate !== S_NULL) {
    setMobjState(target, target.info.xdeathstate);
  } else {
    setMobjState(target, target.info.deathstate);
  }
  target.tics -= world.rng.pRandom() & 3;
  if (target.tics < 1) target.tics = 1;

  // Drop stuff. This determines the kind of object spawned during the death frame of a thing.
  const item = DROPS[target.info.name];
  if (!item) return;
  const mo = spawnMobj(world, target.x, target.y, ONFLOORZ, mobjinfo[mobjType(item)]!);
  mo.flags |= MF_DROPPED; // special versions of items
}
