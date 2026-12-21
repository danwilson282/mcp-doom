// Bringing map objects into the world and filing them where they can be
// found. Our slice of p_mobj.c (P_SpawnMobj, P_SpawnMapThing) and p_maputl.c
// (P_SetThingPosition, P_UnsetThingPosition).
import { sk_baby, sk_nightmare, type Skill } from '../game/skill';
import type { Level } from '../map/Level';
import { blockAt } from '../map/loadBlockmap';
import { MTF_AMBUSH, MTF_NOTSINGLE } from '../map/loadThings';
import type { MapThing } from '../map/types';
import { ANG45 } from '../math/angle';
import { FRACBITS } from '../math/fixed';
import type { Random } from '../math/random';
import { pointInSubsector } from '../render/bsp';
import { MAP_THING_INFO, type MobjInfo } from './mapThingInfo';
import { Mobj } from './Mobj';
import { MF_AMBUSH, MF_COUNTITEM, MF_COUNTKILL, MF_NOBLOCKMAP, MF_NOSECTOR, MF_NOTDMATCH, MF_SPAWNCEILING } from './mobjFlags';
import { ThinkerList } from './thinkers';

/** Most players in a game (doomdef.h). */
export const MAXPLAYERS = 4;
/** Most deathmatch starts a map may have (p_setup.c); the rest are ignored. */
export const MAX_DEATHMATCH_STARTS = 10;

/** `spawnMobj`'s z for "on the floor" (p_mobj.h): MININT. */
export const ONFLOORZ = -0x80000000;
/** `spawnMobj`'s z for "hanging from the ceiling" (p_mobj.h): MAXINT. */
export const ONCEILINGZ = 0x7fffffff;

/**
 * The playsim's state for one level: what vanilla keeps as globals spread
 * across p_setup.c, p_tick.c, p_mobj.c and g_game.c. One object per level,
 * so several games can run side by side (tests, headless agents).
 */
export interface World {
  level: Level;
  /** Everything that acts each tic (`thinkercap`). */
  thinkers: ThinkerList;
  /** The sim's random numbers: spawning rolls P_Random. */
  rng: Random;
  /** `gameskill`: decides which map things spawn. */
  skill: Skill;
  /** A multiplayer game (`netgame`): multiplayer-only things spawn. */
  netgame: boolean;
  /** `deathmatch`: keys don't spawn. */
  deathmatch: boolean;
  /** Monsters and items to find: the end-of-level tally's 100% (Lesson 52). */
  totalkills: number;
  totalitems: number;
  /** Each player's start (THINGS types 1–4), or null if the map has none. */
  playerstarts: (MapThing | null)[];
  /** Deathmatch starts (type 11), up to MAX_DEATHMATCH_STARTS. */
  deathmatchstarts: MapThing[];
}

/** An empty world on `level`: no thinkers, nothing spawned yet. */
export function newWorld(level: Level, skill: Skill, rng: Random, netgame = false, deathmatch = false): World {
  return {
    level,
    thinkers: new ThinkerList(),
    rng,
    skill,
    netgame,
    deathmatch,
    totalkills: 0,
    totalitems: 0,
    playerstarts: [null, null, null, null],
    deathmatchstarts: [],
  };
}

/** The parts of the level that say where a thing is. */
type Placing = Pick<Level, 'nodes' | 'subsectors' | 'blockmap' | 'blocklinks'>;

/**
 * The index into `blocklinks` of the block (x, y) is in, or -1 off the grid.
 * Vanilla writes the shift and the range check out in both functions below.
 */
function blockIndex(level: Placing, x: number, y: number): number {
  const { bmapwidth, bmapheight } = level.blockmap;
  const [bx, by] = blockAt(level.blockmap, x, y);
  return bx >= 0 && bx < bmapwidth && by >= 0 && by < bmapheight ? by * bmapwidth + bx : -1;
}

/**
 * Files `thing` under where it now is: sets its subsector, then pushes it
 * onto the front of its sector's thing list (unless MF_NOSECTOR) and of its
 * block's (unless MF_NOBLOCKMAP). Our `P_SetThingPosition` (p_maputl.c).
 *
 * Only the centre counts: a thing straddling two sectors or blocks is
 * listed in one. So the renderer draws a thing only if the BSP walk reaches
 * the sector its centre is in, even when part of it pokes into a room in
 * view; and collision (Lesson 40) searches every block a box *plus* the
 * biggest thing radius could reach.
 *
 * To move a thing: `unsetThingPosition`, change x and y, `setThingPosition`.
 */
export function setThingPosition(level: Placing, thing: Mobj): void {
  const ss = pointInSubsector(level, thing.x, thing.y);
  thing.subsector = ss;

  if (!(thing.flags & MF_NOSECTOR)) {
    const sec = ss.sector;
    thing.sprev = null;
    thing.snext = sec.thinglist;
    if (sec.thinglist) sec.thinglist.sprev = thing;
    sec.thinglist = thing;
  }

  if (!(thing.flags & MF_NOBLOCKMAP)) {
    const block = blockIndex(level, thing.x, thing.y);
    if (block >= 0) {
      const head = level.blocklinks[block] ?? null;
      thing.bprev = null;
      thing.bnext = head;
      if (head) head.bprev = thing;
      level.blocklinks[block] = thing;
    } else {
      // Off the map's grid: in no block, so nothing will bump into it.
      thing.bnext = thing.bprev = null;
    }
  }
}

/**
 * Takes `thing` out of its sector's and block's lists. Our
 * `P_UnsetThingPosition` (p_maputl.c). Its x and y must still be where
 * `setThingPosition` filed it: that's how the block is found when it's the
 * head of the block's list.
 */
export function unsetThingPosition(level: Placing, thing: Mobj): void {
  if (!(thing.flags & MF_NOSECTOR)) {
    if (thing.snext) thing.snext.sprev = thing.sprev;
    if (thing.sprev) thing.sprev.snext = thing.snext;
    else thing.subsector.sector.thinglist = thing.snext;
  }

  if (!(thing.flags & MF_NOBLOCKMAP)) {
    if (thing.bnext) thing.bnext.bprev = thing.bprev;
    if (thing.bprev) thing.bprev.bnext = thing.bnext;
    else {
      const block = blockIndex(level, thing.x, thing.y);
      if (block >= 0) level.blocklinks[block] = thing.bnext;
    }
  }
}

/**
 * Makes a mobj of type `info` at (x, y, z), files it and adds it to the
 * thinker list. Our `P_SpawnMobj` (p_mobj.c). `z` may be ONFLOORZ or
 * ONCEILINGZ, resolved once the thing knows its sector.
 *
 * Like vanilla, the floor and ceiling come from the one sector under the
 * centre, not from every line the box straddles; the first move fixes them.
 */
export function spawnMobj(world: World, x: number, y: number, z: number, info: MobjInfo): Mobj {
  const mobj = new Mobj(info);
  mobj.x = x;
  mobj.y = y;
  // VANILLA QUIRK: every spawn, even a lamp's or a bullet puff's, rolls
  // P_Random here, so the number of things spawned shifts every later roll.
  // Demos depend on it.
  mobj.lastlook = world.rng.pRandom() % MAXPLAYERS;

  setThingPosition(world.level, mobj);
  const sector = mobj.subsector.sector;
  mobj.floorz = sector.floorheight;
  mobj.ceilingz = sector.ceilingheight;
  if (z === ONFLOORZ) mobj.z = mobj.floorz;
  else if (z === ONCEILINGZ) mobj.z = (mobj.ceilingz - info.height) | 0;
  else mobj.z = z;

  world.thinkers.add(mobj);
  return mobj;
}

/**
 * The skill bit a map thing must have to appear: MTF_EASY (1) for skills
 * 1–2, MTF_NORMAL (2) for 3, MTF_HARD (4) for 4–5.
 */
function skillBit(skill: Skill): number {
  if (skill === sk_baby) return 1;
  if (skill === sk_nightmare) return 4;
  return 1 << (skill - 1);
}

/** What decides which map things a game spawns. */
type GameRules = Pick<World, 'skill' | 'netgame' | 'deathmatch'>;

/**
 * The type a THINGS record spawns as in a game with these rules, or null if
 * it doesn't belong: multiplayer-only things in single player, things
 * without this skill's bit, and keys (MF_NOTDMATCH) in deathmatch. The
 * filtering half of `P_SpawnMapThing`, in its order. Not for player or
 * deathmatch starts, which it doesn't check.
 */
function mapThingInfo(mthing: MapThing, rules: GameRules): MobjInfo | null {
  if (!rules.netgame && mthing.options & MTF_NOTSINGLE) return null;
  if (!(mthing.options & skillBit(rules.skill))) return null;
  const info = MAP_THING_INFO.get(mthing.type);
  if (!info) throw new Error(`P_SpawnMapThing: Unknown type ${mthing.type} at (${mthing.x}, ${mthing.y})`);
  if (rules.deathmatch && info.flags & MF_NOTDMATCH) return null;
  return info;
}

/** Deathmatch starts (11) and player starts (1–4) spawn no thing of their own. */
const isStart = (type: number): boolean => type === 11 || (type >= 1 && type <= 4);

/**
 * Spawns one THINGS record, if it belongs in this game, and returns the
 * mobj (null if nothing was spawned). Our `P_SpawnMapThing` (p_mobj.c).
 *
 * In order: deathmatch starts and player starts are only remembered (the
 * player spawns from its start in Lesson 35b); multiplayer-only things are
 * skipped in single player; then the skill bits; then keys in deathmatch.
 *
 * Not built: `-nomonsters`; the random start into the spawn state's
 * animation (`1 + P_Random() % tics`), which needs states (Lesson 36).
 */
export function spawnMapThing(world: World, mthing: MapThing): Mobj | null {
  if (mthing.type === 11) {
    if (world.deathmatchstarts.length < MAX_DEATHMATCH_STARTS) world.deathmatchstarts.push(mthing);
    return null;
  }
  if (mthing.type >= 1 && mthing.type <= 4) {
    world.playerstarts[mthing.type - 1] = mthing;
    return null;
  }

  const info = mapThingInfo(mthing, world);
  if (!info) return null;

  const z = info.flags & MF_SPAWNCEILING ? ONCEILINGZ : ONFLOORZ;
  const mobj = spawnMobj(world, mthing.x << FRACBITS, mthing.y << FRACBITS, z, info);
  mobj.spawnpoint = mthing;
  if (mobj.flags & MF_COUNTKILL) world.totalkills++;
  if (mobj.flags & MF_COUNTITEM) world.totalitems++;
  // VANILLA QUIRK: `ANG45 * (mthing->angle / 45)`: C's integer division
  // snaps every facing down to a multiple of 45°, so a thing at 100° faces 90°.
  mobj.angle = Math.imul(ANG45, Math.trunc(mthing.angle / 45)) >>> 0;
  if (mthing.options & MTF_AMBUSH) mobj.flags |= MF_AMBUSH;
  return mobj;
}

/** How many mobjs a map's things make, and how many count as kills and as items. */
export interface MapThingCounts {
  mobjs: number;
  kills: number;
  items: number;
}

/**
 * What `spawnMapThings` would spawn from `things` at `skill`, counted
 * without spawning anything (and so without rolling P_Random). For the
 * shell's per-skill overlay; vanilla has no such function.
 */
export function countMapThings(things: readonly MapThing[], skill: Skill, netgame = false, deathmatch = false): MapThingCounts {
  const counts = { mobjs: 0, kills: 0, items: 0 };
  for (const mthing of things) {
    const info = isStart(mthing.type) ? null : mapThingInfo(mthing, { skill, netgame, deathmatch });
    if (!info) continue;
    counts.mobjs++;
    if (info.flags & MF_COUNTKILL) counts.kills++;
    if (info.flags & MF_COUNTITEM) counts.items++;
  }
  return counts;
}

/** Spawns every map thing, in THINGS order: the spawning half of `P_LoadThings` (p_setup.c). */
export function spawnMapThings(world: World): void {
  for (const mthing of world.level.things) spawnMapThing(world, mthing);
}
