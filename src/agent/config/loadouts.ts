// What an agent starts each map with. Only numbers and lists: change them
// freely, src/agent/loadout.ts does the working out.
import type { Skill } from '../../core/game';
import { am_cell, am_clip, am_misl, am_shell, type WeaponType, wp_bfg, wp_chaingun, wp_missile, wp_pistol, wp_plasma, wp_shotgun, wp_supershotgun } from '../../core/sim';
import type { Loadout } from '../loadout';

/** What the player has by some point in a 30-map game. */
export interface Tier {
  /** The first map it's for, counted out of 30. */
  readonly from: number;
  /** The weapons it adds to the tiers before. (Everyone has a fist.) */
  readonly adds: readonly WeaponType[];
  /** Bullets, shells, cells, rockets, in the order of `am_*`, for the middle skill. */
  readonly ammo: Loadout['ammo'];
  readonly armor: Loadout['armor'];
}

const NO_ARMOR = { type: 0, points: 0 } as const;
const GREEN = { type: 1, points: 100 } as const;
const BLUE = { type: 2, points: 200 } as const;

const ammo = (counts: { bullets: number; shells?: number; cells?: number; rockets?: number }): Loadout['ammo'] => {
  const list: [number, number, number, number] = [0, 0, 0, 0];
  list[am_clip] = counts.bullets;
  list[am_shell] = counts.shells ?? 0;
  list[am_cell] = counts.cells ?? 0;
  list[am_misl] = counts.rockets ?? 0;
  return list;
};

/** In order of `from`. The first is what the original gives a new player. */
export const TIERS: readonly Tier[] = [
  { from: 1, adds: [wp_pistol], ammo: ammo({ bullets: 50 }), armor: NO_ARMOR },
  { from: 2, adds: [wp_shotgun], ammo: ammo({ bullets: 50, shells: 12 }), armor: NO_ARMOR },
  { from: 4, adds: [wp_chaingun], ammo: ammo({ bullets: 80, shells: 16 }), armor: GREEN },
  { from: 7, adds: [wp_supershotgun, wp_missile], ammo: ammo({ bullets: 100, shells: 24, rockets: 8 }), armor: GREEN },
  { from: 13, adds: [wp_plasma], ammo: ammo({ bullets: 100, shells: 28, cells: 80, rockets: 12 }), armor: GREEN },
  { from: 20, adds: [wp_bfg], ammo: ammo({ bullets: 120, shells: 32, cells: 120, rockets: 16 }), armor: BLUE },
];

/**
 * What each skill multiplies the ammo by. The game's own pickups are
 * doubled on the easiest skill and the hardest ("you'll need it in
 * nightmare"); these follow it.
 */
export const AMMO_FACTOR: Readonly<Record<Skill, number>> = { 0: 2, 1: 1.5, 2: 1, 3: 0.75, 4: 2 };

/** Weapons some maps' games never had, so their WADs may have no pictures of them. */
export const NOT_IN_GAME: readonly { readonly maps: RegExp; readonly weapons: readonly WeaponType[] }[] = [
  { maps: /^E\dM/, weapons: [wp_supershotgun] }, // Doom II's
  { maps: /^E1M/, weapons: [wp_plasma, wp_bfg] }, // left out of the shareware WAD
];

/** Which gun to start holding: the first of these they own. */
export const READY_ORDER: readonly WeaponType[] = [wp_supershotgun, wp_chaingun, wp_shotgun, wp_pistol];

/**
 * Maps that need something else, by name: whatever is given here replaces
 * the rule's answer, at every skill. For example:
 *   MAP07: { ammo: ammo({ bullets: 100, shells: 40, rockets: 20 }) },
 */
export const OVERRIDES: Readonly<Record<string, Partial<Loadout>>> = {};
