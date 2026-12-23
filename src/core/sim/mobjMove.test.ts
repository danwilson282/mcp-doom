import { describe, expect, it } from '@jest/globals';
import { mapLumps, type MapSectorSpec } from '../../../test/helpers/mapBuilder';
import { playerAt, thingAt } from '../../../test/helpers/thingAt';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { emptyTicCmd } from '../game/ticcmd';
import { type Level, loadLevel } from '../map/Level';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { SKYFLATNAME } from '../render/sky';
import { Wad } from '../wad/Wad';
import { mobjinfo, mobjType, stateNum } from './info';
import type { Mobj } from './Mobj';
import { MF_CORPSE, MF_INFLOAT, MF_MISSILE, MF_NOGRAVITY } from './mobjFlags';
import { FLOATSPEED, FRICTION, GRAVITY, MAXMOVE, mobjThinker, STOPSPEED, xyMovement, zMovement } from './mobjMove';
import { VIEWHEIGHT } from './player';
import { newWorld, spawnMobj, type World } from './spawn';

/** The two-room fixture: walls at x = 0, x = 256, y = 0 and y = 128; floors 0 (west) and 24 (east). */
const twoRooms = (): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/**
 * Nowhere near a wall: the two-room map with its one-block blockmap moved
 * far off, so every point these tests reach is off the grid and has no
 * lines nearby. For testing momentum and friction on their own.
 */
const openField = (): Level =>
  loadLevel(
    Wad.fromBuffer(
      buildWad(
        mapLumps('MAP01', {
          ...TWO_ROOM_MAP,
          blockmap: { originx: 30000, originy: 30000, columns: 1, rows: 1, blocks: [[]] },
        }),
      ),
    ),
    'MAP01',
  );

/** A thing that isn't a player, at the origin of the open field, with momentum (momx, momy) in raw fixed units. */
function pushed(momx: number, momy = 0): Mobj {
  const mo = thingAt(openField(), 0, 0);
  mo.momx = momx;
  mo.momy = momy;
  return mo;
}

/** A player's body at the origin of the open field, with momentum in raw fixed units and `forwardmove` held. */
function walking(momx: number, momy = 0, forwardmove = 0): Mobj {
  const p = playerAt(openField(), 0, 0);
  p.mo.momx = momx;
  p.mo.momy = momy;
  p.cmd.forwardmove = forwardmove;
  return p.mo;
}

/** How many tics friction takes to stop momentum `m`, worked out independently. */
function planned(m: number): number {
  let tics = 1;
  while (m >= STOPSPEED) {
    m = FixedMul(m, FRICTION);
    tics++;
  }
  return tics;
}

describe('xyMovement (P_XYMovement) in the open', () => {
  it('keeps vanilla’s constants', () => {
    expect(FRICTION).toBe(0xe800); // 59392 / 65536 = 0.90625
    expect(STOPSPEED).toBe(0x1000); // 1/16 of a unit per tic
    expect(MAXMOVE).toBe(30 * FRACUNIT);
  });

  it('moves by the momentum, then applies friction to it', () => {
    const mo = pushed(51200, -51200);
    xyMovement(mo.level, mo);
    expect([mo.x, mo.y]).toEqual([51200, -51200]);
    expect([mo.momx, mo.momy]).toEqual([46400, -46400]); // × 0.90625 exactly
  });

  it('caps momentum at MAXMOVE on each axis before moving', () => {
    const mo = pushed(40 * FRACUNIT, -40 * FRACUNIT);
    xyMovement(mo.level, mo);
    expect([mo.x, mo.y]).toEqual([MAXMOVE, -MAXMOVE]);
  });

  it('VANILLA QUIRK: a move over MAXMOVE/2 goes in two halves, and an odd one loses 1/65536', () => {
    // First half: x += xmove / 2 (C division, toward zero). Then xmove >>= 1
    // (floors) and x += xmove. For an odd positive move both halves round
    // down, so the thing ends 1/65536 short. (Vanilla splits big moves so
    // collision can't skip through thin walls; the halving is what matters to demos.)
    const p = pushed(20 * FRACUNIT + 1);
    xyMovement(p.level, p);
    expect(p.x).toBe(20 * FRACUNIT);
    // Odd and negative: the halves round in opposite directions and add up exactly.
    const q = pushed(-(20 * FRACUNIT + 1), 20 * FRACUNIT);
    xyMovement(q.level, q);
    expect([q.x, q.y]).toEqual([-(20 * FRACUNIT + 1), 20 * FRACUNIT]);
    // Under MAXMOVE/2 it's one step, odd or not.
    const r = pushed(10 * FRACUNIT + 1);
    xyMovement(r.level, r);
    expect(r.x).toBe(10 * FRACUNIT + 1);
  });

  it('stops dead below STOPSPEED when no move keys are held', () => {
    const mo = walking(STOPSPEED - 1, -(STOPSPEED - 1));
    xyMovement(mo.level, mo);
    expect([mo.momx, mo.momy]).toEqual([0, 0]);
    expect([mo.x, mo.y]).toEqual([STOPSPEED - 1, -(STOPSPEED - 1)]); // it still made this tic's move
  });

  it('keeps applying friction below STOPSPEED while the player holds a move key (it reads mo.player.cmd)', () => {
    const mo = walking(STOPSPEED - 1, 0, 25);
    xyMovement(mo.level, mo);
    expect(mo.momx).toBe(FixedMul(STOPSPEED - 1, FRICTION));
  });

  it('stops a thing that isn’t a player below STOPSPEED: it has no keys to hold', () => {
    const mo = pushed(STOPSPEED - 1);
    xyMovement(mo.level, mo);
    expect(mo.momx).toBe(0);
  });

  it('friction alone brings a running thing to a full stop', () => {
    const mo = walking(16 * FRACUNIT);
    let tics = 0;
    while (mo.momx !== 0) {
      xyMovement(mo.level, mo);
      tics++;
    }
    expect(tics).toBe(planned(16 * FRACUNIT));
    expect(mo.x).toBeGreaterThan(150 * FRACUNIT); // a running player glides ~170 units
    expect(mo.x).toBeLessThan(180 * FRACUNIT);
  });

  it('applies no friction in the air: you keep your speed off a ledge', () => {
    const mo = walking(toFixed(8));
    mo.z = toFixed(10);
    xyMovement(mo.level, mo);
    expect(mo.momx).toBe(toFixed(8));
  });
});

describe('xyMovement (P_XYMovement) into walls', () => {
  /** A player in the two-room map at (x, y) map units, moving `momx` units per tic. */
  const running = (x: number, y: number, momx: number): Mobj => playerAt(twoRooms(), x, y, { momx }).mo;

  it('a player runs straight into a wall: right up to it, then no momentum left', () => {
    // Gliding west at 10 units a tic towards the wall at x = 0. Friction slows it
    // to ~9.1 then ~8.2; the third step would put the box's left edge past x = 0,
    // so it slides instead: up to just short of the wall, nothing left along it.
    const mo = running(40, 64, -10);
    const xs: number[] = [];
    for (let tic = 0; tic < 4; tic++) {
      xyMovement(mo.level, mo);
      xs.push(Math.round((mo.x / FRACUNIT) * 100) / 100);
    }
    expect(xs).toEqual([30, 20.94, 16.26, 16.26]);
    expect([mo.momx, mo.momy]).toEqual([0, 0]);
  });

  it('VANILLA QUIRK: a blocked half-step slides with the full momentum, not the half', () => {
    // 20 units east goes in two 10-unit halves towards the wall at x = 256:
    // 226 → 236 fits, 236 → 246 doesn't. The slide traces the whole 20 (the
    // wall is 0.2 of it away), so it moves 0.16875 · 20 = 3.375 to 239.375,
    // not 0.36875 · 10 = 3.6875 as tracing the blocked half would.
    const mo = running(226, 64, 20);
    xyMovement(mo.level, mo);
    expect(mo.x / FRACUNIT).toBeCloseTo(239.375, 3);
    expect(mo.momx).toBe(0);
  });

  it('VANILLA QUIRK: a big negative move is not split, but the slide still takes it up to the wall', () => {
    // The mirror image, 20 units west towards x = 0: `xmove > MAXMOVE/2` is
    // false for -20, so it's one step, 30 → 10, blocked whole. The slide
    // takes it up to the wall, the same 0.625 short as the eastward run above.
    const mo = running(30, 64, -20);
    xyMovement(mo.level, mo);
    expect(mo.x / FRACUNIT).toBeCloseTo(16.625, 3);
    expect(mo.momx).toBe(0);
  });

  it('walks through an open two-sided line', () => {
    // The middle line at x = 128 is open (no ML_BLOCKING): west room to east room.
    const mo = running(100, 64, 12);
    for (let tic = 0; tic < 6; tic++) xyMovement(mo.level, mo);
    expect(mo.x).toBeGreaterThan(toFixed(150));
    expect(mo.momx).toBeGreaterThan(0);
  });

  it('a thing that isn’t a player stops dead at a wall: no slide, all its momentum gone', () => {
    // North-east at (10, 10) a tic, 4 units short of the north wall. A player
    // would slide 6 east along it (map.test's slideMove case); this stays put.
    const mo = thingAt(twoRooms(), 64, 108, { momx: 10, momy: 10 });
    xyMovement(mo.level, mo);
    expect([mo.x, mo.y, mo.momx, mo.momy]).toEqual([toFixed(64), toFixed(108), 0, 0]);
    // The same push with a player on board slides.
    const p = playerAt(twoRooms(), 64, 108, { momx: 10, momy: 10 }).mo;
    xyMovement(p.level, p);
    expect(p.x).toBeGreaterThan(toFixed(70));
  });

  it('a non-player blocked on the second half of a big move keeps the first half, then stops', () => {
    // 20 east from 225 goes in two halves of 10 towards the wall at x = 256:
    // 225 → 235 fits (box edge 251), 235 → 245 doesn't (261).
    const mo = thingAt(twoRooms(), 225, 64, { momx: 20 });
    xyMovement(mo.level, mo);
    expect([mo.x, mo.momx]).toEqual([toFixed(235), 0]);
  });

  it('relinks the thing as it crosses into the next room', () => {
    const mo = running(100, 64, 12);
    const [west, east] = mo.level.sectors;
    for (let tic = 0; tic < 6; tic++) xyMovement(mo.level, mo);
    expect([west!.thinglist, east!.thinglist]).toEqual([null, mo]);
  });
});

/** A player-sized thing in the open field, feet at `z`, over a floor at `floor` under a 256 ceiling, at rest. */
const fallingAt = (z: number, floor = 0): Mobj => thingAt(openField(), 0, 0, { z, floor, ceiling: 256 });

/** Runs zMovement until the thing is on the floor: its [z, momz] after each tic, in units. */
function fall(mo: Mobj): number[][] {
  const tics: number[][] = [];
  do {
    zMovement(mo);
    tics.push([mo.z / FRACUNIT, mo.momz / FRACUNIT]);
  } while (mo.z !== mo.floorz && tics.length < 100);
  return tics;
}

/** A player whose body is `fallingAt(z, floor)`. */
function fallingPlayerAt(z: number, floor = 0) {
  return playerAt(openField(), 0, 0, { z, floor, ceiling: 256 });
}

describe('zMovement (P_ZMovement)', () => {
  it('leaves a thing standing on its floor alone', () => {
    const mo = fallingAt(24, 24);
    zMovement(mo);
    expect([mo.z, mo.momz]).toEqual([toFixed(24), 0]);
  });

  it('falls one unit per tic faster each tic, starting at 2, until it lands on the floor', () => {
    // The first tic only sets momz (z moves before gravity is applied), so
    // z goes 100, 98, 95, 91, … and the landing tic clamps to the floor.
    expect(fall(fallingAt(100))).toEqual([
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
    const hard = fallingPlayerAt(100);
    hard.mo.world = newWorld(hard.mo.level, sk_medium, new Random());
    fall(hard.mo);
    expect(hard.deltaviewheight).toBe(toFixed(-14) >> 3);
    expect(hard.viewheight).toBe(VIEWHEIGHT); // calcHeight applies the squat, next tic
    expect(hard.mo.world.sounds).toEqual([{ sfx: 'oof', origin: hard.mo }]);
    // Off a 24 step it lands at −7 a tic: not under −8 (GRAVITY × 8), so no squat.
    const soft = fallingPlayerAt(24);
    soft.mo.world = newWorld(soft.mo.level, sk_medium, new Random());
    expect(fall(soft.mo).at(-2)).toEqual([4, -7]);
    expect(soft.deltaviewheight).toBe(0);
    expect(soft.mo.world.sounds).toEqual([]);
  });

  it('does nothing to a view for a thing that isn’t a player', () => {
    const mo = fallingAt(100);
    expect(() => fall(mo)).not.toThrow();
    expect(mo.z).toBe(0);
  });

  it('stops at the ceiling: the head can’t go through it', () => {
    // Rising at 5 a tic with the head 2 below a 128 ceiling: clamped, and the rise stops.
    const mo = thingAt(openField(), 0, 0, { z: 70, floor: 0, ceiling: 128 });
    mo.momz = toFixed(5);
    zMovement(mo);
    expect(mo.z).toBe(toFixed(128 - 56));
    expect(mo.momz).toBe(0);
  });

  it('MF_NOGRAVITY: hangs in the air, or drifts at its own momz, never pulled down', () => {
    // A lamp hung from the ceiling (its 56-unit body just under 128), and a puff rising at 1 a tic.
    const lamp = thingAt(openField(), 0, 0, { z: 72, floor: 0, ceiling: 128, flags: MF_NOGRAVITY });
    zMovement(lamp);
    expect([lamp.z, lamp.momz]).toEqual([toFixed(72), 0]);
    const puff = thingAt(openField(), 0, 0, { z: 40, floor: 0, ceiling: 128, flags: MF_NOGRAVITY });
    puff.momz = FRACUNIT;
    zMovement(puff);
    zMovement(puff);
    expect([puff.z, puff.momz]).toEqual([toFixed(42), FRACUNIT]);
  });

  it('steps up smoothly: the feet snap onto the step, the eyes drop by it and start to climb back', () => {
    // tryMove has put the box over a 24 floor; the feet are still at 0.
    const player = fallingPlayerAt(0, 24);
    zMovement(player.mo);
    expect(player.mo.z).toBe(toFixed(24));
    expect(player.mo.momz).toBe(0);
    expect(player.viewheight).toBe(VIEWHEIGHT - toFixed(24)); // eyes still where they were: 17 up
    expect(player.deltaviewheight).toBe(toFixed(24) >> 3); // climbs back at 3 a tic, slowing (calcHeight)
  });
});

describe('zMovement (P_ZMovement): a floating monster drifts towards its target’s height', () => {
  /** A cacodemon (height 56) at (64, 64) with z `z`, after a target at (tx, 64) standing at `tz`, under a 1000 ceiling. */
  function caco(z: number, tx: number, tz: number): Mobj {
    const world = newWorld(twoRooms(), sk_medium, new Random());
    const mo = spawnMobj(world, toFixed(64), toFixed(64), toFixed(z), mobjinfo[mobjType('MT_HEAD')]!);
    mo.ceilingz = toFixed(1000);
    mo.target = thingAt(world.level, tx, 64, { z: tz });
    return mo;
  }

  it('the target’s middle well above (closer than 3× the height gap): rises FLOATSPEED (4)', () => {
    // delta = target z + own height / 2 − z = 100 + 28 − 0 = 128; 3 × 128 = 384 > 64 away.
    const mo = caco(0, 128, 100);
    zMovement(mo);
    expect(mo.z).toBe(FLOATSPEED);
  });

  it('well below: sinks; level with it, or far off: stays', () => {
    const below = caco(200, 128, 0); // delta = 28 − 200 = −172: 516 > 64
    zMovement(below);
    expect(below.z).toBe(toFixed(200) - FLOATSPEED);
    const level = caco(0, 128, -28); // delta = 0
    zMovement(level);
    expect(level.z).toBe(0);
    const far = caco(0, 1000, 100); // 3 × 128 = 384 < 936 away
    zMovement(far);
    expect(far.z).toBe(0);
  });

  it('not while it’s rising or sinking to clear a step (MF_INFLOAT), and not with no target', () => {
    const busy = caco(0, 128, 100);
    busy.flags |= MF_INFLOAT;
    zMovement(busy);
    expect(busy.z).toBe(0);
    const alone = caco(0, 128, 100);
    alone.target = null;
    zMovement(alone);
    expect(alone.z).toBe(0);
  });
});

describe('mobjThinker (P_MobjThinker): what every mobj does each tic', () => {
  it('moves a thing with momentum, then lets it fall: xyMovement, then zMovement', () => {
    const mo = thingAt(openField(), 0, 0, { z: 10, floor: 0, momx: 3 });
    mobjThinker(mo);
    expect([mo.x, mo.z, mo.momz]).toEqual([toFixed(3), toFixed(10), -2 * GRAVITY]);
  });

  it('is what a mobj’s think() runs', () => {
    const mo = thingAt(openField(), 0, 0, { momx: 3 });
    mo.think();
    expect(mo.x).toBe(toFixed(3));
  });

  it('leaves a thing at rest on its floor exactly as it was', () => {
    const mo = thingAt(openField(), 0, 0, { z: 24, floor: 24 });
    mobjThinker(mo);
    expect([mo.x, mo.y, mo.z, mo.momx, mo.momy, mo.momz]).toEqual([0, 0, toFixed(24), 0, 0, 0]);
  });
});

describe('missiles in flight (the MF_MISSILE parts of P_XYMovement, P_ZMovement, P_MobjThinker)', () => {
  /** The two-room map in a fresh world, with `sectors` swapped in (to lower a ceiling, or make it sky). */
  function roomsWorld(sectors: readonly MapSectorSpec[] = TWO_ROOM_MAP.sectors): World {
    return newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, sectors }))), 'MAP01'), sk_medium, new Random());
  }
  /** A rocket at (x, y, z) map units with momentum (momx, momy, momz) in map units a tic. */
  function rocketAt(world: World, x: number, y: number, z: number, mom: [number, number, number]): Mobj {
    const mo = spawnMobj(world, toFixed(x), toFixed(y), toFixed(z), mobjinfo[mobjType('MT_ROCKET')]!);
    [mo.momx, mo.momy, mo.momz] = mom.map(toFixed) as [number, number, number];
    return mo;
  }
  const S_EXPLODE1 = stateNum('S_EXPLODE1');

  it('flies at its full speed every tic: no friction, even skimming the floor', () => {
    const world = roomsWorld();
    const rocket = rocketAt(world, 40, 64, 0, [10, 0, 0]);
    xyMovement(world.level, rocket);
    xyMovement(world.level, rocket);
    expect(rocket.x).toBe(toFixed(60));
    expect(rocket.momx).toBe(toFixed(10));
  });

  it('bursts on a wall: stopped dead, in its death state, no longer a missile', () => {
    const world = roomsWorld();
    // 8 units from the east wall (x 256), radius 11: the next 10-unit step is blocked.
    const rocket = rocketAt(world, 237, 64, 40, [10, 0, 0]);
    mobjThinker(rocket);
    expect(rocket.state).toBe(S_EXPLODE1);
    expect(rocket.flags & MF_MISSILE).toBe(0);
    expect([rocket.momx, rocket.momy, rocket.momz]).toEqual([0, 0, 0]);
    expect(rocket.x).toBe(toFixed(237));
  });

  it("bursts on a step more than 24 above it, but rides up one that isn't (it's a tryMove like a walker's)", () => {
    const high = roomsWorld([TWO_ROOM_MAP.sectors[0]!, { floor: 40, ceiling: 128 }]);
    const blocked = rocketAt(high, 110, 64, 0, [10, 0, 0]);
    xyMovement(high.level, blocked);
    expect(blocked.state).toBe(S_EXPLODE1);

    const world = roomsWorld(); // the usual 24-unit step
    const skims = rocketAt(world, 110, 64, 0, [10, 0, 0]);
    xyMovement(world.level, skims);
    expect(skims.flags & MF_MISSILE).toBeTruthy();
    expect(skims.floorz).toBe(toFixed(24)); // zMovement then finds it under its floor: it bursts there
    zMovement(skims);
    expect(skims.state).toBe(S_EXPLODE1);
  });

  it('bursts on the floor and on the ceiling (zMovement), set on the surface it hit', () => {
    const world = roomsWorld();
    const down = rocketAt(world, 64, 64, 5, [0, 0, -10]);
    zMovement(down);
    expect([down.z, down.state, down.flags & MF_MISSILE]).toEqual([0, S_EXPLODE1, 0]);

    const up = rocketAt(world, 64, 64, 110, [0, 0, 15]);
    zMovement(up);
    expect(up.z).toBe(toFixed(128 - 8)); // its 8-unit height under the ceiling
    expect(up.state).toBe(S_EXPLODE1);
  });

  it('the sky hack: blocked by the wall under a lower sky, it vanishes instead of bursting', () => {
    // The west room (line 6's back sector) gets a sky ceiling at 64. A rocket
    // at 80 in the east room, flying west, can't fit under it.
    const world = roomsWorld([{ floor: 0, ceiling: 64, ceilingpic: SKYFLATNAME }, TWO_ROOM_MAP.sectors[1]!]);
    const rocket = rocketAt(world, 140, 64, 80, [-10, 0, 0]);
    const tics = rocket.tics;
    mobjThinker(rocket);
    expect(rocket.removed).toBe(true);
    expect(rocket.state).not.toBe(S_EXPLODE1);
    // Removed mid-move: the rest of the tic (zMovement, the state's countdown) is skipped.
    expect(rocket.tics).toBe(tics);
  });

  it("VANILLA QUIRK: the hack asks only the line's back sector, so a sky on the front side still gets a burst", () => {
    // Now the east room (line 6's front sector) has the low sky. A rocket at
    // 80 in the west, flying east, hits the wall under that sky and explodes.
    const world = roomsWorld([TWO_ROOM_MAP.sectors[0]!, { floor: 24, ceiling: 64, ceilingpic: SKYFLATNAME }]);
    const rocket = rocketAt(world, 112, 64, 80, [10, 0, 0]);
    mobjThinker(rocket);
    expect(rocket.removed).toBe(false);
    expect(rocket.state).toBe(S_EXPLODE1);
  });
});

describe('a body hanging over a ledge keeps sliding (the MF_CORPSE check in P_XYMovement)', () => {
  /** A thing on the edge of the 24-unit step: its centre is over the floor at 0 (x 120), its box still on the step (from x 128). */
  function hanging(momx: number, flags: number, momy = 0): Mobj {
    const mo = thingAt(twoRooms(), 120, 64, { z: 24, flags });
    mo.momx = momx;
    mo.momy = momy;
    return mo;
  }

  it('no friction while it moves more than a quarter unit a tic, along either axis', () => {
    const west = hanging(-FRACUNIT, MF_CORPSE);
    xyMovement(west.level, west);
    expect([west.floorz, west.momx]).toEqual([toFixed(24), -FRACUNIT]);
    const north = hanging(0, MF_CORPSE, FRACUNIT);
    xyMovement(north.level, north);
    expect(north.momy).toBe(FRACUNIT);
  });

  it('slower than that, friction as usual; and always for the living', () => {
    const slow = hanging(-FRACUNIT / 4, MF_CORPSE);
    xyMovement(slow.level, slow);
    expect(slow.momx).toBe(FixedMul(-FRACUNIT / 4, FRICTION));
    const alive = hanging(-FRACUNIT, 0);
    xyMovement(alive.level, alive);
    expect(alive.momx).toBe(FixedMul(-FRACUNIT, FRICTION));
  });

  it('flat on one floor, a body slows down like anything else', () => {
    const mo = thingAt(twoRooms(), 64, 64, { flags: MF_CORPSE });
    mo.momx = FRACUNIT;
    xyMovement(mo.level, mo);
    expect(mo.momx).toBe(FixedMul(FRACUNIT, FRICTION));
  });

  it('so it slides off and drops', () => {
    // 0.6 units a tic: with friction it would stop 2 units short of the drop.
    const mo = hanging(-Math.trunc(0.6 * FRACUNIT), MF_CORPSE);
    for (let i = 0; i < 40; i++) mobjThinker(mo);
    expect(mo.z).toBe(0);
  });
});
