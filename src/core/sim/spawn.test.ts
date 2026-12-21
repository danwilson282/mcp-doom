import { describe, expect, it } from '@jest/globals';
import { mapLumps, type MapThingSpec } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { sk_baby, sk_easy, sk_hard, sk_medium, sk_nightmare, type Skill, SKILLS } from '../game/skill';
import { MTF_AMBUSH, MTF_EASY, MTF_HARD, MTF_NORMAL, MTF_NOTSINGLE } from '../map/loadThings';
import type { MapThing, Sector } from '../map/types';
import { ANG45, ANG90, ANG180 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { Random, rndtable } from '../math/random';
import { Wad } from '../wad/Wad';
import { MAP_THING_INFO, type MobjInfo } from './mapThingInfo';
import { Mobj } from './Mobj';
import { MF_AMBUSH, MF_NOBLOCKMAP, MF_NOSECTOR } from './mobjFlags';
import {
  countMapThings,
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

const F = FRACUNIT;
const BARREL = MAP_THING_INFO.get(2035)!;

/** The two-room fixture (west room floor 0, east room floor 24, ceilings 128) with these things. */
const levelWith = (things: MapThingSpec[] = []): Level =>
  loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, things }))), 'MAP01');

/** A mobj of type `info` at (x, y) in map units, not linked anywhere yet. */
function mobjAt(x: number, y: number, info: MobjInfo = BARREL): Mobj {
  const mo = new Mobj(info);
  mo.x = x * F;
  mo.y = y * F;
  return mo;
}

/** A sector's thing list, first to last, as x positions in map units. */
function sectorList(sector: Sector): number[] {
  const xs: number[] = [];
  for (let mo = sector.thinglist; mo; mo = mo.snext) xs.push(mo.x / F);
  return xs;
}

/** A block's thing list (by index into blocklinks), first to last, as x positions in map units. */
function blockList(level: Level, block: number): number[] {
  const xs: number[] = [];
  for (let mo = level.blocklinks[block] ?? null; mo; mo = mo.bnext) xs.push(mo.x / F);
  return xs;
}

describe('setThingPosition (P_SetThingPosition)', () => {
  it('finds the subsector under the centre and pushes the thing onto the front of its sector list', () => {
    const level = levelWith();
    const [a, b, c] = [mobjAt(32, 32), mobjAt(64, 64), mobjAt(192, 64)];
    for (const mo of [a, b, c]) setThingPosition(level, mo);
    expect(a.subsector.sector).toBe(level.sectors[0]);
    expect(c.subsector.sector).toBe(level.sectors[1]);
    expect(sectorList(level.sectors[0]!)).toEqual([64, 32]); // newest first
    expect(sectorList(level.sectors[1]!)).toEqual([192]);
    expect([b.sprev, b.snext, a.sprev]).toEqual([null, a, b]);
  });

  it('pushes it onto the front of the list of the one block its centre is in', () => {
    // Blocks are 128 wide from (-8, -8): x 32 and 64 are column 0, x 192 column 1.
    const level = levelWith();
    for (const mo of [mobjAt(32, 32), mobjAt(64, 64), mobjAt(192, 64)]) setThingPosition(level, mo);
    expect(blockList(level, 0)).toEqual([64, 32]);
    expect(blockList(level, 1)).toEqual([192]);
    expect(level.blocklinks[0]!.bnext!.bprev).toBe(level.blocklinks[0]);
  });

  it('MF_NOSECTOR keeps it out of the sector list and MF_NOBLOCKMAP out of the blockmap', () => {
    const level = levelWith();
    const noSector = mobjAt(32, 32, { ...BARREL, flags: MF_NOSECTOR });
    const noBlock = mobjAt(64, 64, { ...BARREL, flags: MF_NOBLOCKMAP });
    setThingPosition(level, noSector);
    setThingPosition(level, noBlock);
    expect(noSector.subsector.sector).toBe(level.sectors[0]); // still knows where it is
    expect(sectorList(level.sectors[0]!)).toEqual([64]);
    expect(blockList(level, 0)).toEqual([32]);
  });

  it('a thing off the blockmap grid is in no block', () => {
    const level = levelWith();
    const mo = mobjAt(-100, 64); // left of the grid's origin; still in the west room's leaf
    setThingPosition(level, mo);
    expect([mo.bnext, mo.bprev]).toEqual([null, null]);
    expect(level.blocklinks.every((m) => m === null)).toBe(true);
  });
});

describe('unsetThingPosition (P_UnsetThingPosition)', () => {
  it('unlinks from the middle, the front and the back of both lists', () => {
    const level = levelWith();
    const [a, b, c] = [mobjAt(16, 16), mobjAt(32, 32), mobjAt(48, 48)];
    for (const mo of [a, b, c]) setThingPosition(level, mo); // lists: c b a
    unsetThingPosition(level, b);
    expect(sectorList(level.sectors[0]!)).toEqual([48, 16]);
    expect(blockList(level, 0)).toEqual([48, 16]);
    unsetThingPosition(level, c);
    expect(sectorList(level.sectors[0]!)).toEqual([16]);
    expect(blockList(level, 0)).toEqual([16]);
    unsetThingPosition(level, a);
    expect(level.sectors[0]!.thinglist).toBeNull();
    expect(level.blocklinks[0]).toBeNull();
  });

  it('moving a thing is unset, change x and y, set: it ends up in the new sector and block', () => {
    const level = levelWith();
    const mo = mobjAt(64, 64);
    setThingPosition(level, mo);
    unsetThingPosition(level, mo);
    mo.x = 192 * F;
    setThingPosition(level, mo);
    expect(sectorList(level.sectors[0]!)).toEqual([]);
    expect(sectorList(level.sectors[1]!)).toEqual([192]);
    expect(blockList(level, 0)).toEqual([]);
    expect(blockList(level, 1)).toEqual([192]);
  });
});

/** A world on the two-room map, at this skill, single player. */
const worldWith = (things: MapThingSpec[] = [], skill: Skill = sk_medium): World =>
  newWorld(levelWith(things), skill, new Random());

/** A THINGS record: on every skill unless `options` says otherwise. */
const thing = (type: number, x = 64, y = 64, extra: Partial<MapThing> = {}): MapThing => ({
  x,
  y,
  angle: 0,
  type,
  options: MTF_EASY | MTF_NORMAL | MTF_HARD,
  ...extra,
});

describe('spawnMobj (P_SpawnMobj)', () => {
  it("copies the type's body and look, files it, and stands it on the floor of the sector it is in", () => {
    const world = worldWith();
    const mo = spawnMobj(world, 192 * F, 64 * F, ONFLOORZ, BARREL);
    expect([mo.radius, mo.height, mo.flags, mo.sprite, mo.frame]).toEqual([
      BARREL.radius,
      BARREL.height,
      BARREL.flags,
      BARREL.sprite,
      BARREL.frame,
    ]);
    expect([mo.floorz, mo.ceilingz, mo.z]).toEqual([24 * F, 128 * F, 24 * F]); // the east room
    expect(world.level.sectors[1]!.thinglist).toBe(mo);
    expect([...world.thinkers]).toEqual([mo]);
  });

  it('ONCEILINGZ hangs it its own height below the ceiling; any other z is used as given', () => {
    const world = worldWith();
    const gore = MAP_THING_INFO.get(50)!; // 84 tall
    expect(spawnMobj(world, 64 * F, 64 * F, ONCEILINGZ, gore).z).toBe((128 - 84) * F);
    expect(spawnMobj(world, 64 * F, 64 * F, 40 * F, BARREL).z).toBe(40 * F);
  });

  it('rolls P_Random once per spawn, for lastlook (which player a monster looks at first)', () => {
    const world = worldWith();
    const a = spawnMobj(world, 64 * F, 64 * F, ONFLOORZ, BARREL);
    const b = spawnMobj(world, 64 * F, 64 * F, ONFLOORZ, BARREL);
    expect(world.rng.state.prndindex).toBe(2);
    expect([a.lastlook, b.lastlook]).toEqual([rndtable[1]! % 4, rndtable[2]! % 4]);
  });
});

describe('spawnMapThing (P_SpawnMapThing)', () => {
  it('makes a mobj from the record: fixed position, spawn point kept', () => {
    const world = worldWith();
    const mt = thing(2035, 32, 96);
    const mo = spawnMapThing(world, mt)!;
    expect([mo.x, mo.y, mo.info.name]).toEqual([32 * F, 96 * F, 'MT_BARREL']);
    expect(mo.spawnpoint).toBe(mt);
  });

  it('VANILLA QUIRK: the angle is rounded down to a multiple of 45° (ANG45 × (angle / 45))', () => {
    const world = worldWith();
    const facing = (angle: number): number => spawnMapThing(world, thing(2035, 64, 64, { angle }))!.angle;
    expect([90, 100, 44, 180, 359].map(facing)).toEqual([ANG90, ANG90, 0, ANG180, (7 * ANG45) >>> 0]);
  });

  it('MTF_AMBUSH becomes MF_AMBUSH', () => {
    const world = worldWith();
    expect(spawnMapThing(world, thing(3001, 64, 64, { options: MTF_NORMAL | MTF_AMBUSH }))!.flags & MF_AMBUSH).toBe(MF_AMBUSH);
    expect(spawnMapThing(world, thing(3001))!.flags & MF_AMBUSH).toBe(0);
  });

  it('skill bits: easy for skills 1–2, normal for 3, hard for 4–5', () => {
    const spawnsOn = (options: number): boolean[] =>
      SKILLS.map((skill) => spawnMapThing(worldWith([], skill), thing(2035, 64, 64, { options })) !== null);
    expect(spawnsOn(MTF_EASY)).toEqual([true, true, false, false, false]);
    expect(spawnsOn(MTF_NORMAL)).toEqual([false, false, true, false, false]);
    expect(spawnsOn(MTF_HARD)).toEqual([false, false, false, true, true]);
    expect(spawnsOn(0)).toEqual([false, false, false, false, false]);
    expect([sk_baby, sk_easy, sk_medium, sk_hard, sk_nightmare]).toEqual(SKILLS);
  });

  it('multiplayer-only things spawn only in a netgame; keys (MF_NOTDMATCH) not in deathmatch', () => {
    const notSingle = thing(2035, 64, 64, { options: MTF_EASY | MTF_NORMAL | MTF_HARD | MTF_NOTSINGLE });
    expect(spawnMapThing(worldWith(), notSingle)).toBeNull();
    expect(spawnMapThing({ ...worldWith(), netgame: true }, notSingle)).not.toBeNull();
    const key = thing(5);
    expect(spawnMapThing({ ...worldWith(), netgame: true }, key)).not.toBeNull();
    expect(spawnMapThing({ ...worldWith(), netgame: true, deathmatch: true }, key)).toBeNull();
  });

  it('player starts (1–4) and deathmatch starts (11) are remembered, not spawned, whatever their skill bits', () => {
    const world = worldWith();
    const p2 = thing(2, 10, 20, { options: 0 });
    const dm = thing(11, 30, 40);
    expect(spawnMapThing(world, p2)).toBeNull();
    expect(spawnMapThing(world, dm)).toBeNull();
    expect(world.playerstarts).toEqual([null, p2, null, null]);
    expect(world.deathmatchstarts).toEqual([dm]);
    expect([...world.thinkers]).toEqual([]);
  });

  it('counts the monsters (MF_COUNTKILL) and items (MF_COUNTITEM) for the end-of-level tally', () => {
    const world = worldWith();
    for (const type of [3001, 3004, 2014, 2035]) spawnMapThing(world, thing(type)); // imp, zombieman, health bonus, barrel
    expect([world.totalkills, world.totalitems]).toEqual([2, 1]);
  });

  it('an unknown thing type is an error, as in vanilla', () => {
    expect(() => spawnMapThing(worldWith(), thing(9999))).toThrow('P_SpawnMapThing: Unknown type 9999 at (64, 64)');
  });
});

describe('spawnMapThings (P_LoadThings)', () => {
  it("spawns the level's things in THINGS order", () => {
    const world = worldWith([
      { x: 32, y: 32, angle: 0, type: 1 },
      { x: 64, y: 64, angle: 0, type: 2035 },
      { x: 96, y: 96, angle: 0, type: 2028 },
    ]);
    spawnMapThings(world);
    expect([...world.thinkers].map((t) => (t instanceof Mobj ? t.info.name : '?'))).toEqual(['MT_BARREL', 'MT_MISC31']);
    expect(world.playerstarts[0]).toMatchObject({ x: 32, y: 32 });
    expect(sectorList(world.level.sectors[0]!)).toEqual([96, 64]);
  });
});

describe('countMapThings: what spawnMapThings would make, without spawning', () => {
  it('matches a real spawn at every skill, single player and multiplayer', () => {
    const things: MapThingSpec[] = [
      { x: 64, y: 64, type: 1 },
      { x: 32, y: 32, type: 3001, options: MTF_EASY }, // imp, easy
      { x: 40, y: 40, type: 3004, options: MTF_HARD }, // zombieman, hard
      { x: 48, y: 48, type: 2014, options: MTF_NORMAL | MTF_HARD }, // health bonus
      { x: 56, y: 56, type: 2035, options: MTF_EASY | MTF_NORMAL | MTF_HARD | MTF_NOTSINGLE }, // barrel, multiplayer
      { x: 60, y: 60, type: 5 }, // blue key
    ];
    for (const netgame of [false, true]) {
      for (const skill of SKILLS) {
        const world = newWorld(levelWith(things), skill, new Random(), netgame);
        spawnMapThings(world);
        const real = { mobjs: world.thinkers.size, kills: world.totalkills, items: world.totalitems };
        expect(countMapThings(world.level.things, skill, netgame)).toEqual(real);
      }
    }
    expect(SKILLS.map((skill) => countMapThings(levelWith(things).things, skill).mobjs)).toEqual([2, 2, 2, 3, 3]);
  });
});
