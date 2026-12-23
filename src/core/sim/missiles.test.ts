import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { loadLevel } from '../map/Level';
import { playerAt, thingAt } from '../../../test/helpers/thingAt';
import { ANG180, toFineIndex } from '../math/angle';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { finecosine, finesine } from '../math/tables';
import { aimLineAttack } from './attack';
import { Random, rndtable } from '../math/random';
import { Wad } from '../wad/Wad';
import { mobjinfo, mobjType, stateNum, states } from './info';
import type { Mobj } from './Mobj';
import { MF_MISSILE, MF_SHADOW } from './mobjFlags';
import { checkMissileSpawn, explodeMissile, spawnMissile, spawnPlayerMissile } from './missiles';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';

/** The two-room map (west floor 0, east floor 24, ceilings 128) in a fresh world. */
function twoRooms(spec = TWO_ROOM_MAP): World {
  return newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01'), sk_medium, new Random());
}

/** A thing of type `name` at (x, y) map units, on the floor unless `z` is given. */
const spawn = (world: World, name: string, x: number, y: number, z?: number): Mobj =>
  spawnMobj(world, toFixed(x), toFixed(y), z === undefined ? ONFLOORZ : toFixed(z), mobjinfo[mobjType(name)]!);

describe('a mobj knows its world and, for a missile, who fired it', () => {
  it('spawnMobj gives the thing its world; target starts empty', () => {
    const world = twoRooms();
    const rocket = spawn(world, 'MT_ROCKET', 64, 64, 32);
    expect(rocket.world).toBe(world);
    expect(rocket.target).toBeNull();
  });
});

describe('explodeMissile (P_ExplodeMissile)', () => {
  it('stops the missile dead, starts its death state 0–3 tics short, and makes it a plain thing', () => {
    const world = twoRooms();
    const rocket = spawn(world, 'MT_ROCKET', 64, 64, 32);
    rocket.momx = 20 * FRACUNIT;
    rocket.momy = 3 * FRACUNIT;
    rocket.momz = FRACUNIT;
    // The roll explodeMissile will take: the next P_Random after the spawn's.
    const twin = new Random();
    twin.pRandom(); // spawnMobj's lastlook roll
    const roll = twin.pRandom() & 3;

    explodeMissile(rocket);

    expect([rocket.momx, rocket.momy, rocket.momz]).toEqual([0, 0, 0]);
    expect(rocket.state).toBe(stateNum('S_EXPLODE1'));
    expect(rocket.tics).toBe(Math.max(1, states[stateNum('S_EXPLODE1')]!.tics - roll));
    expect(rocket.flags & MF_MISSILE).toBe(0);
    expect(world.rng.state.prndindex).toBe(twin.state.prndindex);
  });

  it('never leaves fewer than 1 tic, whatever the roll', () => {
    const world = twoRooms();
    // S_PLASEXP lasts 4, so a roll of 3 leaves 1. 32 explosions see every roll.
    for (let i = 0; i < 32; i++) {
      const ball = spawn(world, 'MT_PLASMA', 64, 64, 32);
      explodeMissile(ball);
      expect(ball.tics).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('spawnPlayerMissile (P_SpawnPlayerMissile, P_CheckMissileSpawn)', () => {
  const ROCKET = mobjinfo[mobjType('MT_ROCKET')]!;

  it('with nothing to aim at: straight ahead and level, 32 up, blamed on the shooter, half a step out', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 64, 64); // facing east, nothing ahead
    const rocket = spawnPlayerMissile(world, shooter, ROCKET);

    expect(rocket.target).toBe(shooter);
    expect(rocket.angle).toBe(0);
    // The tables sample the middle of each fine angle, so due east is
    // cos 65535 and sin 25, not 1 and 0: a rocket fired east flies a hair
    // under 20 units a tic, drifting north 500/65536 of a unit as it goes.
    expect([finecosine[0], finesine[0]]).toEqual([FRACUNIT - 1, 25]);
    expect(rocket.momx).toBe(FixedMul(20 * FRACUNIT, FRACUNIT - 1));
    expect(rocket.momy).toBe(500);
    expect(rocket.momz).toBe(0);
    // The half step out of the barrel (`checkMissileSpawn`) has already happened.
    expect(rocket.x).toBe(toFixed(64) + (rocket.momx >> 1));
    expect(rocket.y).toBe(toFixed(64) + 250);
    expect(rocket.z).toBe(toFixed(32));
    expect(rocket.flags & MF_MISSILE).toBeTruthy();
    // Rolls: the spawn's lastlook, then the spawn state's tics (S_ROCKET lasts 1 either way).
    expect(rocket.tics).toBe(1);
    expect(world.rng.state.prndindex).toBe(2);
  });

  it('autoaims up at a thing on the raised floor: momz is the speed along the aim slope', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 64, 64);
    spawn(world, 'MT_POSSESSED', 192, 64);
    const { slope } = aimLineAttack(world.level, shooter, 0, 16 * 64 * FRACUNIT);
    expect(slope).toBeGreaterThan(0);

    const rocket = spawnPlayerMissile(world, shooter, ROCKET);
    expect(rocket.angle).toBe(0);
    expect(rocket.momz).toBe(FixedMul(20 * FRACUNIT, slope));
    expect(rocket.z).toBe((toFixed(32) + (rocket.momz >> 1)) | 0);
  });

  it('flies along the angle a side try found, unlike a bullet', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 20, 64);
    // 22 units north of the straight line at x 240: missed straight ahead
    // (radius 20), found 5.6° to the left (y ≈ 64 + 220 × 0.0985 ≈ 85.7).
    const zombie = spawn(world, 'MT_POSSESSED', 240, 86);
    expect(aimLineAttack(world.level, shooter, 0, 16 * 64 * FRACUNIT).linetarget).toBeNull();

    const rocket = spawnPlayerMissile(world, shooter, ROCKET);
    const an = 1 << 26;
    expect(aimLineAttack(world.level, shooter, an, 16 * 64 * FRACUNIT).linetarget).toBe(zombie);
    expect(rocket.angle).toBe(an);
    expect(rocket.momx).toBe(FixedMul(20 * FRACUNIT, finecosine[toFineIndex(an)]!));
    expect(rocket.momy).toBe(FixedMul(20 * FRACUNIT, finesine[toFineIndex(an)]!));
  });

  it('fired into a wall point-blank: the half step is blocked, and it bursts at once', () => {
    const world = twoRooms();
    const shooter = thingAt(world.level, 20, 64, { angle: ANG180 }); // facing the west wall, 20 units away
    const rocket = spawnPlayerMissile(world, shooter, ROCKET);
    expect(rocket.state).toBe(stateNum('S_EXPLODE1'));
    expect(rocket.flags & MF_MISSILE).toBe(0);
    expect([rocket.momx, rocket.momy]).toEqual([0, 0]);
    // VANILLA QUIRK: the half step is written to x before the move is tried,
    // so a missile that bursts in the wall does so ~10 units on, its box
    // poking through the wall.
    expect(rocket.x).toBe(toFixed(20) - (FixedMul(20 * FRACUNIT, FRACUNIT - 1) >> 1));
    // Rolls: spawn, spawn-state tics, explode tics.
    expect(world.rng.state.prndindex).toBe(3);
  });

  it('checkMissileSpawn on a missile that fits: moves it half its momentum, z too', () => {
    const world = twoRooms();
    const ball = spawn(world, 'MT_PLASMA', 64, 64, 32);
    ball.momx = 25 * FRACUNIT;
    ball.momz = 3 * FRACUNIT;
    checkMissileSpawn(ball);
    expect(ball.x).toBe(toFixed(64) + ((25 * FRACUNIT) >> 1));
    expect(ball.z).toBe(toFixed(32) + ((3 * FRACUNIT) >> 1));
    expect(ball.flags & MF_MISSILE).toBeTruthy();
  });
});

describe('spawnMissile (P_SpawnMissile): a monster throws at its target', () => {
  /** An imp at (32, 64) on the floor and a target (not in the thinker list) at (x, 64), standing at `z`. */
  function throwAt(x: number, z: number): { world: World; imp: Mobj; target: Mobj } {
    const world = twoRooms();
    const imp = spawn(world, 'MT_TROOP', 32, 64);
    const target = thingAt(world.level, x, 64, { z, floor: z });
    return { world, imp, target };
  }
  const TROOPSHOT = mobjinfo[mobjType('MT_TROOPSHOT')]!;

  it('aims at the target, not where the thrower faces: speed 10 along that angle, from 32 up, blamed on the thrower', () => {
    const { world, imp, target } = throwAt(192, 24);
    imp.angle = ANG180; // facing away: doesn't matter
    const ball = spawnMissile(world, imp, target, TROOPSHOT);
    expect(ball.angle).toBe(0);
    expect([ball.momx, ball.momy]).toEqual([FixedMul(10 * FRACUNIT, finecosine[0]!), FixedMul(10 * FRACUNIT, finesine[0]!)]);
    expect(ball.target).toBe(imp);
    expect(ball.flags & MF_MISSILE).toBe(MF_MISSILE);
  });

  it('climbs by the height gap over the flight: 160 units at 10 a tic is 16 tics, so 24 up is 1.5 a tic', () => {
    const { world, imp, target } = throwAt(192, 24);
    const ball = spawnMissile(world, imp, target, TROOPSHOT);
    expect(ball.momz).toBe(toFixed(24) / 16);
    // checkMissileSpawn's half step is already taken: x, y and z.
    expect(ball.x).toBe(toFixed(32) + (ball.momx >> 1));
    expect(ball.z).toBe(toFixed(32) + (ball.momz >> 1));
  });

  it('the flight time is whole tics, cut down, and the climb divides like C: towards 0', () => {
    // 155 units: 15.5 tics, so 15. 24 down over 15: −104857.6, so −104857.
    const { world, imp, target } = throwAt(187, -24);
    const ball = spawnMissile(world, imp, target, TROOPSHOT);
    expect(ball.momz).toBe(-104857);
  });

  it('a target closer than one tic’s flight: the whole height gap in the first tic', () => {
    const { world, imp, target } = throwAt(36, 40);
    const ball = spawnMissile(world, imp, target, TROOPSHOT);
    expect(ball.momz).toBe(toFixed(40));
  });

  it('a shadowy target (MF_SHADOW) throws the aim off by (P_Random − P_Random) << 20, the left roll first', () => {
    const { world, imp, target } = throwAt(192, 24);
    target.flags |= MF_SHADOW;
    const ball = spawnMissile(world, imp, target, TROOPSHOT);
    // Rolls: the imp's spawn (1), the ball's spawn (2), then the two for the aim.
    expect(ball.angle).toBe(((rndtable[3]! - rndtable[4]!) << 20) >>> 0);
  });
});

describe('missiles’ sounds', () => {
  it('one at launch and one when it bursts, both from the missile', () => {
    const world = twoRooms();
    const { mo } = playerAt(world.level, 64, 64);
    const rocket = spawnPlayerMissile(world, mo, mobjinfo[mobjType('MT_ROCKET')]!);
    explodeMissile(rocket);
    expect(world.sounds.map(({ sfx }) => sfx)).toEqual(['rlaunc', 'barexp']);
    expect(world.sounds.every(({ origin }) => origin === rocket)).toBe(true);
  });
});
