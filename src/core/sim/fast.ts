// Fast monsters: what nightmare speeds up. Vanilla does it in G_InitNew
// (g_game.c) by editing the shared tables: it halves the tics of the demon's
// states in `states` and raises three missiles' speeds in `mobjinfo`, and
// undoes both when a game starts at another skill.
//
// Our tables stay as they are, and the two values are looked up through
// these functions instead: several games can run side by side (tests now,
// agents later), and one on nightmare mustn't speed up the others.
//
// Not built: the `-fast` switch, the same thing at any skill.
import { sk_nightmare } from '../game/skill';
import { FRACUNIT } from '../math/fixed';
import { type MobjInfo, stateNum, states } from './info';
import type { World } from './spawn';

/** The demon's (and spectre's) walk, bite and flinch: the run of states nightmare halves. Not its death. */
const FAST_FIRST = stateNum('S_SARG_RUN1');
const FAST_LAST = stateNum('S_SARG_PAIN2');

/** The missiles nightmare speeds up, all to the same speed: the baron's (from 15), the cacodemon's and the imp's (from 10). */
const FAST_MISSILES: ReadonlySet<string> = new Set(['MT_BRUISERSHOT', 'MT_HEADSHOT', 'MT_TROOPSHOT']);
const FAST_SPEED = 20 * FRACUNIT;

type SkillOf = Pick<World, 'skill'>;

/** How long state `n` lasts in `world`, in tics. A thing made by hand in a test has no world, and gets the table's. */
export function stateTics(world: SkillOf | undefined, n: number): number {
  const { tics } = states[n]!;
  return world?.skill === sk_nightmare && n >= FAST_FIRST && n <= FAST_LAST ? tics >> 1 : tics;
}

/** How fast a missile of type `info` flies in `world` (fixed units a tic). */
export function flyingSpeed(world: SkillOf, info: MobjInfo): number {
  return world.skill === sk_nightmare && FAST_MISSILES.has(info.name) ? FAST_SPEED : info.speed;
}
