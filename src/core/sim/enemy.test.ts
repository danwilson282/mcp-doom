import { describe, expect, it, jest } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../test/helpers/doorMap';
import { mapLumps, type MapSectorSpec } from '../../../test/helpers/mapBuilder';
import { corridor, rowBoundary } from '../../../test/helpers/rowMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { playerAt, thingAt } from '../../../test/helpers/thingAt';
import { sk_medium, sk_nightmare } from '../game/skill';
import type { Level } from '../map/Level';
import { loadLevel } from '../map/Level';
import { ML_BLOCKING, ML_BLOCKMONSTERS, ML_SOUNDBLOCK, ML_TWOSIDED } from '../map/types';
import { Wad } from '../wad/Wad';
import { tryMove } from './map';
import { ANG180, ANG45, ANG90, toFineIndex } from '../math/angle';
import { pointToAngle2 } from '../math/pointToAngle';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { Random, rndtable } from '../math/random';
import { finecosine, finesine } from '../math/tables';
import {
  A_SkelFist,
  A_SkelMissile,
  A_SkelWhoosh,
  A_Tracer,
  TRACEANGLE,
  A_BruisAttack,
  A_FatAttack1,
  A_FatAttack2,
  A_FatAttack3,
  A_FatRaise,
  FATSPREAD,
  A_BspiAttack,
  A_Chase,
  A_CyberAttack,
  A_HeadAttack,
  A_TroopAttack,
  A_CPosAttack,
  A_Fall,
  A_Pain,
  A_Scream,
  A_XScream,
  A_CPosRefire,
  A_FaceTarget,
  A_Look,
  A_PosAttack,
  A_SargAttack,
  A_SpidRefire,
  A_SPosAttack,
  checkMeleeRange,
  checkMissileRange,
  DI_EAST,
  DI_NODIR,
  DI_NORTH,
  DI_NORTHEAST,
  DI_NORTHWEST,
  DI_SOUTH,
  DI_SOUTHEAST,
  DI_SOUTHWEST,
  DI_WEST,
  lookForPlayers,
  monsterStatus,
  move,
  newChaseDir,
  noiseAlert,
  tryWalk,
} from './enemy';
import { actions } from './actions';
import { BASETHRESHOLD, damageMobj } from './interaction';
import { MT_PLAYER, mobjinfo, mobjType, states } from './info';
import { Mobj } from './Mobj';
import { MELEERANGE } from './attack';
import { MF_AMBUSH, MF_INFLOAT, MF_JUSTATTACKED, MF_JUSTHIT, MF_SHADOW, MF_SHOOTABLE, MF_SOLID } from './mobjFlags';
import { FLOATSPEED } from './mobjMove';
import type { Player } from './player';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';

/** Room i's middle (x = 64i + 32, y = 40), standing on the floor: a player-sized body. */
const inRoom = (level: Level, i: number) => thingAt(level, 64 * i + 32, 40, { ceiling: 1024 });

/** Which rooms' sectors have `target` as their sound target. */
const heard = (level: Level, target: unknown): number[] =>
  level.sectors.flatMap((s, i) => (s.soundtarget === target ? [i] : []));

describe('noiseAlert (P_NoiseAlert / P_RecursiveSound): a noise floods through open lines', () => {
  it('every sector joined by open two-sided lines hears it, and remembers who made it', () => {
    const level = corridor([{}, {}, {}, {}]);
    const shooter = inRoom(level, 0);
    noiseAlert(level, shooter, shooter);
    expect(heard(level, shooter)).toEqual([0, 1, 2, 3]);
  });

  it('a shut door (no gap between floor and ceiling) stops it', () => {
    const level = corridor([{}, { ceiling: 0 }, {}]);
    const shooter = inRoom(level, 0);
    noiseAlert(level, shooter, shooter);
    // The line into the door has no gap, so neither the door nor the room beyond hears.
    expect(heard(level, shooter)).toEqual([0]);
  });

  it('a one-sided wall stops it', () => {
    const level = corridor([{}, {}, {}], { lines: { [rowBoundary(3, 0)]: { left: -1, flags: ML_BLOCKING } } });
    const shooter = inRoom(level, 0);
    noiseAlert(level, shooter, shooter);
    expect(heard(level, shooter)).toEqual([0]);
  });

  it('one sound-blocking line lets it through, a second one stops it', () => {
    const lines = { [rowBoundary(4, 0)]: { flags: ML_TWOSIDED | ML_SOUNDBLOCK }, [rowBoundary(4, 2)]: { flags: ML_TWOSIDED | ML_SOUNDBLOCK } };
    const level = corridor([{}, {}, {}, {}], { lines });
    const shooter = inRoom(level, 0);
    noiseAlert(level, shooter, shooter);
    expect(heard(level, shooter)).toEqual([0, 1, 2]);
    expect(level.sectors.map((s) => s.soundtraversed)).toEqual([1, 2, 2, 0]);
  });

  it('starts from the emitter, so a noise made in the middle floods both ways', () => {
    const level = corridor([{}, {}, {}]);
    const target = inRoom(level, 0);
    const emitter = inRoom(level, 1);
    noiseAlert(level, target, emitter);
    expect(heard(level, target)).toEqual([0, 1, 2]);
  });

  it('a sector reached with fewer sound blocks is flooded again, so the cheaper path wins', () => {
    // A second noise (a new validcount) floods afresh: the marks from the first don't block it.
    const level = corridor([{}, {}, {}], { lines: { [rowBoundary(3, 0)]: { flags: ML_TWOSIDED | ML_SOUNDBLOCK } } });
    const a = inRoom(level, 0);
    noiseAlert(level, a, a);
    const b = inRoom(level, 2);
    noiseAlert(level, b, b);
    expect(heard(level, b)).toEqual([0, 1, 2]);
    expect(level.sectors.map((s) => s.soundtraversed)).toEqual([2, 1, 1]);
  });
});

/** A world on a corridor of rooms (see `corridor`), with a fresh RNG. */
function scene(rooms: readonly Partial<MapSectorSpec>[], opts: Parameters<typeof corridor>[1] = {}): World {
  return newWorld(corridor(rooms, opts), sk_medium, new Random());
}

/** Player 1 at (x, y) map units, with a player's flags (shootable, and so on), in `world`'s player slot. */
function player(world: World, x: number, y: number): Player {
  const p = playerAt(world.level, x, y, { flags: mobjinfo[MT_PLAYER]!.flags, ceiling: 128 });
  world.players[0] = p;
  return p;
}

/** A monster of `type` spawned at (x, y) facing `angle`, set to look at player 1 first. */
function monster(world: World, type: string, x: number, y: number, angle = 0): Mobj {
  const mo = spawnMobj(world, toFixed(x), toFixed(y), ONFLOORZ, mobjinfo[mobjType(type)]!);
  mo.angle = angle;
  mo.lastlook = 0;
  return mo;
}

const stateName = (mo: Mobj): string => states[mo.state]!.name;

/** How many times `rng` has rolled P_Random so far (mod 256). */
const rolls = (rng: Random): number => rng.state.prndindex;

describe('lookForPlayers (P_LookForPlayers): a player in sight and in front', () => {
  it('a player ahead and in sight becomes the target', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40); // facing east, at the player
    expect(lookForPlayers(world, zombie, false)).toBe(true);
    expect(zombie.target).toBe(p.mo);
  });

  it('a player behind it is missed, unless allaround (a monster already awake looks everywhere)', () => {
    const world = scene([{}, {}, {}]);
    player(world, 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40, ANG180); // facing west, away
    expect(lookForPlayers(world, zombie, false)).toBe(false);
    expect(zombie.target).toBe(null);
    expect(lookForPlayers(world, zombie, true)).toBe(true);
  });

  it('…but one right behind it, within MELEERANGE (64), is noticed anyway', () => {
    const world = scene([{}, {}, {}]);
    player(world, 90, 40); // 58 units east
    const zombie = monster(world, 'MT_POSSESSED', 32, 40, ANG180);
    expect(lookForPlayers(world, zombie, false)).toBe(true);
  });

  it('a wall in between hides the player; so does being dead', () => {
    const walled = scene([{}, {}, {}], { lines: { [rowBoundary(3, 1)]: { left: -1, flags: ML_BLOCKING } } });
    player(walled, 160, 40);
    expect(lookForPlayers(walled, monster(walled, 'MT_POSSESSED', 32, 40), false)).toBe(false);

    const world = scene([{}, {}, {}]);
    player(world, 160, 40).health = 0;
    expect(lookForPlayers(world, monster(world, 'MT_POSSESSED', 32, 40), false)).toBe(false);
  });

  it('VANILLA QUIRK: with one player, a monster whose lastlook is 1 misses its first look', () => {
    // stop = lastlook − 1 = 0: the loop skips slots 1–3 (not in the game) and
    // reaches player 1's slot as the stop slot, so it gives up before looking.
    const world = scene([{}, {}, {}]);
    player(world, 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40);
    zombie.lastlook = 1;
    expect(lookForPlayers(world, zombie, false)).toBe(false);
    expect(zombie.lastlook).toBe(0);
    expect(lookForPlayers(world, zombie, false)).toBe(true);
  });
});

describe('A_Look: wake up to a noise in its sector, or to a player it sees', () => {
  it('asleep: nothing heard, nobody in view: stays in its spawn state', () => {
    const world = scene([{}, {}, {}]);
    player(world, 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40, ANG180);
    A_Look(zombie);
    expect(stateName(zombie)).toBe('S_POSS_STND');
    expect(zombie.target).toBe(null);
  });

  it('sees the player: targets them and goes to its see state (its walk)', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40);
    A_Look(zombie);
    expect(zombie.target).toBe(p.mo);
    expect(stateName(zombie)).toBe('S_POSS_RUN1');
  });

  it('hears a shot: wakes facing away, targeting whoever fired', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40, ANG180);
    noiseAlert(world.level, p.mo, p.mo);
    A_Look(zombie);
    expect(zombie.target).toBe(p.mo);
    expect(stateName(zombie)).toBe('S_POSS_RUN1');
  });

  it('an ambush (deaf) monster that hears a shot wakes only if it can see the shooter: any way it faces', () => {
    // A 100-high ledge between: the noise gets over it (there's a gap), sight doesn't.
    const world = scene([{}, { floor: 100 }, {}]);
    const p = player(world, 160, 40);
    const deaf = monster(world, 'MT_POSSESSED', 32, 40, ANG180);
    deaf.flags |= MF_AMBUSH;
    noiseAlert(world.level, p.mo, p.mo);
    A_Look(deaf);
    expect(stateName(deaf)).toBe('S_POSS_STND');

    const open = scene([{}, {}, {}]);
    const q = player(open, 160, 40);
    const deaf2 = monster(open, 'MT_POSSESSED', 32, 40, ANG180); // facing away
    deaf2.flags |= MF_AMBUSH;
    noiseAlert(open.level, q.mo, q.mo);
    A_Look(deaf2);
    expect(stateName(deaf2)).toBe('S_POSS_RUN1');
  });

  it('a sound target that can no longer be shot (dead) is ignored: back to looking', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40, ANG180);
    noiseAlert(world.level, p.mo, p.mo);
    p.mo.flags &= ~MF_SHOOTABLE;
    A_Look(zombie);
    expect(stateName(zombie)).toBe('S_POSS_STND');
  });

  it('the see sound: posit1–3 and bgsit1–2 pick one at random (a P_Random roll), others roll nothing', () => {
    // The see state's own A_Chase runs at once and rolls too: keep it out of the count.
    const chase = jest.spyOn(actions, 'A_Chase').mockImplementation(() => {});
    for (const [type, seeRolls] of [['MT_POSSESSED', 1], ['MT_TROOP', 1], ['MT_SERGEANT', 0]] as const) {
      const world = scene([{}, {}, {}]);
      player(world, 160, 40);
      const mo = monster(world, type, 32, 40);
      const spawnRolls = 1; // spawnMobj's lastlook roll
      A_Look(mo);
      expect(mo.target).not.toBe(null);
      expect(rolls(world.rng)).toBe(spawnRolls + seeRolls);
    }
    expect(chase).toHaveBeenCalledTimes(3);
    chase.mockRestore();
  });
});

/** Where `mo` is, in whole map units (and fractions, if any). */
const at = (mo: Mobj): [number, number] => [mo.x / 65536, mo.y / 65536];

describe('move (P_Move): one step of `speed` units along movedir', () => {
  it('a zombie (speed 8) steps 8 units east; on a diagonal, 8 × 47000/65536 on each axis', () => {
    const world = scene([{}, {}, {}]);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40);
    zombie.movedir = DI_EAST;
    expect(move(zombie)).toBe(true);
    expect(at(zombie)).toEqual([40, 40]);
    zombie.movedir = DI_NORTHEAST;
    expect(move(zombie)).toBe(true);
    expect([zombie.x, zombie.y]).toEqual([toFixed(40) + 8 * 47000, toFixed(40) + 8 * 47000]);
  });

  it('starts out facing east: a new mobj is all zeros, and DI_EAST is 0', () => {
    const world = scene([{}]);
    expect(monster(world, 'MT_POSSESSED', 32, 40).movedir).toBe(DI_EAST);
  });

  it('no direction: no move; a direction past 7: an error, as in vanilla', () => {
    const world = scene([{}]);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40);
    zombie.movedir = DI_NODIR;
    expect(move(zombie)).toBe(false);
    zombie.movedir = 9;
    expect(() => move(zombie)).toThrow(/Weird actor->movedir/);
  });

  it('a wall in the way: no move', () => {
    const world = scene([{}]);
    const zombie = monster(world, 'MT_POSSESSED', 40, 40); // box to x = 60; the east wall is at 64
    zombie.movedir = DI_EAST;
    expect(move(zombie)).toBe(false);
    expect(at(zombie)).toEqual([40, 40]);
  });

  it('a monster-blocking line (ML_BLOCKMONSTERS) stops monsters but not players', () => {
    const lines = { [rowBoundary(2, 0)]: { flags: ML_TWOSIDED | ML_BLOCKMONSTERS } };
    const world = scene([{}, {}], { lines });
    const zombie = monster(world, 'MT_POSSESSED', 40, 40);
    zombie.movedir = DI_EAST;
    expect(move(zombie)).toBe(false);
    const p = player(world, 40, 100);
    expect(tryMove(world.level, p.mo, toFixed(60), toFixed(100))).toBe(true);
  });

  it('walking puts its feet on the floor (it doesn’t fall like a player)', () => {
    const world = scene([{}]);
    const zombie = monster(world, 'MT_POSSESSED', 20, 40);
    zombie.z = toFixed(10);
    zombie.movedir = DI_EAST;
    move(zombie);
    expect(zombie.z).toBe(0);
  });

  it('a step too high for a floater: it fits height-wise, so it rises FLOATSPEED (4) towards the step instead', () => {
    const world = scene([{}, { floor: 40 }]);
    const caco = monster(world, 'MT_HEAD', 32, 64); // radius 31: the step east straddles the line
    caco.movedir = DI_EAST;
    expect(move(caco)).toBe(true);
    expect(at(caco)).toEqual([32, 64]);
    expect(caco.z).toBe(FLOATSPEED);
    expect(caco.flags & MF_INFLOAT).toBe(MF_INFLOAT);
    // A walker just stops.
    const zombie = monster(world, 'MT_POSSESSED', 50, 40);
    zombie.movedir = DI_EAST;
    expect(move(zombie)).toBe(false);
  });

  it('a floater may hang over a drop (MF_FLOAT counts as MF_DROPOFF); a walker may not', () => {
    const world = scene([{ floor: 40 }, {}]);
    const caco = monster(world, 'MT_HEAD', 32, 64);
    caco.movedir = DI_EAST;
    expect(move(caco)).toBe(true);
    expect(at(caco)).toEqual([40, 64]);
    expect(caco.flags & MF_INFLOAT).toBe(0); // a real move clears it
    const zombie = monster(world, 'MT_POSSESSED', 40, 40);
    zombie.movedir = DI_EAST;
    expect(move(zombie)).toBe(false);
  });

  it('a shut door in the way: the monster opens it (P_UseSpecialLine) and stops choosing a direction', () => {
    const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
    const zombie = monster(world, 'MT_POSSESSED', 104, 64); // box to 124: the step to 112 reaches the door at 128
    zombie.movedir = DI_EAST;
    expect(world.level.sectors[DOOR_SECTOR.door]!.specialdata).toBe(null);
    expect(move(zombie)).toBe(true);
    expect(world.level.sectors[DOOR_SECTOR.door]!.specialdata).not.toBe(null);
    expect(at(zombie)).toEqual([104, 64]); // it didn't move
    expect(zombie.movedir).toBe(DI_NODIR);
    expect(world.level.lines[DOOR_LINE.westFace]!.special).toBe(1);
  });

  it('a wall with no special: nothing to open, so blocked', () => {
    const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
    const zombie = monster(world, 'MT_POSSESSED', 24, 64, ANG180);
    zombie.movedir = DI_WEST; // the west wall at x = 0
    expect(move(zombie)).toBe(false);
    expect(zombie.movedir).toBe(DI_WEST);
  });
});

describe('tryWalk (P_TryWalk): a step, then how many more before choosing again', () => {
  it('moved: movecount = P_Random & 15; blocked: no roll', () => {
    const world = scene([{}]);
    const zombie = monster(world, 'MT_POSSESSED', 20, 40);
    zombie.movedir = DI_EAST;
    expect(tryWalk(zombie)).toBe(true);
    expect(zombie.movecount).toBe(rndtable[2]! & 15); // roll 1 was the spawn's lastlook
    zombie.x = toFixed(40);
    expect(tryWalk(zombie)).toBe(false);
    expect(rolls(world.rng)).toBe(2);
  });
});

describe('newChaseDir (P_NewChaseDir): pick a way towards the target, with fallbacks', () => {
  /** A zombie at (x, y) walking `olddir`, after a (non-solid) target at (tx, ty), in a fresh corridor `world`. */
  function chaser(world: World, x: number, y: number, tx: number, ty: number, olddir = DI_NODIR): Mobj {
    const zombie = monster(world, 'MT_POSSESSED', x, y);
    zombie.target = thingAt(world.level, tx, ty);
    zombie.movedir = olddir;
    return zombie;
  }

  it('no target is an error, as in vanilla', () => {
    const world = scene([{}]);
    const zombie = monster(world, 'MT_POSSESSED', 32, 64);
    expect(() => newChaseDir(zombie)).toThrow(/called with no target/);
  });

  it('target off on both axes: straight down the diagonal at it', () => {
    for (const [tx, ty, dir] of [
      [500, 100, DI_NORTHEAST],
      [-400, 100, DI_NORTHWEST],
      [-400, 20, DI_SOUTHWEST],
      [500, 20, DI_SOUTHEAST],
    ] as const) {
      const world = scene([{}, {}, {}]);
      const zombie = chaser(world, 96, 64, tx, ty);
      newChaseDir(zombie);
      expect(zombie.movedir).toBe(dir);
    }
  });

  it('within 10 units on one axis, that axis doesn’t count: a target almost due north is due north', () => {
    const world = scene([{}]);
    const zombie = chaser(world, 32, 40, 37, 500);
    newChaseDir(zombie);
    expect(zombie.movedir).toBe(DI_NORTH);
  });

  it('the diagonal blocked: the bigger axis first (here east), then the other', () => {
    // Against the north wall (box top 125): north-east is blocked, east isn't.
    const world = scene([{}, {}, {}]);
    const zombie = chaser(world, 32, 105, 160, 125);
    newChaseDir(zombie);
    expect(zombie.movedir).toBe(DI_EAST);
    expect(zombie.movecount).toBe(rndtable[3]! & 15); // rolls: spawn, the swap roll (109: no swap), movecount
  });

  it('…unless the swap roll is over 200: then the other axis first', () => {
    // A barrel north-east blocks the diagonal only: east and north are both open.
    // Rolls: spawn (barrel 8, zombie 109), then the swap roll.
    const plain = scene([{}, {}, {}]);
    monster(plain, 'MT_BARREL', 66, 74);
    const zombie = chaser(plain, 32, 40, 160, 100);
    newChaseDir(zombie); // swap roll 220: over 200, so north first
    expect(zombie.movedir).toBe(DI_NORTH);

    const shifted = scene([{}, {}, {}]);
    monster(shifted, 'MT_BARREL', 66, 74);
    const z2 = chaser(shifted, 32, 40, 160, 100);
    for (let i = 0; i < 3; i++) shifted.rng.pRandom(); // swap roll 149: no swap, the bigger axis (east) first
    newChaseDir(z2);
    expect(z2.movedir).toBe(DI_EAST);
  });

  it('never straight back the way it came while there’s another way: carries on along its old direction', () => {
    // Walking west, target due east: east is the turnaround, so it keeps going west.
    const world = scene([{}, {}, {}]);
    const zombie = chaser(world, 96, 64, 500, 64, DI_WEST);
    newChaseDir(zombie);
    expect(zombie.movedir).toBe(DI_WEST);
  });

  it('nothing towards the target and the old way blocked: a sweep of every direction, its order a P_Random & 1', () => {
    // Against the east wall, target due east behind it, walking east.
    // Rolls: spawn (8), swap (109), sweep 220: even, so south-east → east: south-east blocked, south open.
    const world = scene([{}]);
    const zombie = chaser(world, 40, 64, 500, 64, DI_EAST);
    newChaseDir(zombie);
    expect(zombie.movedir).toBe(DI_SOUTH);
    // One roll on, the sweep roll is 222: even again. Two on: 241, odd: east → south-east, so north-east, then north.
    const odd = scene([{}]);
    const z2 = chaser(odd, 40, 64, 500, 64, DI_EAST);
    odd.rng.pRandom();
    odd.rng.pRandom();
    newChaseDir(z2);
    expect(z2.movedir).toBe(DI_NORTH);
  });

  it('turning right round is the last resort; and with nowhere at all to go, DI_NODIR', () => {
    // In the north-east corner, walking east, a barrel just south: only west is free.
    const world = scene([{}]);
    monster(world, 'MT_BARREL', 40, 75);
    const zombie = chaser(world, 40, 108, 500, 108, DI_EAST);
    newChaseDir(zombie);
    expect(zombie.movedir).toBe(DI_WEST);

    const boxed = scene([{}]);
    monster(boxed, 'MT_BARREL', 40, 75);
    monster(boxed, 'MT_BARREL', 5, 108);
    const z2 = chaser(boxed, 40, 108, 500, 108, DI_EAST);
    newChaseDir(z2);
    expect(z2.movedir).toBe(DI_NODIR);
  });
});

describe('A_Chase: the walk', () => {
  /** An awake zombie at (x, y) in its walk, after player 1 at (px, py), walking `movedir` with `movecount` steps to go. */
  function awake(world: World, x: number, y: number, px: number, py: number, movedir = DI_EAST, movecount = 5): Mobj {
    const p = player(world, px, py);
    const zombie = monster(world, 'MT_POSSESSED', x, y);
    zombie.target = p.mo;
    zombie.movedir = movedir;
    zombie.movecount = movecount;
    return zombie;
  }

  it('counts reactiontime down, a tic of chasing at a time, to 0', () => {
    const world = scene([{}, {}, {}]);
    const zombie = awake(world, 32, 40, 160, 40);
    expect(zombie.reactiontime).toBe(8);
    A_Chase(zombie);
    expect(zombie.reactiontime).toBe(7);
    zombie.reactiontime = 0;
    A_Chase(zombie);
    expect(zombie.reactiontime).toBe(0);
  });

  it('turns 45° a call towards its movedir, after snapping to the nearest 45° below', () => {
    const world = scene([{}, {}, {}]);
    const zombie = awake(world, 32, 40, 160, 40, DI_NORTH);
    zombie.angle = 0x10000000; // 22.5°: snapped to 0
    A_Chase(zombie);
    expect(zombie.angle).toBe(ANG45);
    A_Chase(zombie);
    expect(zombie.angle).toBe(ANG90);
    A_Chase(zombie);
    expect(zombie.angle).toBe(ANG90);
  });

  it('turns the short way round: from east to south-east is clockwise', () => {
    const world = scene([{}, {}, {}]);
    const zombie = awake(world, 32, 64, 160, 64, DI_SOUTHEAST);
    A_Chase(zombie);
    expect(zombie.angle).toBe(0xe0000000);
  });

  it('steps along movedir while movecount lasts, then picks a new direction', () => {
    const world = scene([{}, {}, {}]);
    const zombie = awake(world, 32, 64, 160, 64, DI_NORTH, 1);
    A_Chase(zombie); // movecount 1 → 0: step north
    expect(at(zombie)).toEqual([32, 72]);
    A_Chase(zombie); // 0 → −1: time to choose: due east
    expect(zombie.movedir).toBe(DI_EAST);
    expect(at(zombie)).toEqual([40, 72]);
  });

  it('a blocked step: picks a new direction there and then', () => {
    const world = scene([{}, {}, {}]);
    const zombie = awake(world, 32, 105, 160, 40, DI_NORTH, 5); // the north wall is right there
    A_Chase(zombie);
    expect(zombie.movedir).toBe(DI_SOUTHEAST);
  });

  it('no target, or one that can’t be shot: looks all round for a player; if none, back to its spawn state', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40, ANG180); // facing away
    zombie.state = mobjinfo[zombie.type]!.seestate;
    A_Chase(zombie);
    expect(zombie.target).toBe(p.mo); // allaround: seen behind its back

    p.mo.flags &= ~MF_SHOOTABLE;
    p.health = 0;
    A_Chase(zombie);
    expect(stateName(zombie)).toBe('S_POSS_STND');
  });

  it('just attacked (MF_JUSTATTACKED): no second attack; it clears the flag and picks a direction instead of walking on', () => {
    const world = scene([{}, {}, {}]);
    const zombie = awake(world, 32, 64, 160, 64, DI_NORTH, 5);
    zombie.flags |= MF_JUSTATTACKED;
    A_Chase(zombie);
    expect(zombie.flags & MF_JUSTATTACKED).toBe(0);
    expect(zombie.movedir).toBe(DI_EAST); // newChaseDir, and its first step
    expect(at(zombie)).toEqual([40, 64]);
  });

  it('…except on nightmare, where it doesn’t even stop to choose', () => {
    const world = scene([{}, {}, {}]);
    world.skill = sk_nightmare;
    const zombie = awake(world, 32, 64, 160, 64, DI_NORTH, 5);
    zombie.flags |= MF_JUSTATTACKED;
    A_Chase(zombie);
    expect(zombie.movedir).toBe(DI_NORTH);
    expect(at(zombie)).toEqual([32, 64]);
  });

  it('mutters (its active sound) when P_Random comes up under 3: a roll every call, even with sound not built', () => {
    const world = scene([{}, {}, {}]);
    const zombie = awake(world, 32, 64, 160, 64, DI_EAST, 5);
    const before = rolls(world.rng);
    A_Chase(zombie); // a plain step: no other roll
    expect(rolls(world.rng)).toBe(before + 1);
  });
});

// Below, who targets whom is compared with ===, not toBe(mobj): on a failure Jest
// would print both mobjs, and with them the whole linked world, for minutes.

describe('the grudge wears off (threshold in A_Chase and A_Look)', () => {
  /** A zombie in the west room holding a grudge of `threshold` against an imp in the east room, a wall between if `walled`; player 1 beside it. */
  function grudge(threshold: number, { walled = false, netgame = false } = {}): { world: World; zombie: Mobj; imp: Mobj; p: Player } {
    const lines = walled ? { [rowBoundary(3, 1)]: { left: -1, flags: ML_BLOCKING } } : {};
    const world = newWorld(corridor([{}, {}, {}], { lines }), sk_medium, new Random(), netgame);
    const p = player(world, 100, 100);
    const imp = monster(world, 'MT_TROOP', 160, 40);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40);
    zombie.target = imp;
    zombie.threshold = threshold;
    zombie.movecount = 5; // no attack yet
    return { world, zombie, imp, p };
  }

  it('A_Chase counts it down by 1 a call, and stops at 0', () => {
    const { zombie, imp } = grudge(2);
    const seen = [1, 2, 3].map(() => {
      A_Chase(zombie);
      return zombie.threshold;
    });
    expect(seen).toEqual([1, 0, 0]);
    expect(zombie.target === imp).toBe(true); // the grudge is over, but it doesn’t change target by itself
  });

  it('its enemy dead: the grudge ends at once, and it looks for a player again', () => {
    const { world, zombie, imp, p } = grudge(BASETHRESHOLD);
    damageMobj(world, imp, 60);
    A_Chase(zombie);
    expect(zombie.threshold).toBe(0);
    expect(zombie.target === p.mo).toBe(true);
  });

  it('in a netgame, the grudge over and its target out of sight, it looks for a player it can see', () => {
    const { zombie, p } = grudge(0, { walled: true, netgame: true });
    A_Chase(zombie);
    expect(zombie.target === p.mo).toBe(true);
  });

  it('…not while the grudge lasts, nor with the target in sight, nor in single player', () => {
    for (const [threshold, opts] of [[5, { walled: true, netgame: true }], [0, { netgame: true }], [0, { walled: true }]] as const) {
      const { zombie, imp } = grudge(threshold, opts);
      A_Chase(zombie);
      expect(zombie.target === imp).toBe(true);
    }
  });

  it('A_Look clears it: “any shot will wake up”', () => {
    const { zombie, p } = grudge(50);
    p.health = 0; // nobody to see
    A_Look(zombie);
    expect(zombie.threshold).toBe(0);
  });
});

describe('pain and death: A_Pain, A_Scream, A_XScream, A_Fall', () => {
  it('A_Scream picks a zombie’s or an imp’s scream at random (a P_Random roll); others have one scream and roll nothing', () => {
    const world = scene([{}]);
    const used = (['MT_POSSESSED', 'MT_SHOTGUY', 'MT_CHAINGUY', 'MT_TROOP', 'MT_SERGEANT', 'MT_WOLFSS', 'MT_BARREL'] as const).map((type) => {
      const mo = monster(world, type, 32, 40);
      const before = rolls(world.rng);
      A_Scream(mo);
      return rolls(world.rng) - before;
    });
    expect(used).toEqual([1, 1, 1, 1, 0, 0, 0]);
  });

  it('A_Pain and A_XScream (the gibbed squelch) only make a sound: no roll', () => {
    const world = scene([{}]);
    const mo = monster(world, 'MT_POSSESSED', 32, 40);
    const before = rolls(world.rng);
    A_Pain(mo);
    A_XScream(mo);
    expect(rolls(world.rng)).toBe(before);
  });

  it('A_Fall: not solid any more, nothing else changed', () => {
    const mo = monster(scene([{}]), 'MT_POSSESSED', 32, 40);
    const { flags } = mo;
    A_Fall(mo);
    expect(mo.flags).toBe(flags & ~MF_SOLID);
  });

  it('a dying zombie blocks the way until its third death frame, then you can walk over the corpse', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 40, 64);
    const zombie = monster(world, 'MT_POSSESSED', 96, 64);
    damageMobj(world, zombie, 20);
    const over = (): boolean => tryMove(world.level, p.mo, toFixed(80), toFixed(64));
    while (stateName(zombie) !== 'S_POSS_DIE3') {
      expect(over()).toBe(false);
      world.thinkers.run();
    }
    expect(over()).toBe(true);
  });
});

describe('infighting: nobody wrote it, it falls out of the grudge', () => {
  it('a zombie’s bullet, meant for the player, hits an imp in the way: the imp turns on the zombie, and wins', () => {
    const world = scene([{}, {}, {}, {}]);
    const p = player(world, 224, 64);
    const zombie = monster(world, 'MT_POSSESSED', 32, 64);
    const imp = monster(world, 'MT_TROOP', 96, 64, ANG180);
    zombie.target = p.mo;
    imp.target = p.mo;
    while (imp.health === 60) A_PosAttack(zombie); // sprayed shots, until one hits
    expect(imp.target === zombie).toBe(true);
    expect(imp.threshold).toBe(BASETHRESHOLD - 1); // woken by it, so its first A_Chase ran already
    expect(p.health).toBe(100);

    zombie.health = 200; // enough to survive the first blow: the one that kills sets no target
    for (let tic = 0; tic < 35 * 60 && zombie.health > 0; tic++) {
      world.thinkers.run();
      if (zombie.health < 200) expect(zombie.target === imp).toBe(true); // it fights back
    }
    expect(zombie.health).toBeLessThanOrEqual(0);
  });

  it('an imp’s fireball doesn’t hurt another imp, so imps don’t fall out over one; a zombie’s bullet does hurt a zombie', () => {
    const world = scene([{}, {}, {}, {}]);
    const p = player(world, 224, 64);
    const [thrower, imp] = [monster(world, 'MT_TROOP', 32, 64), monster(world, 'MT_TROOP', 128, 64)];
    thrower.target = p.mo;
    A_TroopAttack(thrower);
    for (let tic = 0; tic < 20; tic++) for (const t of world.thinkers) if (t instanceof Mobj && t.info.name === 'MT_TROOPSHOT') t.think();
    expect([imp.health, imp.target]).toEqual([60, null]);

    const [shooter, zombie] = [monster(world, 'MT_POSSESSED', 32, 100), monster(world, 'MT_POSSESSED', 96, 100)];
    shooter.target = zombie;
    A_PosAttack(shooter);
    while (zombie.health === 20) A_PosAttack(shooter);
    expect(zombie.target === shooter || zombie.health <= 0).toBe(true);
  });
});

describe('A_FaceTarget: turn to face the target', () => {
  it('turns straight at it, and isn’t an ambush monster any more', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 160, 100);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40);
    zombie.flags |= MF_AMBUSH;
    zombie.target = p.mo;
    A_FaceTarget(zombie);
    expect(zombie.angle).toBe(pointToAngle2(zombie.x, zombie.y, p.mo.x, p.mo.y));
    expect(zombie.flags & MF_AMBUSH).toBe(0);
  });

  it('a shadowy target (MF_SHADOW: partial invisibility) throws its aim off by (P_Random − P_Random) << 21', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 160, 100);
    p.mo.flags |= MF_SHADOW;
    const zombie = monster(world, 'MT_POSSESSED', 32, 40); // roll 1: 8
    zombie.target = p.mo;
    A_FaceTarget(zombie);
    const straight = pointToAngle2(zombie.x, zombie.y, p.mo.x, p.mo.y);
    expect(zombie.angle).toBe((straight + ((rndtable[2]! - rndtable[3]!) << 21)) >>> 0);
  });

  it('no target: nothing happens', () => {
    const world = scene([{}]);
    const zombie = monster(world, 'MT_POSSESSED', 32, 40, ANG90);
    A_FaceTarget(zombie);
    expect(zombie.angle).toBe(ANG90);
  });
});

describe('monsterStatus: the debug views’ list of monsters (not vanilla)', () => {
  it('lists every living monster in thinker order: type, where (map units), state, whether it’s awake (not in a look state), and who it’s after', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 160, 40);
    const asleep = monster(world, 'MT_POSSESSED', 32, 40, ANG180);
    monster(world, 'MT_BARREL', 96, 100); // not a monster
    const imp = monster(world, 'MT_TROOP', 96, 40);
    const dead = monster(world, 'MT_POSSESSED', 120, 100);
    dead.health = 0;
    imp.target = p.mo;
    imp.state = mobjinfo[imp.type]!.seestate;
    expect(monsterStatus(world.thinkers)).toEqual([
      { type: 'MT_POSSESSED', x: 32, y: 40, state: 'S_POSS_STND', awake: false, target: null },
      { type: 'MT_TROOP', x: 96, y: 40, state: 'S_TROO_RUN1', awake: true, target: 'MT_PLAYER' },
    ]);
    expect(asleep.target).toBe(null);
  });
});

describe('checkMeleeRange (P_CheckMeleeRange): close enough to bite, and in sight', () => {
  it('in reach under MELEERANGE − 20 + the target’s radius: 60 units from a player (radius 16)', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 100, 40);
    const near = monster(world, 'MT_SERGEANT', 41, 40); // 59 away
    near.target = p.mo;
    expect(checkMeleeRange(near)).toBe(true);
    const edge = monster(world, 'MT_SERGEANT', 40, 100); // 60 across, 60 up: approx distance 90
    edge.target = p.mo;
    expect(checkMeleeRange(edge)).toBe(false);
    const sixty = monster(world, 'MT_SERGEANT', 40, 40);
    sixty.target = p.mo;
    expect(checkMeleeRange(sixty)).toBe(false); // exactly 60: not under
  });

  it('no target, or a wall in the way: no', () => {
    const world = scene([{}, {}], { lines: { [rowBoundary(2, 0)]: { left: -1, flags: ML_BLOCKING } } });
    const demon = monster(world, 'MT_SERGEANT', 40, 40);
    expect(checkMeleeRange(demon)).toBe(false);
    demon.target = player(world, 80, 40).mo; // 40 away, through the wall at 64
    expect(checkMeleeRange(demon)).toBe(false);
  });
});

describe('checkMissileRange (P_CheckMissileRange): shoot from here?', () => {
  /** A corridor 20 rooms long (1280 units); a `type` at x = 32 with player 1 at x = 32 + `dist`, both at y = 40. */
  function range(type: string, dist: number): { world: World; mo: Mobj } {
    const world = scene(Array.from({ length: 20 }, () => ({ ceiling: 256 })));
    const p = player(world, 32 + dist, 40);
    const mo = monster(world, type, 32, 40);
    mo.target = p.mo;
    mo.reactiontime = 0;
    return { world, mo };
  }

  it('the roll: P_Random (109 here) under the distance − 64, − 128 more with no melee attack, means not this time', () => {
    // A zombie has no melee attack: dist = d − 192.
    expect(checkMissileRange(range('MT_POSSESSED', 292).mo)).toBe(true); // 100: 109 isn't under it
    expect(checkMissileRange(range('MT_POSSESSED', 302).mo)).toBe(false); // 110
    expect(checkMissileRange(range('MT_POSSESSED', 150).mo)).toBe(true); // negative: always
    // An imp has a claw: only the 64 comes off.
    expect(checkMissileRange(range('MT_TROOP', 164).mo)).toBe(true); // 100
    expect(checkMissileRange(range('MT_TROOP', 174).mo)).toBe(false); // 110
  });

  it('capped at 200, so even from far off a P_Random over 200 fires', () => {
    const { world, mo } = range('MT_POSSESSED', 1200);
    for (let i = 0; i < 2; i++) world.rng.pRandom(); // next roll: rndtable[4] = 222
    expect(checkMissileRange(mo)).toBe(true);
  });

  it('per type: lost souls, the cyberdemon and the mastermind halve it; the cyberdemon caps at 160', () => {
    // None of the three has a melee attack: dist = (d − 192) / 2.
    expect(checkMissileRange(range('MT_SPIDER', 400).mo)).toBe(true); // 104
    expect(checkMissileRange(range('MT_SPIDER', 420).mo)).toBe(false); // 114
    expect(checkMissileRange(range('MT_SKULL', 400).mo)).toBe(true);
    expect(checkMissileRange(range('MT_SKULL', 420).mo)).toBe(false);
    // From far off the mastermind is capped at 200 and the cyberdemon at 160: a roll of 161 tells them apart.
    for (const [type, fires] of [['MT_SPIDER', false], ['MT_CYBORG', true]] as const) {
      const { world, mo } = range(type, 1200);
      for (let i = 0; i < 22; i++) world.rng.pRandom(); // next: rndtable[24]
      expect(rndtable[24]).toBe(161);
      expect(checkMissileRange(mo)).toBe(fires);
    }
  });

  it('per type: a revenant won’t fire closer than 196 (after the 64), then halves; an arch-vile not beyond 14 × 64', () => {
    expect(checkMissileRange(range('MT_UNDEAD', 250).mo)).toBe(false); // 186 < 196
    expect(checkMissileRange(range('MT_UNDEAD', 270).mo)).toBe(true); // 206 → 103
    // The arch-vile has no melee attack: d − 192 > 896 is out of range, whatever the roll.
    const far = range('MT_VILE', 896 + 192 + 1);
    for (let i = 0; i < 2; i++) far.world.rng.pRandom(); // 222: over the cap
    expect(checkMissileRange(far.mo)).toBe(false);
    const vile = range('MT_VILE', 896 + 192);
    for (let i = 0; i < 2; i++) vile.world.rng.pRandom();
    expect(checkMissileRange(vile.mo)).toBe(true);
  });

  it('not before reactiontime runs out, unless just hurt (MF_JUSTHIT, cleared): then it fights back at once', () => {
    const { mo } = range('MT_POSSESSED', 1200);
    mo.reactiontime = 8;
    expect(checkMissileRange(mo)).toBe(false);
    mo.flags |= MF_JUSTHIT;
    expect(checkMissileRange(mo)).toBe(true);
    expect(mo.flags & MF_JUSTHIT).toBe(0);
  });

  it('out of sight: never, and no roll', () => {
    const world = scene([{}, {}], { lines: { [rowBoundary(2, 0)]: { left: -1, flags: ML_BLOCKING } } });
    const zombie = monster(world, 'MT_POSSESSED', 32, 40);
    zombie.target = player(world, 96, 40).mo;
    zombie.flags |= MF_JUSTHIT;
    expect(checkMissileRange(zombie)).toBe(false);
    expect(rolls(world.rng)).toBe(1);
  });
});

describe('A_Chase’s attacks: melee first, then missile', () => {
  /** An awake `type` at (x, 40), its reactiontime spent, after player 1 at (px, 40), walking east with `movecount` steps to go. */
  function ready(type: string, x: number, px: number, movecount = 0): { world: World; mo: Mobj } {
    const world = scene([{}, {}, {}, {}, {}]);
    const p = player(world, px, 40);
    const mo = monster(world, type, x, 40);
    mo.target = p.mo;
    mo.reactiontime = 0;
    mo.movecount = movecount;
    return { world, mo };
  }

  it('in reach: a demon goes to its melee state', () => {
    const { mo } = ready('MT_SERGEANT', 32, 80);
    A_Chase(mo);
    expect(stateName(mo)).toBe('S_SARG_ATK1');
  });

  it('no movecount left and the roll says fire: a zombie goes to its missile state, and remembers it attacked', () => {
    const { mo } = ready('MT_POSSESSED', 32, 160); // 128 away: always fires
    A_Chase(mo);
    expect(stateName(mo)).toBe('S_POSS_ATK1');
    expect(mo.flags & MF_JUSTATTACKED).toBe(MF_JUSTATTACKED);
    expect(at(mo)).toEqual([32, 40]); // no step
  });

  it('steps left to walk (movecount): it walks on instead, below nightmare', () => {
    const { mo } = ready('MT_POSSESSED', 32, 160, 3);
    A_Chase(mo);
    expect(stateName(mo)).toBe('S_POSS_STND'); // unchanged (the test put it straight in its spawn state): no attack
    expect(at(mo)).toEqual([40, 40]);
    const night = ready('MT_POSSESSED', 32, 160, 3);
    night.world.skill = sk_nightmare;
    A_Chase(night.mo);
    expect(stateName(night.mo)).toBe('S_POSS_ATK1');
  });

  it('the reactiontime runs out at the top of the call, so a monster can fire on the same call its last tic of waiting ends', () => {
    const { mo } = ready('MT_POSSESSED', 32, 160);
    mo.reactiontime = 1;
    A_Chase(mo);
    expect(stateName(mo)).toBe('S_POSS_ATK1');
  });

  it('having just attacked, it walks (a new direction) and doesn’t attack, even in reach', () => {
    const { mo } = ready('MT_SERGEANT', 32, 80);
    mo.flags |= MF_JUSTATTACKED;
    A_Chase(mo);
    expect(stateName(mo)).not.toBe('S_SARG_ATK1');
    expect(mo.flags & MF_JUSTATTACKED).toBe(0);
  });

  it('a monster with no ranged attack (the demon) out of reach just walks', () => {
    const { mo } = ready('MT_SERGEANT', 32, 200);
    A_Chase(mo);
    expect(stateName(mo)).toBe('S_SARG_STND');
    expect(at(mo)[0]).toBeGreaterThan(32);
  });
});

describe('the bullet attacks: A_PosAttack, A_CPosAttack, A_SPosAttack', () => {
  /** A `type` at (32, 40) facing away, after player 1 at (72, 40): 40 units east. */
  function gunman(type: string): { world: World; mo: Mobj; p: Player } {
    const world = scene([{}, {}, {}]);
    const p = player(world, 72, 40);
    const mo = monster(world, type, 32, 40, ANG180);
    mo.target = p.mo;
    return { world, mo, p };
  }
  const things = (world: World, name: string) => [...world.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === name && !t.removed);

  it('a zombie turns to its target and fires one bullet: (P_Random − P_Random) << 20 off, ((P_Random % 5) + 1) × 3 damage', () => {
    const { world, mo, p } = gunman('MT_POSSESSED');
    A_PosAttack(mo);
    expect(mo.angle).toBe(0); // faced the target (A_FaceTarget)
    // Rolls after the spawn's: jitter 109 − 220 (about −10°, still on target at 40 units), damage 222 % 5 + 1 = 3, × 3.
    expect(p.health).toBe(100 - 9);
    expect(p.mo.health).toBe(100 - 9);
    expect(things(world, 'MT_BLOOD')).toHaveLength(1);
  });

  it('a chaingunner’s shot is the same single bullet', () => {
    const { mo, p } = gunman('MT_CHAINGUY');
    A_CPosAttack(mo);
    expect(p.health).toBe(100 - 9);
  });

  it('a shotgunner fires three pellets, each its own jitter and damage', () => {
    const { world, mo, p } = gunman('MT_SHOTGUY');
    A_SPosAttack(mo);
    const hits = things(world, 'MT_BLOOD').length + things(world, 'MT_PUFF').length;
    expect(hits).toBe(3);
    const taken = 100 - p.health;
    expect(taken % 3).toBe(0);
    expect(taken).toBeGreaterThanOrEqual(3);
    expect(taken).toBeLessThanOrEqual(45);
  });

  it('no target: nothing happens, and no rolls', () => {
    const { world, mo } = gunman('MT_POSSESSED');
    mo.target = null;
    A_PosAttack(mo);
    A_SPosAttack(mo);
    expect(rolls(world.rng)).toBe(1);
  });
});

describe('the refire checks: A_CPosRefire (P_Random < 40 keeps firing), A_SpidRefire (< 10)', () => {
  /** A `type` mid-burst at (32, 40), after player 1 at (160, 40), with a wall between if `walled`. */
  function burst(type: string, walled: boolean): { world: World; mo: Mobj } {
    const lines = walled ? { [rowBoundary(3, 0)]: { left: -1, flags: ML_BLOCKING } } : {};
    const world = scene([{}, {}, {}], { lines });
    const p = player(world, 160, 40);
    const mo = monster(world, type, 32, 40);
    mo.target = p.mo;
    mo.state = mobjinfo[mo.type]!.missilestate;
    return { world, mo };
  }

  it('target still in sight: keeps firing (stays in its attack)', () => {
    const { mo } = burst('MT_CHAINGUY', false);
    A_CPosRefire(mo);
    expect(stateName(mo)).toBe('S_CPOS_ATK1');
  });

  it('target out of sight: back to walking, unless the roll (under 40) says fire on regardless', () => {
    const { mo } = burst('MT_CHAINGUY', true); // roll 109: checks, can't see
    A_CPosRefire(mo);
    expect(stateName(mo)).toBe('S_CPOS_RUN1');
    const lucky = burst('MT_CHAINGUY', true);
    for (let i = 0; i < 10; i++) lucky.world.rng.pRandom(); // next roll: rndtable[12] = 16
    A_CPosRefire(lucky.mo);
    expect(stateName(lucky.mo)).toBe('S_CPOS_ATK1');
  });

  it('a dead target: back to walking', () => {
    const { mo } = burst('MT_CHAINGUY', false);
    mo.target!.health = 0;
    A_CPosRefire(mo);
    expect(stateName(mo)).toBe('S_CPOS_RUN1');
  });

  it('the mastermind keeps on regardless only under 10: 16 isn’t enough', () => {
    const { world, mo } = burst('MT_SPIDER', true);
    for (let i = 0; i < 10; i++) world.rng.pRandom(); // 16
    A_SpidRefire(mo);
    expect(stateName(mo)).toBe('S_SPID_RUN1');
  });
});

describe('A_SargAttack: the demon’s bite', () => {
  it('still in reach when the jaws close: ((P_Random % 10) + 1) × 4 damage', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 90, 40);
    const demon = monster(world, 'MT_SERGEANT', 32, 40, ANG180);
    demon.target = p.mo;
    A_SargAttack(demon);
    expect(demon.angle).toBe(0);
    expect(p.health).toBe(100 - ((109 % 10) + 1) * 4); // 60
  });

  it('stepped back out of reach: it bites the air, and rolls nothing', () => {
    const world = scene([{}, {}, {}]);
    const p = player(world, 100, 40);
    const demon = monster(world, 'MT_SERGEANT', 32, 40);
    demon.target = p.mo;
    A_SargAttack(demon);
    expect(p.health).toBe(100);
    expect(rolls(world.rng)).toBe(1);
  });
});

describe('claw or throw: A_TroopAttack, A_HeadAttack, A_BruisAttack; and the throwers A_BspiAttack, A_CyberAttack', () => {
  /** A `type` at (32, 40) facing away, after player 1 at (px, 40), in a corridor with room for the big ones. */
  function attacker(type: string, px: number): { world: World; mo: Mobj; p: Player } {
    const world = scene([{ ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }]);
    const p = player(world, px, 40);
    const mo = monster(world, type, 32, 40, ANG180);
    mo.target = p.mo;
    return { world, mo, p };
  }
  const SHOTS = ['MT_TROOPSHOT', 'MT_HEADSHOT', 'MT_BRUISERSHOT', 'MT_ARACHPLAZ', 'MT_ROCKET', 'MT_FATSHOT', 'MT_TRACER'];
  /** The projectiles in the world, by type. */
  const missiles = (world: World): string[] =>
    [...world.thinkers].flatMap((t) => (t instanceof Mobj && !t.removed && SHOTS.includes(t.info.name) ? [t.info.name] : []));

  for (const [action, type, shot, clawDamage] of [
    [A_TroopAttack, 'MT_TROOP', 'MT_TROOPSHOT', ((109 % 8) + 1) * 3],
    [A_HeadAttack, 'MT_HEAD', 'MT_HEADSHOT', ((109 % 6) + 1) * 10],
    [A_BruisAttack, 'MT_BRUISER', 'MT_BRUISERSHOT', ((109 % 8) + 1) * 10],
    [A_BruisAttack, 'MT_KNIGHT', 'MT_BRUISERSHOT', ((109 % 8) + 1) * 10],
  ] as const) {
    it(`${type}: in reach it claws (${clawDamage} with the next roll, 109) and throws nothing`, () => {
      const { world, mo, p } = attacker(type, type === 'MT_HEAD' || type === 'MT_BRUISER' || type === 'MT_KNIGHT' ? 80 : 75);
      action(mo);
      expect(p.health).toBe(100 - clawDamage);
      expect(missiles(world)).toEqual([]);
    });

    it(`${type}: out of reach it throws a ${shot} at the target`, () => {
      const { world, mo, p } = attacker(type, 200);
      action(mo);
      expect(p.health).toBe(100);
      expect(missiles(world)).toEqual([shot]);
    });
  }

  it('the imp and cacodemon turn to face first; the baron and knight don’t (their earlier frames did)', () => {
    const imp = attacker('MT_TROOP', 200);
    A_TroopAttack(imp.mo);
    expect(imp.mo.angle).toBe(0);
    const baron = attacker('MT_BRUISER', 200);
    A_BruisAttack(baron.mo);
    expect(baron.mo.angle).toBe(ANG180);
  });

  it('the arachnotron throws plasma and the cyberdemon a rocket, at any range, facing first', () => {
    const spider = attacker('MT_BABY', 200);
    A_BspiAttack(spider.mo);
    expect(missiles(spider.world)).toEqual(['MT_ARACHPLAZ']);
    expect(spider.mo.angle).toBe(0);
    const cyber = attacker('MT_CYBORG', 240);
    A_CyberAttack(cyber.mo);
    expect(missiles(cyber.world)).toEqual(['MT_ROCKET']);
  });

  it('no target: none of them does anything', () => {
    for (const action of [A_TroopAttack, A_HeadAttack, A_BruisAttack, A_BspiAttack, A_CyberAttack]) {
      const { world, mo } = attacker('MT_TROOP', 200);
      mo.target = null;
      action(mo);
      expect(missiles(world)).toEqual([]);
      expect(rolls(world.rng)).toBe(1);
    }
  });
});

describe('the mancubus: A_FatRaise, A_FatAttack1–3 (FATSPREAD = ANG90 / 8)', () => {
  /** A mancubus at (32, 40) facing away, after player 1 at (240, 100). */
  function fatso(): { world: World; mo: Mobj; aim: number } {
    const world = scene([{ ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }]);
    const p = player(world, 240, 100);
    const mo = monster(world, 'MT_FATSO', 32, 40, ANG180);
    mo.target = p.mo;
    return { world, mo, aim: pointToAngle2(mo.x, mo.y, p.mo.x, p.mo.y) };
  }
  /** Each fireball's angle relative to the aim, and whether its momentum points along it. */
  function fan(world: World, aim: number): number[] {
    const balls = [...world.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_FATSHOT');
    for (const b of balls) {
      const fine = toFineIndex(b.angle);
      expect([b.momx, b.momy]).toEqual([FixedMul(b.info.speed, finecosine[fine]!), FixedMul(b.info.speed, finesine[fine]!)]);
    }
    return balls.map((b) => ((b.angle - aim) | 0) / FATSPREAD);
  }

  it('A_FatRaise only turns to face the target (and would play its roar)', () => {
    const { mo, aim } = fatso();
    A_FatRaise(mo);
    expect(mo.angle).toBe(aim);
  });

  it('A_FatAttack1: one fireball straight at the target, one 11.25° to its left; the mancubus turns left too', () => {
    const { world, mo, aim } = fatso();
    A_FatAttack1(mo);
    expect(fan(world, aim)).toEqual([0, 1]);
    expect(mo.angle).toBe((aim + FATSPREAD) >>> 0);
  });

  it('A_FatAttack2: straight, and 22.5° to the right; the mancubus turns right', () => {
    const { world, mo, aim } = fatso();
    A_FatAttack2(mo);
    expect(fan(world, aim)).toEqual([0, -2]);
    expect(mo.angle).toBe((aim - FATSPREAD) >>> 0);
  });

  it('A_FatAttack3: 5.6° either side', () => {
    const { world, mo, aim } = fatso();
    A_FatAttack3(mo);
    expect(fan(world, aim)).toEqual([-0.5, 0.5]);
    expect(mo.angle).toBe(aim);
  });

  it('every fireball keeps the climb P_SpawnMissile gave it, though only the angle changed', () => {
    const { world, mo } = fatso();
    A_FatAttack1(mo);
    const [a, b] = [...world.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_FATSHOT');
    expect(a!.momz).toBe(b!.momz);
  });
});

describe('the revenant: A_SkelWhoosh, A_SkelFist, A_SkelMissile', () => {
  function revenant(px: number): { world: World; mo: Mobj; p: Player } {
    const world = scene([{ ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }]);
    const p = player(world, px, 40);
    const mo = monster(world, 'MT_UNDEAD', 32, 40, ANG180);
    mo.target = p.mo;
    return { world, mo, p };
  }

  it('the wind-up (A_SkelWhoosh) only turns it to face the target', () => {
    const { mo, p } = revenant(200);
    A_SkelWhoosh(mo);
    expect(mo.angle).toBe(0);
    expect(p.health).toBe(100);
  });

  it('the punch (A_SkelFist): ((P_Random % 10) + 1) × 6 if still in reach, nothing (no roll) if not', () => {
    const near = revenant(80);
    A_SkelFist(near.mo);
    expect(near.p.health).toBe(100 - ((109 % 10) + 1) * 6);
    const far = revenant(200);
    A_SkelFist(far.mo);
    expect(far.p.health).toBe(100);
    expect(rolls(far.world.rng)).toBe(1);
  });

  it('the rocket (A_SkelMissile): thrown from 16 higher (48 up), a step further out, chasing the target', () => {
    const { world, mo, p } = revenant(240);
    A_SkelMissile(mo);
    const rocket = [...world.thinkers].find((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_TRACER')!;
    expect(mo.z).toBe(0); // back down
    expect(rocket.tracer).toBe(p.mo);
    expect(rocket.target).toBe(mo);
    // 208 units at 10 a tic: 20 tics; from 16 up to 0, −16/20 a tic.
    expect(rocket.momz).toBe(Math.trunc(toFixed(-16) / 20));
    expect(rocket.z).toBe(toFixed(48) + (rocket.momz >> 1));
    // VANILLA QUIRK: the extra step is written into x and y without refiling the rocket in the blockmap.
    expect(rocket.x).toBe(toFixed(32) + (rocket.momx >> 1) + rocket.momx);
  });
});

describe('A_Tracer: the revenant’s rocket steers every 4th gametic', () => {
  /** A revenant rocket at (100, 40, 32) heading `angle`, chasing player 1 at (300, 40) on the floor; gametic `gametic`. */
  function rocket(angle: number, gametic = 4): { world: World; mo: Mobj; p: Player } {
    const world = scene([{ ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }, { ceiling: 256 }]);
    const p = player(world, 300, 40);
    const mo = spawnMobj(world, toFixed(100), toFixed(40), toFixed(32), mobjinfo[mobjType('MT_TRACER')]!);
    mo.angle = angle;
    mo.tracer = p.mo;
    world.gametic = gametic;
    return { world, mo, p };
  }
  const of = (world: World, name: string) => [...world.thinkers].filter((t): t is Mobj => t instanceof Mobj && !t.removed && t.info.name === name);

  it('on a gametic not divisible by 4: nothing at all, not even a roll', () => {
    const { world, mo } = rocket(ANG90, 5);
    A_Tracer(mo);
    expect(mo.angle).toBe(ANG90);
    expect(rolls(world.rng)).toBe(1); // the rocket’s spawn only
  });

  it('turns at most TRACEANGLE (0xC000000, about 16.9°) towards the target, and flies along the new angle', () => {
    const { mo } = rocket(ANG90); // heading north, the target due east: turn right
    A_Tracer(mo);
    expect(mo.angle).toBe((ANG90 - TRACEANGLE) >>> 0);
    const fine = toFineIndex(mo.angle);
    expect([mo.momx, mo.momy]).toEqual([FixedMul(mo.info.speed, finecosine[fine]!), FixedMul(mo.info.speed, finesine[fine]!)]);
    const left = rocket(0xc0000000); // heading south: turn left
    A_Tracer(left.mo);
    expect(left.mo.angle).toBe((0xc0000000 + TRACEANGLE) >>> 0);
  });

  it('within one turn of the target: snaps straight onto it', () => {
    const { mo } = rocket(0x08000000);
    A_Tracer(mo);
    expect(mo.angle).toBe(0);
  });

  it('nudges its climb 1/8 a tic towards the target’s middle (feet + 40)', () => {
    // 200 units at 10: 20 tics; (0 + 40 − 32) / 20 is above a momz of 0: up.
    const { mo } = rocket(0);
    A_Tracer(mo);
    expect(mo.momz).toBe(FRACUNIT / 8);
    const high = rocket(0);
    high.mo.z = toFixed(100);
    A_Tracer(high.mo);
    expect(high.mo.momz).toBe(-FRACUNIT / 8);
  });

  it('leaves a puff on itself and a smoke trail where it was a tic ago, rising', () => {
    const { world, mo } = rocket(0);
    mo.momx = toFixed(10);
    A_Tracer(mo);
    expect(of(world, 'MT_PUFF')).toHaveLength(1);
    const [smoke] = of(world, 'MT_SMOKE');
    expect([smoke!.x, smoke!.y, smoke!.momz]).toEqual([toFixed(90), toFixed(40), FRACUNIT]);
  });

  it('VANILLA QUIRK: the puff reads the last hitscan’s range, so after a punch it’s a spark-less S_PUFF3', () => {
    const { world, mo } = rocket(0);
    world.level.attackrange = MELEERANGE;
    A_Tracer(mo);
    expect(stateName(of(world, 'MT_PUFF')[0]!)).toBe('S_PUFF3');
  });

  it('a dead (or no) target: the smoke still, but no steering', () => {
    const { mo, p } = rocket(ANG90);
    p.mo.health = 0;
    A_Tracer(mo);
    expect(mo.angle).toBe(ANG90);
  });
});
