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
 * thinker list, mobjs, spawning and sector/blockmap links), 35b (the
 * player as a mobj, moved by the thinker list) and 36–47.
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
  type Moving,
  pointOnLineSide,
  type PositionCheck,
  setThingPosition,
  type ThingLinks,
  thingLinks,
  tryMove,
  unsetThingPosition,
} from './map';
export { MAP_THING_INFO, type MobjInfo, MT_PLAYER_INFO } from './mapThingInfo';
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
  MF_PICKUP,
  MF_SHADOW,
  MF_SHOOTABLE,
  MF_SOLID,
  MF_SPAWNCEILING,
  MF_SPECIAL,
} from './mobjFlags';
export { FRICTION, GRAVITY, MAXMOVE, mobjThinker, STOPSPEED, xyMovement, zMovement } from './mobjMove';
export {
  calcHeight,
  MAXBOB,
  movePlayer,
  placePlayer,
  type Player,
  PLAYERHEIGHT,
  PLAYERRADIUS,
  type PlayerState,
  playerState,
  playerThink,
  thrust,
  VIEWHEIGHT,
} from './player';
export {
  countMapThings,
  type MapThingCounts,
  MAX_DEATHMATCH_STARTS,
  MAXPLAYERS,
  newWorld,
  ONCEILINGZ,
  ONFLOORZ,
  spawnMapThing,
  spawnMapThings,
  spawnMobj,
  spawnPlayer,
  type World,
} from './spawn';
export { Thinker, ThinkerList } from './thinkers';
