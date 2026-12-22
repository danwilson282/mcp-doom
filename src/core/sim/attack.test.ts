import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { thingAt } from '../../../test/helpers/thingAt';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { loadLevel } from '../map/Level';
import { ANG180 } from '../math/angle';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { aimLineAttack, lineAttack, MELEERANGE, MISSILERANGE, spawnBlood, spawnPuff } from './attack';
import { mobjinfo, mobjType, stateNum } from './info';
import type { Mobj } from './Mobj';
import { MF_SHOOTABLE } from './mobjFlags';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';
import { Thinker } from './thinkers';

/** The two-room map (west floor 0, east floor 24, ceilings 128) in a fresh world. */
function twoRooms(spec = TWO_ROOM_MAP): World {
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
