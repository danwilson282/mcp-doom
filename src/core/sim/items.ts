// What a player can carry besides health and armour: the four kinds of
// ammo, the nine weapons, the six power-ups and the six keys. Our
// `ammotype_t`, `weapontype_t`, `powertype_t` and `card_t` (doomdef.h), `weaponinfo`
// (d_items.c: each weapon's ammo and states), and p_inter.c's `maxammo` and `clipammo`.
//
// The player's kit is a few small arrays indexed by these numbers
// (`ammo[am_shell]`, `weaponowned[wp_shotgun]`, `powers[pw_ironfeet]`), so
// they keep vanilla's order: demos and saves store them as numbers.
import { stateNum } from './info';

/** Bullets: the pistol and the chaingun. */
export const am_clip = 0;
/** Shotgun shells: the shotgun and the super shotgun. */
export const am_shell = 1;
/** Energy cells: the plasma gun and the BFG. */
export const am_cell = 2;
/** Rockets: the rocket launcher. */
export const am_misl = 3;
/** How many kinds of ammo there are. */
export const NUMAMMO = 4;
/** "Fires no ammo": the fist and the chainsaw. */
export const am_noammo = 5;

export type AmmoType = typeof am_clip | typeof am_shell | typeof am_cell | typeof am_misl;

/** The most of each ammo a player can carry without a backpack (p_inter.c). */
export const maxammo: readonly number[] = [200, 50, 300, 50];

/** How much ammo one small pickup ("a clip") of each kind gives (p_inter.c). */
export const clipammo: readonly number[] = [10, 4, 20, 1];

export const wp_fist = 0;
export const wp_pistol = 1;
export const wp_shotgun = 2;
export const wp_chaingun = 3;
export const wp_missile = 4;
export const wp_plasma = 5;
export const wp_bfg = 6;
export const wp_chainsaw = 7;
export const wp_supershotgun = 8;
/** How many weapons there are. */
export const NUMWEAPONS = 9;
/** "No change": the `pendingweapon` when no switch is waiting. One past the last weapon. */
export const wp_nochange = NUMWEAPONS;

export type WeaponType =
  | typeof wp_fist
  | typeof wp_pistol
  | typeof wp_shotgun
  | typeof wp_chaingun
  | typeof wp_missile
  | typeof wp_plasma
  | typeof wp_bfg
  | typeof wp_chainsaw
  | typeof wp_supershotgun;

/**
 * A weapon: our `weaponinfo_t` (d_items.h). The ammo it fires, and the five
 * states its picture over the view (its psprite, pspr.ts) runs through.
 */
export interface WeaponInfo {
  /** The ammo it fires, or `am_noammo`. */
  readonly ammo: AmmoType | typeof am_noammo;
  /** Coming up from below the view (`A_Raise` each tic). */
  readonly upstate: number;
  /** Going down out of the view (`A_Lower` each tic), before a switch. */
  readonly downstate: number;
  /** Held, waiting for fire or a switch (`A_WeaponReady` each tic). */
  readonly readystate: number;
  /** The first frame of firing. */
  readonly atkstate: number;
  /** The first frame of the muzzle flash, or S_NULL for none (the fist and chainsaw). */
  readonly flashstate: number;
}

/** A weapon's row from its ammo and its five state names. */
function weapon(ammo: WeaponInfo['ammo'], up: string, down: string, ready: string, atk: string, flash: string): WeaponInfo {
  return { ammo, upstate: stateNum(up), downstate: stateNum(down), readystate: stateNum(ready), atkstate: stateNum(atk), flashstate: stateNum(flash) };
}

/** Each weapon, by `wp_*` number (d_items.c). */
export const weaponinfo: readonly WeaponInfo[] = [
  weapon(am_noammo, 'S_PUNCHUP', 'S_PUNCHDOWN', 'S_PUNCH', 'S_PUNCH1', 'S_NULL'), // fist
  weapon(am_clip, 'S_PISTOLUP', 'S_PISTOLDOWN', 'S_PISTOL', 'S_PISTOL1', 'S_PISTOLFLASH'), // pistol
  weapon(am_shell, 'S_SGUNUP', 'S_SGUNDOWN', 'S_SGUN', 'S_SGUN1', 'S_SGUNFLASH1'), // shotgun
  weapon(am_clip, 'S_CHAINUP', 'S_CHAINDOWN', 'S_CHAIN', 'S_CHAIN1', 'S_CHAINFLASH1'), // chaingun
  weapon(am_misl, 'S_MISSILEUP', 'S_MISSILEDOWN', 'S_MISSILE', 'S_MISSILE1', 'S_MISSILEFLASH1'), // rocket launcher
  weapon(am_cell, 'S_PLASMAUP', 'S_PLASMADOWN', 'S_PLASMA', 'S_PLASMA1', 'S_PLASMAFLASH1'), // plasma gun
  weapon(am_cell, 'S_BFGUP', 'S_BFGDOWN', 'S_BFG', 'S_BFG1', 'S_BFGFLASH1'), // BFG 9000
  weapon(am_noammo, 'S_SAWUP', 'S_SAWDOWN', 'S_SAW', 'S_SAW1', 'S_NULL'), // chainsaw
  weapon(am_shell, 'S_DSGUNUP', 'S_DSGUNDOWN', 'S_DSGUN', 'S_DSGUN1', 'S_DSGUNFLASH1'), // super shotgun
];

/** Invulnerability: nothing hurts you. A timer. */
export const pw_invulnerability = 0;
/** Berserk: a full heal and a stronger punch. Counts *up* from 1, to fade its red tint. */
export const pw_strength = 1;
/** Partial invisibility: monsters aim badly at you. A timer. */
export const pw_invisibility = 2;
/** The radiation suit: slime doesn't hurt. A timer. */
export const pw_ironfeet = 3;
/** The computer map: the whole level on the automap. On (1) for the rest of the level. */
export const pw_allmap = 4;
/** Light amplification: everything at full brightness. A timer. */
export const pw_infrared = 5;
/** How many power-ups there are. */
export const NUMPOWERS = 6;

export type PowerType =
  | typeof pw_invulnerability
  | typeof pw_strength
  | typeof pw_invisibility
  | typeof pw_ironfeet
  | typeof pw_allmap
  | typeof pw_infrared;

/** Whether `n` is one of the nine `wp_*` weapons (not `wp_nochange`): for input from outside, like `isPowerType`. */
export function isWeaponType(n: number): n is WeaponType {
  return Number.isInteger(n) && n >= 0 && n < NUMWEAPONS;
}

/** Whether `n` is one of the `pw_*` numbers (for input from outside: the debug hook, later an agent). */
export function isPowerType(n: number): n is PowerType {
  return Number.isInteger(n) && n >= 0 && n < NUMPOWERS;
}

/** `TICRATE` (Game.ts), restated: importing the game loop here would make a cycle. */
const TICS_PER_SECOND = 35;

/** How long each timed power-up lasts, in tics (doomdef.h). */
export const INVULNTICS = 30 * TICS_PER_SECOND;
export const INVISTICS = 60 * TICS_PER_SECOND;
export const INFRATICS = 120 * TICS_PER_SECOND;
export const IRONTICS = 60 * TICS_PER_SECOND;

export const it_bluecard = 0;
export const it_yellowcard = 1;
export const it_redcard = 2;
export const it_blueskull = 3;
export const it_yellowskull = 4;
export const it_redskull = 5;
/** How many keys there are: three colours, each as a card and a skull. */
export const NUMCARDS = 6;

export type CardType =
  | typeof it_bluecard
  | typeof it_yellowcard
  | typeof it_redcard
  | typeof it_blueskull
  | typeof it_yellowskull
  | typeof it_redskull;
