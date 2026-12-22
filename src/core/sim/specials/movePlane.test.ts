import { describe, expect, it } from '@jest/globals';
import { DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { thingAt } from '../../../../test/helpers/thingAt';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import type { Sector } from '../../map/types';
import { toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import type { Mobj } from '../Mobj';
import { MF_DROPOFF, MF_SHOOTABLE, MF_SOLID } from '../mobjFlags';
import { newWorld, type World } from '../spawn';
import { movePlane } from './movePlane';

const SPEED = toFixed(2);

/** The door map's door sector, open to `ceiling`, and maybe a living, player-sized thing standing in it. */
function setup(ceiling: number, withThing = false): { world: World; door: Sector; mo: Mobj | null } {
  const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01');
  const world = newWorld(level, sk_medium, new Random());
  const door = level.sectors[DOOR_SECTOR.door]!;
  door.ceilingheight = toFixed(ceiling);
  const mo = withThing ? thingAt(level, 136, 64, { ceiling, flags: MF_SOLID | MF_SHOOTABLE | MF_DROPOFF }) : null;
  return { world, door, mo };
}

describe('movePlane (T_MovePlane): ceilings', () => {
  it('moves by speed towards the destination: ok', () => {
    const { world, door } = setup(0);
    expect(movePlane(world, door, SPEED, toFixed(108), false, 'ceiling', 1)).toBe('ok');
    expect(door.ceilingheight).toBe(toFixed(2));
  });

  it('stops exactly on the destination rather than overshoot: pastdest', () => {
    const { world, door } = setup(107);
    expect(movePlane(world, door, SPEED, toFixed(108), false, 'ceiling', 1)).toBe('pastdest');
    expect(door.ceilingheight).toBe(toFixed(108));
  });

  it('going down onto a thing that won’t fit: puts the ceiling back and says crushed', () => {
    const { world, door, mo } = setup(57, true);
    expect(movePlane(world, door, SPEED, 0, false, 'ceiling', -1)).toBe('crushed');
    expect(door.ceilingheight).toBe(toFixed(57));
    expect(mo!.ceilingz).toBe(toFixed(57)); // re-fitted again after the ceiling went back
  });

  it('a crushing ceiling keeps going down onto the thing', () => {
    const { world, door } = setup(57, true);
    expect(movePlane(world, door, SPEED, 0, true, 'ceiling', -1)).toBe('crushed');
    expect(door.ceilingheight).toBe(toFixed(55));
  });

  it('VANILLA QUIRK: the last step down, if blocked, is undone but still says pastdest', () => {
    const { world, door } = setup(1, true); // a 56-unit thing under a 1-unit gap: just to block the step
    expect(movePlane(world, door, SPEED, 0, false, 'ceiling', -1)).toBe('pastdest');
    expect(door.ceilingheight).toBe(toFixed(1));
  });

  it('going up never says crushed', () => {
    const { world, door } = setup(20, true); // already doesn't fit
    expect(movePlane(world, door, SPEED, toFixed(108), false, 'ceiling', 1)).toBe('ok');
    expect(door.ceilingheight).toBe(toFixed(22));
  });
});

describe('movePlane (T_MovePlane): floors', () => {
  it('going up into a thing that won’t fit: puts the floor back and says crushed, unless it crushes', () => {
    const { world, door } = setup(57, true);
    expect(movePlane(world, door, SPEED, toFixed(40), false, 'floor', 1)).toBe('crushed');
    expect(door.floorheight).toBe(0);
    expect(movePlane(world, door, SPEED, toFixed(40), true, 'floor', 1)).toBe('crushed');
    expect(door.floorheight).toBe(toFixed(2));
  });

  it('going down to the destination carries a standing thing with it', () => {
    const { world, door, mo } = setup(100, true);
    door.floorheight = toFixed(1);
    mo!.z = mo!.floorz = toFixed(1);
    expect(movePlane(world, door, SPEED, 0, false, 'floor', -1)).toBe('pastdest');
    expect([door.floorheight, mo!.z]).toEqual([0, 0]);
  });
});

describe('movePlane (T_MovePlane): crushing', () => {
  it('hands crush on to the re-fit: a crushing ceiling hurts what it squeezes', () => {
    const { world, door, mo } = setup(57, true);
    expect(movePlane(world, door, SPEED, 0, true, 'ceiling', -1)).toBe('crushed');
    expect(mo!.health).toBe(90);
    // A door (no crush) only bounces off.
    world.leveltime = 4;
    expect(movePlane(world, door, SPEED, 0, false, 'ceiling', -1)).toBe('crushed');
    expect(mo!.health).toBe(90);
  });

  it('VANILLA QUIRK: a crusher’s blocked last step bites twice in one tic (moved, then put back)', () => {
    // Already squeezing the 56-tall thing at 50, one unit from the bottom.
    const { world, door, mo } = setup(50, true);
    expect(movePlane(world, door, SPEED, toFixed(49), true, 'ceiling', -1)).toBe('pastdest');
    expect(door.ceilingheight).toBe(toFixed(50)); // the step to 49 is undone...
    expect(mo!.health).toBe(80); // ...but both re-fits bit
  });
});
