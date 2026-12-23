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
 * player as a mobj, moved by the thinker list), 36 (the states and
 * mobjinfo tables, the state machine), 37 (using lines; doors, the
 * shared plane mover and re-fitting things under it), 38a (lifts and
 * walk-over lines), 38b–40d, 41 (`pathTraverse`: lines and things along a trace), 42a (the weapon psprites),
 * 42b (hitscan: autoaim, bullets, puffs and blood), 43a–44, 45 (monsters
 * look, hear and chase) to 48c (boss deaths).
 */

export { type ActionFn, actionFor, actions, STUBBED_ACTIONS } from './actions';
export { type Aim, aimLineAttack, type AttackWorld, lineAttack, MELEERANGE, MISSILERANGE, spawnBlood, spawnPuff } from './attack';
export { blockLinesIterator, blockThingsIterator } from './blockIter';
export {
  A_BabyMetal,
  A_Fire,
  A_FireCrackle,
  A_Hoof,
  A_Metal,
  A_PainAttack,
  A_PainDie,
  A_SkullAttack,
  A_StartFire,
  A_VileAttack,
  A_VileChase,
  A_VileStart,
  A_VileTarget,
  A_BruisAttack,
  A_BspiAttack,
  A_CyberAttack,
  A_FatAttack1,
  A_FatAttack2,
  A_FatAttack3,
  A_FatRaise,
  A_HeadAttack,
  A_SkelFist,
  A_SkelMissile,
  A_SkelWhoosh,
  A_Tracer,
  A_TroopAttack,
  A_Chase,
  A_CPosAttack,
  A_CPosRefire,
  A_FaceTarget,
  A_Fall,
  A_Look,
  A_Pain,
  A_PlayerScream,
  A_PosAttack,
  A_SargAttack,
  A_Scream,
  A_SpidRefire,
  A_SPosAttack,
  A_XScream,
  checkMeleeRange,
  checkMissileRange,
  DI_EAST,
  DI_NODIR,
  FATSPREAD,
  type LookWorld,
  lookForPlayers,
  monsterStatus,
  type MonsterStatus,
  move,
  newChaseDir,
  noiseAlert,
  SKULLSPEED,
  TRACEANGLE,
  tryWalk,
} from './enemy';
export {
  infoForDoomednum,
  MT_PLAYER,
  type MobjInfo,
  mobjinfo,
  mobjType,
  NUMMOBJTYPES,
  NUMSPRITES,
  NUMSTATES,
  S_NULL,
  S_PLAY,
  S_PLAY_ATK1,
  S_PLAY_ATK2,
  S_PLAY_RUN1,
  type State,
  stateNum,
  states,
  sprnames,
} from './info';
export {
  boxOnLineSide,
  changeSector,
  CRUSH_DAMAGE,
  type CrushWorld,
  checkPosition,
  type LineOpening,
  lineOpening,
  type LineSide,
  MAXSTEP,
  type Moving,
  pointOnLineSide,
  type PositionCheck,
  setThingPosition,
  thingHeightClip,
  type ThingLinks,
  thingLinks,
  tryMove,
  unsetThingPosition,
} from './map';
export { Mobj } from './Mobj';
export {
  type Divline,
  type Intercept,
  interceptVector,
  pathTraverse,
  pointOnDivlineSide,
  PT_ADDLINES,
  PT_ADDTHINGS,
  PT_EARLYOUT,
  traverseIntercepts,
} from './pathTraverse';
export {
  MF_AMBUSH,
  MF_COUNTITEM,
  MF_COUNTKILL,
  MF_DROPOFF,
  MF_FLOAT,
  MF_MISSILE,
  MF_NOBLOCKMAP,
  MF_NOBLOOD,
  MF_NOCLIP,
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
  changeWeapon,
  INVERSECOLORMAP,
  MAXBOB,
  MAXHEALTH,
  CF_GODMODE,
  deathThink,
  embody,
  finishLevel,
  movePlayer,
  newPlayer,
  placePlayer,
  type Player,
  PLAYERRADIUS,
  type PlayerState,
  playerState,
  type PlayerLife,
  type PlayerStats,
  PST_DEAD,
  PST_LIVE,
  PST_REBORN,
  toggleGodMode,
  playerStats,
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
  type LevelExit,
  type World,
} from './spawn';
export {
  activateInStasisCeiling,
  Ceiling,
  CEILSPEED,
  type CeilingType,
  type CeilingWorld,
  evCeilingCrushStop,
  evDoCeiling,
  MAXCEILINGS,
} from './specials/ceilings';
export {
  type DoorType,
  type DoorWorld,
  evDoDoor,
  evVerticalDoor,
  VDOORSPEED,
  VDOORWAIT,
  VerticalDoor,
} from './specials/doors';
export { crossSpecialLine, type SpecialWorld } from './specials/crossing';
export { type MoveResult, movePlane, type Plane } from './specials/movePlane';
export {
  activateInStasis,
  evDoPlat,
  evStopPlat,
  MAXPLATS,
  Plat,
  PLATSPEED,
  type PlatStatus,
  type PlatType,
  PLATWAIT,
  type PlatWorld,
} from './specials/plats';
export { findLowestCeilingSurrounding, findLowestFloorSurrounding, getNextSector, sectorsWithTag } from './specials/sectorUtils';
export { shootSpecialLine, type ShootWorld } from './specials/shoot';
export { USERANGE, useLines, useSpecialLine } from './specials/use';
export { BASETHRESHOLD, BONUSADD, type DamageWorld, damageMobj, giveAmmo, giveArmor, giveBody, givePower, giveWeapon, killMobj, type PickupWorld, touchSpecialThing } from './interaction';
export * from './items';
export {
  bringUpWeapon,
  emptyPsprite,
  LOWERSPEED,
  movePsprites,
  NUMPSPRITES,
  ps_flash,
  ps_weapon,
  playerSpritesView,
  type PspDef,
  RAISESPEED,
  setPsprite,
  setupPsprites,
  WEAPONBOTTOM,
  WEAPONTOP,
  type WeaponWorld,
} from './pspr';
export { BFGCELLS, bulletSlope, checkAmmo, fireWeapon, gunShot, type PspActionFn, STUBBED_WEAPON_ACTIONS, weaponActionFor, weaponActions } from './weapons';
export { Thinker, ThinkerList } from './thinkers';
