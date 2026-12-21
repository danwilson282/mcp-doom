import { sk_medium, type Skill } from '../../src/core/game/skill';
import type { Level } from '../../src/core/map/Level';
import { Random } from '../../src/core/math/random';
import { newWorld, spawnMapThings } from '../../src/core/sim/spawn';

/**
 * Spawns `level`'s map things for `skill` (single player) into its sector
 * lists, as the shell's `Game.loadLevel` does, and returns the level. Use it
 * on a freshly loaded level: spawning twice would list every thing twice.
 */
export function withMapThings(level: Level, skill: Skill = sk_medium): Level {
  spawnMapThings(newWorld(level, skill, new Random()));
  return level;
}
