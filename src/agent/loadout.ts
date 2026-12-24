// What an attempt starts with. In the original you arrive with whatever you
// carried out of the last level, or a pistol and 50 bullets after dying
// (`G_PlayerReborn`). An agent goes straight to any map, so we say what it
// has: a rule by map and skill, with overrides for single maps. The numbers
// are in config/loadouts.ts.
import { type Game, mapNumber, nextMap, type Skill } from '../core/game';
import { maxammo, NUMWEAPONS, setupPsprites, type WeaponType, weaponinfo, wp_fist } from '../core/sim';
import { AMMO_FACTOR, NOT_IN_GAME, OVERRIDES, READY_ORDER, TIERS } from './config/loadouts';

/** Plain JSON: it's saved with a run, because a replay without it would go wrong at the first shot. */
export interface Loadout {
  /** The weapons owned (`wp_*`). A fist always is, listed or not. */
  readonly weapons: readonly WeaponType[];
  /** The one in hand. */
  readonly ready: WeaponType;
  /** How much of each ammo, in the order of `am_*`: bullets, shells, cells, rockets. */
  readonly ammo: readonly [number, number, number, number];
  /** Type: 0 none, 1 green, 2 blue. */
  readonly armor: { readonly type: 0 | 1 | 2; readonly points: number };
}

/** How many maps a game has, not counting the secret ones. */
export const GAME_MAPS = 30;

/**
 * How far through a game of `GAME_MAPS` `map` is, from 1. A secret map counts as the one it
 * comes back to. An episode is a whole game in 8 maps, so each of its maps
 * counts for 4. A map with a name of its own counts as the first.
 */
export function mapDepth(map: string): number {
  const secret = /^(?:MAP3[12]|E\dM9)$/.test(map);
  const n = mapNumber(secret ? (nextMap(map, false) ?? map) : map);
  return Math.max(1, map.startsWith('E') ? 1 + (n - 1) * 4 : n);
}

/** What to start `map` with at `skill`. */
export function loadoutFor(map: string, skill: Skill, overrides: Readonly<Record<string, Partial<Loadout>>> = OVERRIDES): Loadout {
  const reached = TIERS.filter(({ from }) => from <= mapDepth(map));
  const { ammo, armor } = reached.at(-1)!;
  const missing = NOT_IN_GAME.flatMap(({ maps, weapons }) => (maps.test(map) ? weapons : []));
  const all: WeaponType[] = [wp_fist, ...reached.flatMap(({ adds }) => adds)];
  const weapons = all.filter((w) => !missing.includes(w));
  const count = (kind: number): number => {
    if (!weapons.some((w) => weaponinfo[w]!.ammo === kind)) return 0; // nothing to fire it with
    return Math.min(Math.floor(ammo[kind]! * AMMO_FACTOR[skill]), maxammo[kind]!);
  };
  return {
    weapons,
    ready: READY_ORDER.find((w) => weapons.includes(w)) ?? wp_fist,
    ammo: [count(0), count(1), count(2), count(3)],
    armor,
    ...overrides[map],
  };
}

function checkLoadout({ weapons, ready, ammo, armor }: Loadout): void {
  if (ready !== wp_fist && !weapons.includes(ready)) throw new RangeError(`the ready weapon, ${ready}, isn't one of the loadout's weapons`);
  ammo.forEach((n, kind) => {
    if (!Number.isInteger(n) || n < 0 || n > maxammo[kind]!) throw new RangeError(`ammo ${kind} must be a whole number from 0 to ${maxammo[kind]}, not ${n}`);
  });
  if (!Number.isInteger(armor.points) || armor.points < 0 || armor.points > 200) throw new RangeError(`armor must be a whole number from 0 to 200, not ${armor.points}`);
}

/**
 * Gives the player exactly `loadout`, in place of the usual start. Before
 * the level's first tic, as if they'd arrived with it: afterwards it would
 * be a cheat.
 *
 * It sets the numbers rather than calling the pickups' `giveWeapon` and
 * `giveAmmo`, which double the ammo at some skills and add to what's there.
 */
export function applyLoadout(game: Game, loadout: Loadout): void {
  const { player, world } = game;
  if (!player || !world) throw new Error('a loadout needs a level');
  if (game.leveltime !== 0) throw new Error('a loadout goes on before the first tic');
  checkLoadout(loadout);
  player.weaponowned = Array.from({ length: NUMWEAPONS }, (_, w) => w === wp_fist || loadout.weapons.some((owned) => owned === w));
  player.ammo = [...loadout.ammo];
  player.armortype = loadout.armor.type;
  player.armorpoints = loadout.armor.points;
  player.readyweapon = loadout.ready;
  setupPsprites(world, player); // the right gun comes up, not the pistol
  game.statusbar.start(player); // these guns aren't news: no grin
}

const WEAPON_NAMES = ['fist', 'pistol', 'shotgun', 'chaingun', 'rocket launcher', 'plasma gun', 'BFG', 'chainsaw', 'super shotgun'];
const AMMO_NAMES = ['bullets', 'shells', 'cells', 'rockets'];

/** In words, for people: the weapon in hand is starred. */
export function loadoutLine({ weapons, ready, ammo, armor }: Loadout): string {
  const guns = weapons.map((w) => `${WEAPON_NAMES[w]}${w === ready ? '*' : ''}`).join(', ');
  const counts = ammo.flatMap((n, kind) => (n ? [`${AMMO_NAMES[kind]} ${n}`] : []));
  if (armor.points) counts.push(`${armor.type === 2 ? 'blue' : 'green'} armour ${armor.points}`);
  return `${guns}  ${counts.join(', ')}`;
}
