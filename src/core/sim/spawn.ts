// Bringing map objects into the world. Our slice of p_mobj.c (P_SpawnMobj,
// P_SpawnPlayer, P_SpawnMapThing). Filing them where they can be found is
// in map.ts.
import { sk_baby, sk_nightmare, type Skill } from '../game/skill';
import { type SoundEvent, startSound } from '../audio/sounds';
import type { Level } from '../map/Level';
import { MTF_AMBUSH, MTF_NOTSINGLE } from '../map/loadThings';
import type { Line, MapThing } from '../map/types';
import { ANG45 } from '../math/angle';
import { FRACBITS } from '../math/fixed';
import type { Random } from '../math/random';
import { checkPosition, setThingPosition } from './map';
import { infoForDoomednum, MT_PLAYER, type MobjInfo, mobjinfo, mobjType } from './info';
import { Mobj, type MobjWorld } from './Mobj';
import { MF_AMBUSH, MF_COUNTITEM, MF_COUNTKILL, MF_NOTDMATCH, MF_SPAWNCEILING } from './mobjFlags';
import { embody, newPlayer, type Player, PST_LIVE } from './player';
import { removeMobj } from './mobjState';
import { setupPsprites } from './pspr';
import { type Ceiling, MAXCEILINGS } from './specials/ceilings';
import { touchSpecialThing } from './interaction';
import { crossSpecialLine } from './specials/crossing';
import { shootSpecialLine } from './specials/shoot';
import { useSpecialLine } from './specials/use';
import { MAXPLATS, type Plat } from './specials/plats';
import { type Button, emptyButton, MAXBUTTONS } from './specials/switches';
import { ThinkerList } from './thinkers';

/** The lost soul: a monster that isn't counted as a kill. */
const MT_SKULL = mobjType('MT_SKULL');

/** Most players in a game (doomdef.h). */
export const MAXPLAYERS = 4;
/** Most deathmatch starts a map may have (p_setup.c); the rest are ignored. */
export const MAX_DEATHMATCH_STARTS = 10;

/** `spawnMobj`'s z for "on the floor" (p_mobj.h): MININT. */
export const ONFLOORZ = -0x80000000;
/** `spawnMobj`'s z for "hanging from the ceiling" (p_mobj.h): MAXINT. */
export const ONCEILINGZ = 0x7fffffff;

/** Which way out of a level was taken. */
export type LevelExit = 'normal' | 'secret';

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
  /** `-nomonsters` (`nomonsters`, d_main.c): no monsters spawn. For trying a map's mechanics in peace. */
  nomonsters: boolean;
  /** Monsters and items to find: the end-of-level tally's 100% (Lesson 52b). */
  totalkills: number;
  totalitems: number;
  /** Secret sectors to find (special 9), counted by `spawnSpecials`: the tally's secrets 100%. */
  totalsecret: number;
  /** Each player's start (THINGS types 1–4), or null if the map has none. */
  playerstarts: (MapThing | null)[];
  /** Deathmatch starts (type 11), up to MAX_DEATHMATCH_STARTS. */
  deathmatchstarts: MapThing[];
  /** Which of the four players are in the game (`playeringame`): only player 1 so far. */
  playeringame: boolean[];
  /** Each player, once spawned at their start (`players`, with `mo` set), or null. */
  players: (Player | null)[];
  /** The lit buttons' slots (`buttonlist`, MAXBUTTONS of them): textures to flip back. */
  buttonlist: Button[];
  /**
   * Tics run in this level (`leveltime`, p_tick.c), counted by the game
   * after each tic's thinkers: the view bob's clock, and when a crusher bites.
   */
  leveltime: number;
  /**
   * Tics run since the game started (`gametic`), copied in by the game at
   * the start of each tic: the homing rocket steers on it (`A_Tracer`), not
   * on `leveltime`. 0 for a world no game drives.
   */
  gametic: number;
  /**
   * The running ceilings (`activeceilings`, MAXCEILINGS slots), so a line
   * can find the crushers with its tag to stop or restart them.
   */
  activeceilings: (Ceiling | null)[];
  /**
   * The running lifts (`activeplats`, MAXPLATS slots), so a line can find
   * the lifts with its tag to stop or restart them.
   */
  activeplats: (Plat | null)[];
  /**
   * How tall the wall texture called `name` is (fixed): vanilla's
   * `textureheight[]`, which the renderer's texture loading fills in and
   * the raise-to-texture floor reads. The platform hands it in with the
   * level (`Game#loadLevel`); without it, measuring is an error.
   */
  textureheight: (name: string) => number;
  /**
   * The map number (`gamemap`): 1–32 for MAPxx, the x of ExMx. Monsters
   * telefrag only on MAP30. 0 for a world no game drives.
   */
  gamemap: number;
  /**
   * An exit was used in this tic (`G_ExitLevel`, `G_SecretExitLevel`), or
   * null. Only a note: the level is still running, so the game acts on it
   * at the start of the next tic (vanilla's `gameaction`). The last exit
   * used in a tic wins.
   */
  exit: LevelExit | null;
  /**
   * The scrolling walls (`linespeciallist`): lines with special 48, found
   * by `spawnSpecials` when the level starts and slid by `updateSpecials`
   * every tic.
   */
  linespeciallist: Line[];
  /** The sounds asked for (`startSound`), in order. The game empties it each tic; the platform plays them. */
  sounds: SoundEvent[];
}

/**
 * An empty world on `level`: no thinkers, nothing spawned yet. Points the
 * level's `crossSpecialLine` hook at this world, so walk-over lines can
 * start lifts and doors in it, its `touchSpecialThing` hook at the
 * pickups, its `useSpecialLine` hook at the switches, for monsters that
 * bump into doors, and its `shootSpecialLine` hook at the gun lines.
 */
export function newWorld(level: Level, skill: Skill, rng: Random, netgame = false, deathmatch = false): World {
  const world: World = {
    level,
    thinkers: new ThinkerList(),
    rng,
    skill,
    netgame,
    deathmatch,
    nomonsters: false,
    totalkills: 0,
    totalitems: 0,
    totalsecret: 0,
    playerstarts: [null, null, null, null],
    deathmatchstarts: [],
    playeringame: [true, false, false, false],
    players: [null, null, null, null],
    buttonlist: Array.from({ length: MAXBUTTONS }, emptyButton),
    leveltime: 0,
    gametic: 0,
    activeceilings: Array<Ceiling | null>(MAXCEILINGS).fill(null),
    activeplats: Array<Plat | null>(MAXPLATS).fill(null),
    textureheight: (name) => {
      throw new Error(`no wall textures loaded: can't measure ${JSON.stringify(name)}`);
    },
    gamemap: 0,
    exit: null,
    linespeciallist: [],
    sounds: [],
  };
  level.crossSpecialLine = (line, side, thing) => crossSpecialLine(world, line, side, thing);
  level.touchSpecialThing = (special, toucher) => touchSpecialThing(world, special, toucher);
  level.useSpecialLine = (thing, line, side) => useSpecialLine(world, thing, line, side);
  level.shootSpecialLine = (thing, line) => shootSpecialLine(world, thing, line);
  return world;
}

/**
 * Makes a mobj of type `info` at (x, y, z), files it and adds it to the
 * thinker list. Our `P_SpawnMobj` (p_mobj.c). `z` may be ONFLOORZ or
 * ONCEILINGZ, resolved once the thing knows its sector.
 *
 * Like vanilla, the floor and ceiling come from the one sector under the
 * centre, not from every line the box straddles; the first move fixes them.
 */
export function spawnMobj(world: MobjWorld, x: number, y: number, z: number, info: MobjInfo): Mobj {
  const mobj = new Mobj(info);
  mobj.level = world.level;
  mobj.world = world;
  mobj.x = x;
  mobj.y = y;
  if (world.skill === sk_nightmare) mobj.reactiontime = 0;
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
 * Spawns a player at their start (THINGS type 1–4): an `MT_PLAYER` mobj on
 * the floor there, joined to a fresh `Player` (`newPlayer`: full health,
 * eyes VIEWHEIGHT up), with its pistol coming up from the bottom of the
 * screen (`setupPsprites`). Our `P_SpawnPlayer` (p_mobj.c). Players not in the game get nothing.
 * Returns the player, or null.
 *
 * Like any spawn it rolls P_Random and joins the thinker list, in THINGS
 * order, so the body moves in its turn among the other things.
 *
 * `viewz` is set here so a frame can be drawn before the first tic;
 * vanilla leaves it to the first `P_CalcHeight`.
 *
 * A player already in `world.players` and alive keeps everything and gets a
 * new body (`embody`): that's how you arrive from the last level. Otherwise
 * it's a fresh one (`newPlayer`).
 *
 * VANILLA QUIRK: a map with two starts for the same player gives them two
 * bodies. The last one is steered; the others stand there as "voodoo
 * dolls", and hurting one hurts the player.
 *
 * Not built: the colour translations of players 2–4, the status bar's start (the game does it: `Game#startLevel`).
 */
export function spawnPlayer(world: World, mthing: MapThing): Player | null {
  const n = mthing.type - 1;
  if (!world.playeringame[n]) return null;

  const mo = spawnMobj(world, mthing.x << FRACBITS, mthing.y << FRACBITS, ONFLOORZ, mobjinfo[MT_PLAYER]!);
  // VANILLA QUIRK: `ANG45 * (mthing->angle / 45)`, as for every map thing.
  mo.angle = Math.imul(ANG45, Math.trunc(mthing.angle / 45)) >>> 0;
  const kept = world.players[n];
  const player = kept?.playerstate === PST_LIVE ? embody(kept, mo) : newPlayer(mo);
  // Setup gun psprite.
  setupPsprites(world, player);
  world.players[n] = player;
  return player;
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
type GameRules = Pick<World, 'skill' | 'netgame' | 'deathmatch'> & Partial<Pick<World, 'nomonsters'>>;

/**
 * The type a THINGS record spawns as in a game with these rules, or null if
 * it doesn't belong: multiplayer-only things in single player, things
 * without this skill's bit, keys (MF_NOTDMATCH) in deathmatch, and
 * monsters with -nomonsters. The
 * filtering half of `P_SpawnMapThing`, in its order. Not for player or
 * deathmatch starts, which it doesn't check.
 */
function mapThingInfo(mthing: MapThing, rules: GameRules): MobjInfo | null {
  if (!rules.netgame && mthing.options & MTF_NOTSINGLE) return null;
  if (!(mthing.options & skillBit(rules.skill))) return null;
  const info = infoForDoomednum(mthing.type);
  if (!info) throw new Error(`P_SpawnMapThing: Unknown type ${mthing.type} at (${mthing.x}, ${mthing.y})`);
  if (rules.deathmatch && info.flags & MF_NOTDMATCH) return null;
  // Don't spawn any monsters if -nomonsters. (Lost souls aren't kills, so they're named.)
  if (rules.nomonsters && (info.type === MT_SKULL || info.flags & MF_COUNTKILL)) return null;
  return info;
}

/** Deathmatch starts (11) and player starts (1–4) spawn no thing of their own. */
const isStart = (type: number): boolean => type === 11 || (type >= 1 && type <= 4);

/**
 * Spawns one THINGS record, if it belongs in this game, and returns the
 * mobj (null if nothing was spawned). Our `P_SpawnMapThing` (p_mobj.c).
 *
 * In order: deathmatch starts are only remembered; player starts are
 * remembered and, outside deathmatch, spawn that player (`spawnPlayer`),
 * returning its body; multiplayer-only things are skipped in single player;
 * then the skill bits; then keys in deathmatch; then monsters with -nomonsters.
 *
 * Then each animated thing starts a random number of tics into its spawn
 * state (`1 + P_Random() % tics`), rolling P_Random a second time.
 *
 */
export function spawnMapThing(world: World, mthing: MapThing): Mobj | null {
  if (mthing.type === 11) {
    if (world.deathmatchstarts.length < MAX_DEATHMATCH_STARTS) world.deathmatchstarts.push(mthing);
    return null;
  }
  if (mthing.type >= 1 && mthing.type <= 4) {
    world.playerstarts[mthing.type - 1] = mthing;
    // In deathmatch, players spawn at random deathmatch starts instead (not built).
    return world.deathmatch ? null : (spawnPlayer(world, mthing)?.mo ?? null);
  }

  const info = mapThingInfo(mthing, world);
  if (!info) return null;

  const z = info.flags & MF_SPAWNCEILING ? ONCEILINGZ : ONFLOORZ;
  const mobj = spawnMobj(world, mthing.x << FRACBITS, mthing.y << FRACBITS, z, info);
  mobj.spawnpoint = mthing;
  // Start a random way into the first state, so a room of torches doesn't
  // flicker in step. Only map things: a thing spawned in play starts at the top.
  if (mobj.tics > 0) mobj.tics = 1 + (world.rng.pRandom() % mobj.tics);
  if (mobj.flags & MF_COUNTKILL) world.totalkills++;
  if (mobj.flags & MF_COUNTITEM) world.totalitems++;
  // VANILLA QUIRK: `ANG45 * (mthing->angle / 45)`: C's integer division
  // snaps every facing down to a multiple of 45°, so a thing at 100° faces 90°.
  mobj.angle = Math.imul(ANG45, Math.trunc(mthing.angle / 45)) >>> 0;
  if (mthing.options & MTF_AMBUSH) mobj.flags |= MF_AMBUSH;
  return mobj;
}

/**
 * Brings a dead monster back, on nightmare: a new one of its type where the
 * map first put it, with fog there and where the body lay, and the body
 * removed. Nothing happens if something solid is on the spot: the body goes
 * on rolling its dice (`mobjThinker`). Our `P_NightmareRespawn` (p_mobj.c).
 *
 * It isn't added to `totalkills`, so killing it again takes the end-of-level
 * kills past 100%.
 *
 * VANILLA QUIRK: a monster the map didn't place has an empty spawn point,
 * so it comes back at (0, 0), facing east, if there's room there.
 */
export function nightmareRespawn(mobj: Mobj): void {
  const { world, spawnpoint } = mobj;
  const x = (spawnpoint?.x ?? 0) << FRACBITS;
  const y = (spawnpoint?.y ?? 0) << FRACBITS;
  // Something is occupying its position?
  if (!checkPosition(world.level, mobj, x, y)) return;

  // Fog at the old spot because of the removal of the body, and at the new one.
  const fog = mobjinfo[mobjType('MT_TFOG')]!;
  startSound(world, spawnMobj(world, mobj.x, mobj.y, mobj.subsector.sector.floorheight, fog), 'telept');
  startSound(world, spawnMobj(world, x, y, ONFLOORZ, fog), 'telept');

  const z = mobj.info.flags & MF_SPAWNCEILING ? ONCEILINGZ : ONFLOORZ;
  const mo = spawnMobj(world, x, y, z, mobj.info);
  mo.spawnpoint = spawnpoint;
  mo.angle = Math.imul(ANG45, Math.trunc((spawnpoint?.angle ?? 0) / 45)) >>> 0;
  if (spawnpoint && spawnpoint.options & MTF_AMBUSH) mo.flags |= MF_AMBUSH;
  mo.reactiontime = 18;
  removeMobj(mobj);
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
 * shell's per-skill overlay; vanilla has no such function. The mobjs
 * include player 1's body (outside deathmatch), as only player 1 plays.
 */
export function countMapThings(things: readonly MapThing[], skill: Skill, netgame = false, deathmatch = false): MapThingCounts {
  const counts = { mobjs: 0, kills: 0, items: 0 };
  for (const mthing of things) {
    if (mthing.type === 1 && !deathmatch) counts.mobjs++;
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
