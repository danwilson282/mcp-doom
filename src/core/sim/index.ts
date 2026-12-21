/**
 * core/sim: the playsim. Our `P_` play modules (p_tick.c, p_mobj.c, p_map.c,
 * p_maputl.c, p_user.c, p_enemy.c, p_inter.c, p_spec.c, p_doors.c, …) and info.c.
 *
 * Will own: the thinker list, map objects (mobjs) and their state machines,
 * player movement, collision, monster AI, damage, and sector specials (doors,
 * lifts, lights). Advances exactly one tic per call, driven only by ticcmds.
 *
 * Built in: Lessons 15, 29 (`sprnames`), 30 (a temporary table of map
 * things' pictures), 32 (collision), 33 (sliding), 34 (heights), 35a (the
 * thinker list, mobjs, spawning and sector/blockmap links) and 35b–47.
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
export { MAP_THING_INFO, type MobjInfo } from './mapThingInfo';
export { Mobj } from './Mobj';
export {
  MF_AMBUSH,
  MF_COUNTITEM,
  MF_COUNTKILL,
  MF_DROPOFF,
  MF_FLOAT,
  MF_NOBLOCKMAP,
  MF_NOBLOOD,
  MF_NOGRAVITY,
  MF_NOSECTOR,
  MF_NOTDMATCH,
  MF_SHADOW,
  MF_SHOOTABLE,
  MF_SOLID,
  MF_SPAWNCEILING,
  MF_SPECIAL,
} from './mobjFlags';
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
export {
  countMapThings,
  type MapThingCounts,
  MAX_DEATHMATCH_STARTS,
  MAXPLAYERS,
  newWorld,
  ONCEILINGZ,
  ONFLOORZ,
  setThingPosition,
  spawnMapThing,
  spawnMapThings,
  spawnMobj,
  unsetThingPosition,
  type World,
} from './spawn';
export { Thinker, ThinkerList } from './thinkers';
