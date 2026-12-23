import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../test/helpers/doorMap';
import { mapLumps, type MapSpec } from '../../../test/helpers/mapBuilder';
import { thingAt } from '../../../test/helpers/thingAt';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { loadLevel } from '../map/Level';
import { ANG180 } from '../math/angle';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { finecosine, finesine } from '../math/tables';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { A_BFGSpray, aimLineAttack, lineAttack, MELEERANGE, MISSILERANGE, radiusAttack, spawnBlood, spawnPuff } from './attack';
import { damageMobj } from './interaction';
import { mobjinfo, mobjType, stateNum, states } from './info';
import { setMobjState } from './mobjState';
import { explodeMissile } from './missiles';
import { Mobj } from './Mobj';
import { MF_SHOOTABLE } from './mobjFlags';
import { newWorld, ONFLOORZ, spawnMapThings, spawnMobj, type World } from './spawn';
import { VerticalDoor } from './specials/doors';
import { FloorMove } from './specials/floors';
import { Thinker } from './thinkers';

/** The two-room map (west floor 0, east floor 24, ceilings 128) in a fresh world. */
function twoRooms(spec: MapSpec = TWO_ROOM_MAP): World {
  return newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01'), sk_medium, new Random());
}

/** A monster of type `name` standing on the floor at (x, y) map units. */
const monster = (world: World, x: number, y: number, name = 'MT_POSSESSED'): Mobj =>
  spawnMobj(world, toFixed(x), toFixed(y), ONFLOORZ, mobjinfo[mobjType(name)]!);

/** 1024 units: how far `bulletSlope` looks for a target (p_pspr.c). */
const AIMRANGE = 16 * 64 * FRACUNIT;

describe('aimLineAttack: vertical autoaim (P_AimLineAttack, PTR_AimTraverse)', () => {
  it("aims at the middle of a thing on a raised floor, through the step's opening", () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 64, 64); // eyes (shootz) at 0 + 56/2 + 8 = 36
    const zombie = monster(world, 192, 64); // on the east floor, z 24..80
    const aim = aimLineAttack(world.level, shooter, 0, AIMRANGE);
    expect(aim.linetarget).toBe(zombie);
    // 128 units away: top slope (80 − 36)/128, bottom slope (24 − 36)/128;
    // their average is 1/8. The intercept's fraction loses a few bits
    // (`interceptVector`), so the distance is a hair under 128 and the slope a
    // hair steeper: vanilla's number, pinned.
    expect(Math.abs(aim.slope - FRACUNIT / 8)).toBeLessThan(8);
    expect(aim.slope).toBe(8195);
  });

  it('aims down at a thing below', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 192, 64, { z: 24 }); // shootz 60
    const zombie = monster(world, 64, 64); // z 0..56
    const aim = aimLineAttack(world.level, shooter, ANG180, AIMRANGE);
    expect(aim.linetarget).toBe(zombie);
    expect(aim.slope).toBeLessThan(0);
    // (−4/128 + −60/128) / 2 = −1/4, a hair steeper again.
    expect(Math.abs(aim.slope + FRACUNIT / 4)).toBeLessThan(8);
    expect(aim.slope).toBe(-16389);
  });

  it('finds nothing (slope 0) when the first thing is out of reach, or there is none', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 64, 64);
    expect(aimLineAttack(world.level, shooter, 0, AIMRANGE)).toEqual({ slope: 0, linetarget: null });
    monster(world, 192, 64);
    expect(aimLineAttack(world.level, shooter, 0, 64 * FRACUNIT).linetarget).toBeNull();
  });

  it("skips the shooter and anything that can't be shot", () => {
    const world = twoRooms();
    const shooter = monster(world, 64, 64);
    const lamp = monster(world, 128 + 32, 64, 'MT_MISC31'); // a solid decoration, not shootable
    expect(lamp.flags & MF_SHOOTABLE).toBe(0);
    const zombie = monster(world, 224, 64);
    expect(aimLineAttack(world.level, shooter, 0, AIMRANGE).linetarget).toBe(zombie);
  });

  it('a one-sided wall stops the search', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 64, 64);
    monster(world, 192, 64);
    // Facing west: the west wall is 64 units away, the zombie behind us.
    expect(aimLineAttack(world.level, shooter, ANG180, MISSILERANGE).linetarget).toBeNull();
  });

  it('a ledge too high narrows the window shut: nothing beyond it can be aimed at', () => {
    // The east floor raised to 120: the opening is 120..128, all above the eyes.
    const world = twoRooms({ ...TWO_ROOM_MAP, sectors: [TWO_ROOM_MAP.sectors[0], { floor: 120, ceiling: 128 }] });
    const shooter = thingAt(world.level, 64, 64);
    const zombie = monster(world, 192, 64);
    expect(zombie.z).toBe(toFixed(120));
    expect(aimLineAttack(world.level, shooter, 0, AIMRANGE).linetarget).toBeNull();
  });
});

/** Every mobj of type `name` in the world's thinker list. */
const all = (world: World, name: string): Mobj[] =>
  [...world.thinkers].filter((t: Thinker): t is Mobj => 'info' in t && (t as Mobj).info.name === name);

/** The level's sectors with a sky ceiling, for the sky tests. */
const sky = (sectors: { floor: number; ceiling: number }[]) => ({ ...TWO_ROOM_MAP, sectors: sectors.map((s) => ({ ...s, ceilingpic: 'F_SKY1' })) });

describe('spawnPuff (P_SpawnPuff)', () => {
  it('jitters the height, floats up, and lives 1–3 tics less: four P_Random rolls', () => {
    const world = twoRooms();
    const puff = spawnPuff(world, toFixed(32), toFixed(32), toFixed(40), MISSILERANGE);
    // A fresh stream rolls 8, 109 (the jitter), 220 (spawnMobj's lastlook), 222 (the tics).
    expect(world.rng.state.prndindex).toBe(4);
    expect(puff.info.name).toBe('MT_PUFF');
    expect(puff.z).toBe(toFixed(40) + ((8 - 109) << 10));
    expect(puff.momz).toBe(FRACUNIT);
    expect(puff.state).toBe(stateNum('S_PUFF1'));
    expect(puff.tics).toBe(4 - (222 & 3));
  });

  it('a punch\'s puff skips the bright first frames (S_PUFF3)', () => {
    const world = twoRooms();
    expect(spawnPuff(world, toFixed(32), toFixed(32), toFixed(40), MELEERANGE).state).toBe(stateNum('S_PUFF3'));
  });
});

describe('lineAttack against walls (P_LineAttack, PTR_ShootTraverse)', () => {
  it('a level shot puffs a one-sided wall 4 units in front of it, at eye height', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 64, 64);
    lineAttack(world, shooter, ANG180, MISSILERANGE, 0, 0); // west: the wall is at x = 0
    const [puff, ...more] = all(world, 'MT_PUFF');
    expect(more).toEqual([]);
    expect(Math.abs(puff!.x - toFixed(4))).toBeLessThan(FRACUNIT / 16);
    // VANILLA QUIRK: the fine tables are sampled half a step into each angle,
    // so "due west" leans south by 2048 × sin(π/8192): 0.79 units over the
    // full 2048, 1500/65536 of a unit by the time it hits this wall.
    expect(puff!.y).toBe(toFixed(64) - 1500);
    expect(puff!.z).toBe(toFixed(36) + ((8 - 109) << 10));
  });

  it('a shot aimed low hits the step up to the east floor', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 64, 64);
    lineAttack(world, shooter, 0, MISSILERANGE, -FRACUNIT / 2, 0); // the step's top is at slope −12/64
    const [puff] = all(world, 'MT_PUFF');
    expect(puff!.x >> 16).toBe(128 - 4 - 1); // just short of x 124
    // 60 units out at slope −1/2: 36 − 30 = 6 units up, then the jitter.
    expect(Math.abs(puff!.z - (toFixed(6) + ((8 - 109) << 10)))).toBeLessThan(FRACUNIT / 16);
  });

  it('a level shot passes the step and puffs the far wall', () => {
    const world = twoRooms();
    lineAttack(world, thingAt(world.level, 64, 64), 0, MISSILERANGE, 0, 0);
    expect(all(world, 'MT_PUFF')[0]!.x >> 16).toBe(256 - 4 - 1);
  });

  it('no puff where the shot goes into the sky: above a sky ceiling', () => {
    // Both rooms open to the sky; the east one's sky is only 64 up.
    const world = twoRooms(sky([{ floor: 0, ceiling: 128 }, { floor: 24, ceiling: 64 }]));
    lineAttack(world, thingAt(world.level, 64, 64), 0, MISSILERANGE, FRACUNIT / 2, 0); // over the east room's edge
    expect(all(world, 'MT_PUFF')).toEqual([]);
    expect(world.rng.state.prndindex).toBe(0);
  });

  it('…but a wall below the sky still puffs', () => {
    const world = twoRooms(sky([{ floor: 0, ceiling: 128 }, { floor: 24, ceiling: 128 }]));
    lineAttack(world, thingAt(world.level, 64, 64), ANG180, MISSILERANGE, 0, 0);
    expect(all(world, 'MT_PUFF')).toHaveLength(1);
  });
});

describe('spawnBlood (P_SpawnBlood)', () => {
  it('jitters, falls (2 up to start, then gravity), and lives 1–3 tics less', () => {
    const world = twoRooms();
    const blood = spawnBlood(world, toFixed(32), toFixed(32), toFixed(40), 20);
    expect(blood.info.name).toBe('MT_BLOOD');
    expect(world.rng.state.prndindex).toBe(4);
    expect(blood.z).toBe(toFixed(40) + ((8 - 109) << 10));
    expect(blood.momz).toBe(2 * FRACUNIT);
    expect(blood.state).toBe(stateNum('S_BLOOD1'));
    expect(blood.tics).toBe(8 - (222 & 3));
  });

  it('the smaller the hit, the smaller the splash: 9–12 starts at S_BLOOD2, under 9 at S_BLOOD3', () => {
    const name = (damage: number) => spawnBlood(twoRooms(), 0, 0, 0, damage).state;
    expect([name(13), name(12), name(9), name(8), name(1)]).toEqual(
      ['S_BLOOD1', 'S_BLOOD2', 'S_BLOOD2', 'S_BLOOD3', 'S_BLOOD3'].map(stateNum),
    );
  });
});

describe('lineAttack against things (PTR_ShootTraverse)', () => {
  it('hits the first shootable thing the slope passes through: blood 10 units short of it, and damage', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 32, 64);
    const zombie = monster(world, 96, 64); // its diagonal crosses the trace at x 96
    lineAttack(world, shooter, 0, MISSILERANGE, 0, 10);
    const [blood] = all(world, 'MT_BLOOD');
    expect(Math.abs(blood!.x - toFixed(86))).toBeLessThan(FRACUNIT / 16);
    expect(zombie.health).toBe(10);
    expect(zombie.momx).toBeGreaterThan(0); // pushed away from the shooter
    expect(all(world, 'MT_PUFF')).toEqual([]); // the shot stopped there
  });

  it('a thing that doesn’t bleed (a barrel, MF_NOBLOOD) puffs instead, and still takes the damage', () => {
    const world = twoRooms();
    const barrel = monster(world, 96, 64, 'MT_BARREL');
    lineAttack(world, thingAt(world.level, 32, 64), 0, MISSILERANGE, 0, 10);
    expect(all(world, 'MT_BLOOD')).toEqual([]);
    expect(Math.abs(all(world, 'MT_PUFF')[0]!.x - toFixed(86))).toBeLessThan(FRACUNIT / 16);
    expect(barrel.health).toBe(10);
  });

  it('a shot aimed over a thing misses it and carries on', () => {
    const world = twoRooms();
    const zombie = monster(world, 96, 64); // its top is at slope (56 − 36)/64 ≈ 0.31
    lineAttack(world, thingAt(world.level, 32, 64), 0, MISSILERANGE, FRACUNIT / 2, 10);
    expect(zombie.health).toBe(20);
    expect(all(world, 'MT_BLOOD')).toEqual([]);
    expect(all(world, 'MT_PUFF')).toHaveLength(1); // on the far wall
  });

  it('passes the shooter and what can’t be shot; 0 damage marks the hit without hurting', () => {
    const world = twoRooms();
    const shooter = monster(world, 32, 64);
    monster(world, 64, 64, 'MT_MISC31');
    const zombie = monster(world, 96, 64);
    lineAttack(world, shooter, 0, MISSILERANGE, 0, 0);
    expect(all(world, 'MT_BLOOD')).toHaveLength(1);
    expect([zombie.health, zombie.momx]).toEqual([20, 0]);
  });
});

describe('lineAttack works gun lines (PTR_ShootTraverse → P_ShootSpecialLine)', () => {
  /** The door map (player 1 at (96, 64) facing east, the shut door's faces at x 128 and 144), lines overridden. */
  function doorWorld(lines: Parameters<typeof doorMap>[0] = {}): World {
    const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap(lines)))), 'MAP01'), sk_medium, new Random());
    spawnMapThings(world);
    return world;
  }
  const doorSector = (world: World) => world.level.sectors[DOOR_SECTOR.door]!;
  const movers = (world: World) => [...world.thinkers].filter((t) => t instanceof VerticalDoor || t instanceof FloorMove);

  it('a shot into a GR wall switch opens the tagged door', () => {
    const world = doorWorld({ [DOOR_LINE.westWall]: { special: 46, tag: 5 } });
    lineAttack(world, world.players[0]!.mo, ANG180, MISSILERANGE, 0, 0); // west, at the wall
    expect(movers(world)).toEqual([expect.objectContaining({ sector: doorSector(world), type: 'open' })]);
    expect(all(world, 'MT_PUFF')).toHaveLength(1); // and it still puffs the wall
  });

  it('every special line the shot passes through is worked, from either side, and the shot goes on', () => {
    // The doorway open; its west face a G1 floor (crossed from the front),
    // its east face a GR door (crossed from the back).
    const world = doorWorld({ [DOOR_LINE.westFace]: { special: 24, tag: 5 }, [DOOR_LINE.eastFace]: { special: 46, tag: 5 } });
    doorSector(world).ceilingheight = toFixed(108);
    lineAttack(world, world.players[0]!.mo, 0, MISSILERANGE, 0, 0);
    // The floor claims the sector first, so the door finds it busy.
    expect(movers(world)).toEqual([expect.objectContaining({ sector: doorSector(world), type: 'raiseFloor' })]);
    expect(world.level.lines[DOOR_LINE.westFace]!.special).toBe(0);
    expect(all(world, 'MT_PUFF')[0]!.x >> 16).toBe(272 - 4 - 1); // the far wall
  });

  it('a line beyond where the shot stops isn’t reached: the shut door’s east face', () => {
    const world = doorWorld({ [DOOR_LINE.eastFace]: { special: 46, tag: 5 } });
    lineAttack(world, world.players[0]!.mo, 0, MISSILERANGE, 0, 0); // stopped by the west face (special 1: not a gun line)
    expect(movers(world)).toEqual([]);
  });

  it('a monster’s shot opens a 46 door but not a 24 floor', () => {
    for (const [special, moved] of [[46, 1], [24, 0]] as const) {
      const world = doorWorld({ [DOOR_LINE.westWall]: { special, tag: 5 } });
      const zombie = monster(world, 64, 32);
      lineAttack(world, zombie, ANG180, MISSILERANGE, 0, 0);
      expect(movers(world)).toHaveLength(moved);
    }
  });
});

describe('a monster’s own world is enough to shoot with (Lesson 46a)', () => {
  it('lineAttack through the monster’s `world` still works gun lines, through the level’s shootSpecialLine hook', () => {
    const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap({ [DOOR_LINE.westWall]: { special: 46, tag: 5 } })))), 'MAP01'), sk_medium, new Random());
    const zombie = monster(world, 64, 32);
    lineAttack(zombie.world, zombie, ANG180, MISSILERANGE, 0, 0);
    expect([...world.thinkers].filter((t) => t instanceof VerticalDoor)).toHaveLength(1);
  });

  it('a bare level (no world made for it) shoots no gun lines', () => {
    const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap({ [DOOR_LINE.westWall]: { special: 46, tag: 5 } })))), 'MAP01');
    expect(level.shootSpecialLine).toBe(null);
  });
});

describe('radiusAttack: splash damage (P_RadiusAttack, PIT_RadiusAttack)', () => {
  /** A rocket (as the blast's spot) at (x, y), 32 up. */
  const spotAt = (world: World, x: number, y: number): Mobj => spawnMobj(world, toFixed(x), toFixed(y), toFixed(32), mobjinfo[mobjType('MT_ROCKET')]!);
  /** What a 128-strength blast at (64, 64) takes off a monster of type `name` at (x, y). */
  function damageAt(x: number, y: number, name = 'MT_BRUISER', reject: readonly (readonly [number, number])[] = []): number {
    const world = twoRooms({ ...TWO_ROOM_MAP, reject });
    const victim = monster(world, x, y, name);
    const before = victim.health;
    radiusAttack(world, spotAt(world, 64, 64), null, 128);
    return before - victim.health;
  }

  it('a thing on top of the blast takes it all: the distance stops at 0', () => {
    expect(damageAt(64, 64)).toBe(128);
    expect(damageAt(80, 64)).toBe(128); // 16 away, inside a radius of 24
  });

  it('falls off by a point a unit, measured to the edge of the victim’s box', () => {
    // A baron's radius is 24: 74 − 24 = 50 away, 128 − 50 = 78.
    expect(damageAt(138, 64)).toBe(78);
    // A mancubus's is 48: the same spot is only 26 away, 102.
    expect(damageAt(138, 64, 'MT_FATSO')).toBe(102);
  });

  it('the "ring" is a square: the bigger of the x and y gaps, no square root', () => {
    // 40 across and 40 up is 56.6 units away, but counts as 40: 40 − 24 = 16, 112.
    expect(damageAt(104, 104)).toBe(112);
    // The same 40 straight across.
    expect(damageAt(104, 64)).toBe(112);
  });

  it('whole units, cut down: 74.9 away is 74', () => {
    const world = twoRooms();
    const victim = spawnMobj(world, toFixed(138) + 0xe000, toFixed(64), ONFLOORZ, mobjinfo[mobjType('MT_BRUISER')]!);
    radiusAttack(world, spotAt(world, 64, 64), null, 128);
    expect(1000 - victim.health).toBe(78);
  });

  it('nothing at or past the blast’s reach', () => {
    // 152 − 24 = 128 away: out of range. 151: 127 away, 1 point.
    expect(damageAt(64 + 152, 64)).toBe(0);
    expect(damageAt(64 + 151, 64)).toBe(1);
  });

  it('VANILLA QUIRK: the blockmap box reaches `damage` units, not `damage + MAXRADIUS`', () => {
    // `(damage + MAXRADIUS) << FRACBITS` shifts an already-fixed MAXRADIUS
    // past 32 bits, so it adds nothing. A blast at x 119 searches blocks up
    // to x 119 + 128 = 247: block column 1 (x 120..247). A mancubus (radius
    // 48) centred at x 248, in column 2, is 129 − 48 = 81 from the blast,
    // well within reach, but its block is never looked at.
    const world = twoRooms();
    const fatso = monster(world, 248, 64, 'MT_FATSO');
    radiusAttack(world, spotAt(world, 119, 64), null, 128);
    expect(fatso.health).toBe(600);
    // One unit further east and the box reaches column 2: 80 away, 48 damage.
    const world2 = twoRooms();
    const fatso2 = monster(world2, 248, 64, 'MT_FATSO');
    radiusAttack(world2, spotAt(world2, 120, 64), null, 128);
    expect(600 - fatso2.health).toBe(128 - (128 - 48));
  });

  it('the Cyberdemon and the Spider Mastermind shrug it off; others the same size don’t', () => {
    expect(damageAt(64, 64, 'MT_CYBORG')).toBe(0);
    expect(damageAt(64, 64, 'MT_SPIDER')).toBe(0);
    expect(damageAt(64, 64, 'MT_FATSO')).toBe(128);
  });

  it('only shootable things: a lamp or a corpse is left alone', () => {
    const world = twoRooms();
    const lamp = monster(world, 64, 64, 'MT_MISC31'); // a column, solid but not shootable
    const health = lamp.health;
    radiusAttack(world, spotAt(world, 64, 64), null, 128);
    expect(lamp.health).toBe(health);
  });

  it('a thing that can’t see the blast isn’t hurt (here REJECT rules it out; checkSight is the line of sight)', () => {
    // The spot is in the west room (sector 0), the baron in the east (sector 1).
    expect(damageAt(150, 64, 'MT_BRUISER', [[1, 0]])).toBe(0);
    expect(damageAt(150, 64, 'MT_BRUISER', [[0, 1]])).toBe(128 - (150 - 64 - 24));
  });

  it('pushes the victim straight away from the blast, and blames the source', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 16, 16);
    const victim = monster(world, 138, 64, 'MT_BRUISER');
    radiusAttack(world, spotAt(world, 64, 64), shooter, 128);
    // Pushed due east by 78 × (FRACUNIT/8) × 100 / mass 1000, times the
    // table's cosine of east (65535/65536); north by the table's sine (25/65536).
    const thrust = ((78 * (FRACUNIT >> 3) * 100) / 1000) | 0;
    expect(victim.momx).toBe(FixedMul(thrust, finecosine[0]!));
    expect(victim.momy).toBe(FixedMul(thrust, finesine[0]!));
  });

  it('hurts the shooter too, if they stand too close', () => {
    const world = twoRooms();
    // A player's body (radius 16), filed in the blockmap like any mobj.
    const shooter = monster(world, 100, 64, 'MT_PLAYER');
    const before = shooter.health;
    radiusAttack(world, spotAt(world, 64, 64), shooter, 128);
    expect(before - shooter.health).toBe(128 - (36 - 16));
  });
});

describe('A_Explode: rockets and barrels go off', () => {
  const S_BEXP4 = stateNum('S_BEXP4');

  it('a bursting rocket hurts what’s near it, blamed on whoever fired it', () => {
    const world = twoRooms();
    const shooter = monster(world, 16, 16, 'MT_PLAYER');
    const baron = monster(world, 100, 64, 'MT_BRUISER');
    const rocket = spawnMobj(world, toFixed(64), toFixed(64), toFixed(32), mobjinfo[mobjType('MT_ROCKET')]!);
    rocket.target = shooter;
    explodeMissile(rocket); // S_EXPLODE1 runs A_Explode on the way in
    // 36 − 24 = 12 away: 116. The shooter, 48 − 16 = 32 away, takes 96 and dies.
    expect(1000 - baron.health).toBe(116);
    expect(100 - shooter.health).toBe(96);
  });

  it('a barrel that dies goes off 12–15 tics later and sets off the next; one out of reach is left', () => {
    const world = twoRooms();
    const first = monster(world, 64, 16, 'MT_BARREL');
    const second = monster(world, 64, 64, 'MT_BARREL'); // 48 − 10 = 38 from the first
    // Out of reach of both, wherever the second ends up (see below).
    const far = monster(world, 240, 16, 'MT_BARREL');
    damageMobj(world, first, 20); // its 20 health: dead

    const reached: Mobj[][] = [];
    for (let tic = 0; tic < 60; tic++) {
      world.thinkers.run();
      reached.push([first, second].filter((b) => b.state === S_BEXP4 && b.tics === states[S_BEXP4]!.tics));
    }
    const ticOf = (b: Mobj) => reached.findIndex((list) => list.includes(b));
    // S_BEXP, S_BEXP2, S_BEXP3 are 5 tics each, the first 0–3 short.
    expect(ticOf(first)).toBeGreaterThanOrEqual(11);
    expect(ticOf(first)).toBeLessThanOrEqual(14);
    // The second dies the tic the first's A_Explode runs, and goes off in its turn.
    const gap = ticOf(second) - ticOf(first);
    expect(gap).toBeGreaterThanOrEqual(12);
    expect(gap).toBeLessThanOrEqual(15);
    expect(far.health).toBe(20);
    expect(far.flags & MF_SHOOTABLE).toBe(MF_SHOOTABLE);
    // The first blast's 90 damage shoved the second (mass 100) north at
    // 11 units a tic, and it slid up against the north wall before going off
    // (with a hair of drift east: the tables' "north" isn't quite).
    expect(Math.abs(second.x - toFixed(64))).toBeLessThan(FRACUNIT);
    expect(second.y).toBeGreaterThan(toFixed(128 - 10 - 1));
  });
});

describe('A_BFGSpray: the BFG’s 40 tracers', () => {
  /** A BFG ball at (x, y) flying `angle`, fired by `shooter`. */
  function ball(world: World, shooter: Mobj, x: number, y: number, angle = 0): Mobj {
    const mo = spawnMobj(world, toFixed(x), toFixed(y), toFixed(32), mobjinfo[mobjType('MT_BFG')]!);
    mo.target = shooter;
    mo.angle = angle;
    return mo;
  }
  const flashes = (world: World): Mobj[] =>
    [...world.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_EXTRABFG');

  it('with nothing in the fan: no flashes, no damage, no dice', () => {
    const world = twoRooms();
    const shooter = monster(world, 16, 64, 'MT_PLAYER');
    const mo = ball(world, shooter, 200, 64);
    const index = world.rng.state.prndindex;
    A_BFGSpray(mo);
    expect(flashes(world)).toEqual([]);
    expect(world.rng.state.prndindex).toBe(index);
  });

  it('each tracer that finds its target: a flash a quarter up it, and 15 × (P_Random & 7 + 1)', () => {
    const world = twoRooms();
    const shooter = monster(world, 16, 64, 'MT_PLAYER');
    // A Cyberdemon: immune to blasts but not to tracers, and 4000 health
    // outlasts every tracer (a baron would die partway, and the rest would
    // skip its corpse).
    const cyber = monster(world, 100, 64, 'MT_CYBORG');
    // On its second idle frame a hit doesn't wake it: its first chase step would roll dice of its own.
    setMobjState(cyber, states[cyber.info.spawnstate]!.nextstate);
    const mo = ball(world, shooter, 200, 64);
    // Replay the dice: per hit, the flash's spawn roll, 15 damage rolls, the pain roll.
    const twin = new Random();
    twin.state = world.rng.state;

    A_BFGSpray(mo);

    const hits = flashes(world);
    // 84 away, 80 wide: many of the 2.25° tracers find it, not all.
    expect(hits.length).toBeGreaterThan(10);
    expect(hits.length).toBeLessThan(40);
    for (const f of hits) expect([f.x, f.y, f.z]).toEqual([cyber.x, cyber.y, cyber.z + ((110 * FRACUNIT) >> 2)]);
    let expected = 0;
    for (let i = 0; i < hits.length; i++) {
      twin.pRandom();
      for (let j = 0; j < 15; j++) expected += (twin.pRandom() & 7) + 1;
      twin.pRandom();
    }
    expect(4000 - cyber.health).toBe(expected);
    expect(world.rng.state.prndindex).toBe(twin.state.prndindex);
  });

  it('fans out from the shooter along the ball’s flight, ±45°: not from the ball, not where the shooter now faces', () => {
    const world = twoRooms();
    const shooter = monster(world, 16, 64, 'MT_PLAYER');
    shooter.angle = ANG180; // turned round since firing
    const between = monster(world, 100, 64, 'MT_BRUISER'); // behind the ball, ahead of the shooter
    const beside = monster(world, 20, 110); // 80° off to the shooter's left
    const mo = ball(world, shooter, 200, 64);
    A_BFGSpray(mo);
    expect(between.health).toBeLessThan(1000);
    expect(beside.health).toBe(20);
  });

  it('pushes the victims away from the shooter (the shooter is the inflictor)', () => {
    const world = twoRooms();
    const shooter = monster(world, 16, 64, 'MT_PLAYER');
    const baron = monster(world, 100, 64, 'MT_BRUISER');
    A_BFGSpray(ball(world, shooter, 200, 64));
    expect(baron.momx).toBeGreaterThan(0);
  });

  it('is what the ball’s burst runs: S_BFGLAND3, 16 tics into the explosion', () => {
    expect(states[stateNum('S_BFGLAND3')]!.action).toBe('A_BFGSpray');
  });
});
