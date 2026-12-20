/**
 * core/sim: the playsim. Our `P_` play modules (p_tick.c, p_mobj.c, p_map.c,
 * p_maputl.c, p_user.c, p_enemy.c, p_inter.c, p_spec.c, p_doors.c, …) and info.c.
 *
 * Will own: the thinker list, map objects (mobjs) and their state machines,
 * player movement, collision, monster AI, damage, and sector specials (doors,
 * lifts, lights). Advances exactly one tic per call, driven only by ticcmds.
 *
 * Built in: Lessons 15, 29 (`sprnames`), 30 (a temporary stand-in that
 * spawns map things as still pictures), 32 (collision), 33 (sliding), 34
 * (heights) and 35–47.
 */

export { blockLinesIterator } from './blockIter';
export { NUMSPRITES, sprnames } from './info';
export {
  boxOnLineSide,
  checkPosition,
  type LineOpening,
  lineOpening,
  type LineSide,
  MAXSTEP,
  type Mover,
  pointOnLineSide,
  type PositionCheck,
  tryMove,
} from './map';
export { SPAWN_SPRITES, type SpawnSprite, spawnStaticThings } from './mapThingSprites';
export { MF_DROPOFF } from './mobjFlags';
export { GRAVITY, type ViewHeight, zMovement, type ZMover } from './mobjMove';

export {
  calcHeight,
  FRICTION,
  MAXBOB,
  MAXMOVE,
  movePlayer,
  placePlayer,
  type Player,
  PLAYERHEIGHT,
  PLAYERRADIUS,
  playerThink,
  spawnPlayer,
  STOPSPEED,
  thrust,
  VIEWHEIGHT,
  xyMovement,
} from './player';
