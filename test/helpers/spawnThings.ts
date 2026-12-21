import { sk_medium, type Skill } from '../../src/core/game/skill';
import type { Level } from '../../src/core/map/Level';
import { ANG45 } from '../../src/core/math/angle';
import { FRACBITS } from '../../src/core/math/fixed';
import { Random } from '../../src/core/math/random';
import { placePlayer } from '../../src/core/sim/player';
import { newWorld, spawnMapThings } from '../../src/core/sim/spawn';

/** A spot to look from: fixed x and y, BAM angle. */
export interface Spot {
  x: number;
  y: number;
  angle: number;
}

/**
 * Where player 1 starts on `level` (fixed, facing snapped to 45° as
 * `spawnPlayer` does), without spawning anything.
 */
export function playerStart(level: Level): Spot {
  const start = level.things.find((t) => t.type === 1);
  if (!start) throw new Error('map has no player 1 start (THINGS type 1)');
  return { x: start.x << FRACBITS, y: start.y << FRACBITS, angle: Math.imul(ANG45, Math.trunc(start.angle / 45)) >>> 0 };
}

/**
 * Spawns `level`'s map things for `skill` (single player) into its sector
 * lists, as the shell's `Game.loadLevel` does, and returns the level. Use it
 * on a freshly loaded level: spawning twice would list every thing twice.
 *
 * The player's body is among them (Lesson 35b). If the frame is drawn from
 * somewhere other than the start, pass that spot as `at`: the body is moved
 * there, as the shell's `setPlayer` moves it, so it isn't left standing at
 * the start to be drawn as a sprite. (At the eye itself the renderer drops it.)
 */
export function withMapThings(level: Level, skill: Skill = sk_medium, at?: Spot): Level {
  const world = newWorld(level, skill, new Random());
  spawnMapThings(world);
  const player = world.players[0];
  if (at && player) placePlayer(level, player, at.x, at.y, at.angle);
  return level;
}
