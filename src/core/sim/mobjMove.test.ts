import { describe, expect, it } from '@jest/globals';
import { FRACUNIT, toFixed } from '../math/fixed';
import { GRAVITY, type ViewHeight, zMovement, type ZMover } from './mobjMove';
import { VIEWHEIGHT } from './player';

/** A player-sized thing, feet at `z` units, over a floor at `floor` under a 256 ceiling, at rest. */
const thingAt = (z: number, floor = 0): ZMover => ({
  z: toFixed(z),
  momz: 0,
  floorz: toFixed(floor),
  ceilingz: toFixed(256),
  height: toFixed(56),
});

/** A player's eyes, at rest at the usual height. */
const eyes = (): ViewHeight => ({ viewheight: VIEWHEIGHT, deltaviewheight: 0 });

/** Runs zMovement until the thing is on the floor: its [z, momz] after each tic, in units. */
function fall(mo: ZMover, player: ViewHeight | null = eyes()): number[][] {
  const tics: number[][] = [];
  do {
    zMovement(mo, player);
    tics.push([mo.z / FRACUNIT, mo.momz / FRACUNIT]);
  } while (mo.z !== mo.floorz && tics.length < 100);
  return tics;
}

describe('zMovement (P_ZMovement)', () => {
  it('leaves a thing standing on its floor alone', () => {
    const mo = thingAt(24, 24);
    zMovement(mo, eyes());
    expect(mo).toEqual(thingAt(24, 24));
  });

  it('falls one unit per tic faster each tic, starting at 2, until it lands on the floor', () => {
    // The first tic only sets momz (z moves before gravity is applied), so
    // z goes 100, 98, 95, 91, … and the landing tic clamps to the floor.
    expect(fall(thingAt(100))).toEqual([
      [100, -2],
      [98, -3],
      [95, -4],
      [91, -5],
      [86, -6],
      [80, -7],
      [73, -8],
      [65, -9],
      [56, -10],
      [46, -11],
      [35, -12],
      [23, -13],
      [10, -14],
      [0, 0], // would be −4: landed, stopped
    ]);
    expect(GRAVITY).toBe(FRACUNIT);
  });

  it('squats the player’s view on a hard landing, but not stepping down a 24-unit step', () => {
    // From 100 the landing tic hits at −14 a tic: deltaviewheight = momz / 8.
    const hard = eyes();
    fall(thingAt(100), hard);
    expect(hard.deltaviewheight).toBe(toFixed(-14) >> 3);
    expect(hard.viewheight).toBe(VIEWHEIGHT); // calcHeight applies the squat, next tic
    // Off a 24 step it lands at −7 a tic: not under −8 (GRAVITY × 8), so no squat.
    const soft = eyes();
    expect(fall(thingAt(24), soft).at(-2)).toEqual([4, -7]);
    expect(soft.deltaviewheight).toBe(0);
  });

  it('does nothing to the view for a thing that isn’t a player', () => {
    const mo = thingAt(100);
    expect(() => fall(mo, null)).not.toThrow();
    expect(mo.z).toBe(0);
  });

  it('stops at the ceiling: the head can’t go through it', () => {
    // Rising at 5 a tic with the head 2 below a 128 ceiling: clamped, and the rise stops.
    const mo = { ...thingAt(70), momz: toFixed(5), ceilingz: toFixed(128) };
    zMovement(mo, null);
    expect(mo.z).toBe(toFixed(128 - 56));
    expect(mo.momz).toBe(0);
  });

  it('steps up smoothly: the feet snap onto the step, the eyes drop by it and start to climb back', () => {
    // tryMove has put the box over a 24 floor; the feet are still at 0.
    const mo = thingAt(0, 24);
    const player = eyes();
    zMovement(mo, player);
    expect(mo.z).toBe(toFixed(24));
    expect(mo.momz).toBe(0);
    expect(player.viewheight).toBe(VIEWHEIGHT - toFixed(24)); // eyes still where they were: 17 up
    expect(player.deltaviewheight).toBe(toFixed(24) >> 3); // climbs back at 3 a tic, slowing (calcHeight)
  });
});
