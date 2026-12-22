// Things touching, getting hurt and dying. Our slice of p_inter.c:
// picking up health and armour (P_TouchSpecialThing, P_GiveBody,
// P_GiveArmor), and what a crusher or slime needs of P_DamageMobj and
// P_KillMobj, a hit with no attacker.
//
// Not built yet: ammo, weapons and power-ups (Lesson 40b), keys (Lesson
// 40c); the attacker and what it hit with (the push away from a blast, a
// monster turning on whoever hurt it: Lesson 46), the player's armour
// soaking up damage, god mode, half damage on the easiest skill and dying
// (Lesson 47), the kill tally (Lesson 52).
import { FRACUNIT } from '../math/fixed';
import { mobjinfo, mobjType, S_NULL, sprnames } from './info';
import type { Mobj } from './Mobj';
import { removeMobj, setMobjState } from './mobjState';
import { MF_CORPSE, MF_COUNTITEM, MF_DROPOFF, MF_DROPPED, MF_FLOAT, MF_JUSTHIT, MF_NOGRAVITY, MF_SHOOTABLE, MF_SKULLFLY } from './mobjFlags';
import { MAXHEALTH, type Player } from './player';
import { ONFLOORZ, spawnMobj, type World } from './spawn';

/** How much each pickup adds to the gold flash (`bonuscount`), in tics (p_inter.c). */
export const BONUSADD = 6;

/**
 * Heals `player` by `num`, but not past MAXHEALTH (100); false, and no
 * change, if they're already at 100 or more. Our `P_GiveBody` (p_inter.c):
 * stimpacks and medikits. Health bonuses and soulspheres go past 100 and
 * don't use it.
 */
export function giveBody(player: Player, num: number): boolean {
  if (player.health >= MAXHEALTH) return false;
  player.health += num;
  if (player.health > MAXHEALTH) player.health = MAXHEALTH;
  player.mo.health = player.health;
  return true;
}

/**
 * Puts `player` in armour of type `armortype` (1 green, 2 blue) worth
 * 100 × the type in points; false, and no change, if they already have that
 * many points or more. Our `P_GiveArmor` (p_inter.c). Only the points are
 * compared, not the type: green armour is refused over 100 points of blue,
 * but taken over 99 of it, which swaps blue for green.
 */
export function giveArmor(player: Player, armortype: number): boolean {
  const hits = armortype * 100;
  if (player.armorpoints >= hits) return false; // don't pick up
  player.armortype = armortype;
  player.armorpoints = hits;
  return true;
}

/** The pickups lessons 40b and 40c will handle, by sprite: until then, touching them does nothing. */
const NOT_BUILT = new Set([
  // Keys (Lesson 40c).
  ...['BKEY', 'YKEY', 'RKEY', 'BSKU', 'YSKU', 'RSKU'],
  // Power-ups, ammo and weapons (Lesson 40b).
  ...['PINV', 'PSTR', 'PINS', 'SUIT', 'PMAP', 'PVIS'],
  ...['CLIP', 'AMMO', 'ROCK', 'BROK', 'CELL', 'CELP', 'SHEL', 'SBOX', 'BPAK'],
  ...['BFUG', 'MGUN', 'CSAW', 'LAUN', 'PLAS', 'SHOT', 'SGN2'],
]);

/**
 * `toucher`, a player's body, has bumped into `special`, an item
 * (`checkThing` calls this through the level's hook). Our
 * `P_TouchSpecialThing` (p_inter.c), the health and armour rows.
 *
 * Nothing happens if the item is out of reach (higher than the toucher's
 * head, or more than 8 units below its feet) or the toucher is dead. What
 * it is goes by its *sprite*, not its type:
 *
 * | sprite | item | gives |
 * |---|---|---|
 * | ARM1 | green armour | `giveArmor(1)`: 100 points |
 * | ARM2 | blue armour | `giveArmor(2)`: 200 points |
 * | BON1 | health bonus | +1 health, up to 200 |
 * | BON2 | armour bonus | +1 armour, up to 200; green if there was none |
 * | SOUL | soulsphere | +100 health, up to 200 |
 * | MEGA | megasphere | health 200, and blue armour |
 * | STIM | stimpack | `giveBody(10)` |
 * | MEDI | medikit | `giveBody(25)` |
 *
 * An item that gives nothing (armour or healing you don't need) stays on
 * the floor. One that's taken counts towards the item tally if it has
 * MF_COUNTITEM, leaves the world, and adds BONUSADD to the gold flash.
 *
 * Not built yet: the pickup messages (Lesson 49), the pickup sounds (Lesson
 * 53), and vanilla leaves a megasphere alone outside Doom II (`gamemode !=
 * commercial`), which we don't track.
 */
export function touchSpecialThing(special: Mobj, toucher: Mobj): void {
  const delta = (special.z - toucher.z) | 0;
  if (delta > toucher.height || delta < -8 * FRACUNIT) return; // out of reach

  // Only players have MF_PICKUP; vanilla would crash on anything else.
  const { player } = toucher;
  if (!player) throw new Error('P_TouchSpecialThing: toucher is not a player');

  // Dead thing touching. Can happen with a sliding player corpse.
  if (toucher.health <= 0) return;

  const sprite = sprnames[special.sprite]!;
  switch (sprite) {
    // Armour.
    case 'ARM1':
      if (!giveArmor(player, 1)) return;
      break;
    case 'ARM2':
      if (!giveArmor(player, 2)) return;
      break;

    // Bonus items.
    case 'BON1':
      player.health++; // can go over 100%
      if (player.health > 200) player.health = 200;
      player.mo.health = player.health;
      break;
    case 'BON2':
      player.armorpoints++; // can go over 100%
      if (player.armorpoints > 200) player.armorpoints = 200;
      if (!player.armortype) player.armortype = 1;
      break;
    case 'SOUL':
      player.health += 100;
      if (player.health > 200) player.health = 200;
      player.mo.health = player.health;
      break;
    case 'MEGA':
      player.health = 200;
      player.mo.health = player.health;
      giveArmor(player, 2);
      break;

    // Medikits, heals.
    case 'STIM':
      if (!giveBody(player, 10)) return;
      break;
    case 'MEDI':
      // VANILLA QUIRK: the "medikit that you REALLY need!" message (Lesson
      // 49) is chosen by `health < 25` *after* the 25 are given: even from
      // 0 health that's 25, so it never shows.
      if (!giveBody(player, 25)) return;
      break;

    default:
      if (NOT_BUILT.has(sprite)) return;
      throw new Error('P_SpecialThing: Unknown gettable thing');
  }

  if (special.flags & MF_COUNTITEM) player.itemcount++;
  removeMobj(special);
  player.bonuscount += BONUSADD;
}

/** What hurting a thing needs from the world: dice to roll, and somewhere to drop a dead monster's gun. */
export type DamageWorld = Pick<World, 'level' | 'rng' | 'thinkers'>;

/**
 * `target` takes `damage` with nobody to blame (a crusher, a pool of
 * slime). Our `P_DamageMobj(target, NULL, NULL, damage)` (p_inter.c), the
 * parts that don't need an attacker or a player:
 *
 * - only shootable, living things can be hurt;
 * - a charging lost soul stops dead;
 * - a player's health (`player.health`) goes down by `damage`, stopping at 0;
 * - the body's health goes down by `damage`; at 0 or less the thing dies (`killMobj`);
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

  // The player's own count of health, which the status bar shows, stops at 0.
  const { player } = target;
  if (player) {
    player.health -= damage;
    if (player.health < 0) player.health = 0;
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
