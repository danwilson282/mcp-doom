// Boss deaths: the handful of levels where killing the last of a monster
// moves a wall, opens a door or ends the level. Our slice of p_enemy.c
// (A_BossDeath, A_KeenDie).
//
// The map format has no way to say "when these are dead", so vanilla
// writes the rules into the code, as switches on the episode and map
// number. Ours are a table. The map's side of the deal is a sector with the
// agreed tag, 666 or 667.
import { A_Fall } from './enemy';
import { Mobj } from './Mobj';
import { type DoorType, evDoDoor } from './specials/doors';
import { evDoFloor, type FloorType } from './specials/floors';

/** What a boss's death does: moves the floors or doors with a tag, or ends the level. */
type BossEffect = { floor: FloorType; tag: number } | { door: DoorType; tag: number } | 'exit';

/** Each map with a rule: which monster it waits for, and what the last one's death does. */
const BOSS_DEATHS: Readonly<Record<string, Readonly<Record<string, BossEffect>>>> = {
  MAP07: {
    MT_FATSO: { floor: 'lowerFloorToLowest', tag: 666 },
    MT_BABY: { floor: 'raiseToTexture', tag: 667 },
  },
  E1M8: { MT_BRUISER: { floor: 'lowerFloorToLowest', tag: 666 } },
  E2M8: { MT_CYBORG: 'exit' },
  E3M8: { MT_SPIDER: 'exit' },
  E4M6: { MT_CYBORG: { door: 'blazeOpen', tag: 666 } },
  E4M8: { MT_SPIDER: { floor: 'lowerFloorToLowest', tag: 666 } },
};

/**
 * The rule for a boss of type `type` dying on `map`, or null.
 *
 * VANILLA QUIRK: on the M8 of an episode the code doesn't know (5 and up),
 * the last of any type that runs `A_BossDeath` ends the level.
 */
function bossEffect(map: string, type: string): BossEffect | null {
  if (/^E[5-9]M8$/.test(map)) return 'exit';
  return BOSS_DEATHS[map]?.[type] ?? null;
}

/**
 * Whether any other thing of `mo`'s type in the world is still alive. There
 * is no counter: vanilla walks the whole thinker list each time too.
 */
function brotherAlive(mo: Mobj): boolean {
  for (const other of mo.world.thinkers) {
    if (other instanceof Mobj && !other.removed && other !== mo && other.info === mo.info && other.health > 0) return true;
  }
  return false;
}

/** Carries out a boss's effect. */
function doEffect(mo: Mobj, effect: BossEffect): void {
  const { world } = mo;
  if (effect === 'exit') {
    world.exit = 'normal';
    return;
  }
  // Vanilla's `junk`: floors and doors are started by a line, for its tag,
  // and no line was used here. Its front sector is only read by the
  // floor types that copy the switch's room, which no boss starts.
  const junk = { tag: effect.tag, frontsector: mo.subsector.sector };
  if ('floor' in effect) evDoFloor(world, junk, effect.floor);
  else evDoDoor(world, junk, effect.door);
}

/**
 * The last frame of a mancubus, arachnotron, baron, cyberdemon or spider
 * mastermind's death: if this map has a rule for it, a player is alive to
 * see it, and it was the last of its type, the rule is carried out. Our
 * `A_BossDeath` (p_enemy.c).
 */
export function A_BossDeath(mo: Mobj): void {
  const { world } = mo;
  const effect = bossEffect(world.level.name, mo.info.name);
  if (!effect) return;
  // Make sure there is a player alive for victory.
  if (!world.players.some((player, i) => world.playeringame[i] && player && player.health > 0)) return;
  if (brotherAlive(mo)) return; // other boss not dead
  doEffect(mo, effect);
}

/**
 * One of MAP32's hanging figures dies: it stops blocking the way, and the
 * last one opens the doors tagged 666. Our `A_KeenDie` (p_enemy.c).
 *
 * VANILLA QUIRK: unlike `A_BossDeath`, it asks neither which map this is
 * nor whether a player is alive, so any map can use it. Freedoom's MAP11
 * and MAP27 do.
 */
export function A_KeenDie(mo: Mobj): void {
  A_Fall(mo);
  if (brotherAlive(mo)) return; // other Keen not dead
  doEffect(mo, { door: 'open', tag: 666 });
}
