import { describe, expect, it } from '@jest/globals';
import { mapLumps, type MapThingSpec } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { ANG45, ANG90, ANG180, ANG270 } from '../math/angle';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { emptyTicCmd, type TicCmd } from '../game/ticcmd';
import { MF_DROPOFF } from './mobjFlags';
import {
  calcHeight,
  FRICTION,
  MAXBOB,
  MAXMOVE,
  movePlayer,
  type Player,
  PLAYERHEIGHT,
  PLAYERRADIUS,
  playerThink,
  spawnPlayer,
  STOPSPEED,
  thrust,
  VIEWHEIGHT,
  xyMovement,
} from './player';

/** The two-room fixture with its things replaced. */
function levelWith(things: MapThingSpec[]): Level {
  return loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, things }))), 'MAP01');
}

/** The two-room fixture as it is: walls at x = 0, x = 256, y = 0 and y = 128. */
const twoRooms = (): Level => levelWith(TWO_ROOM_MAP.things);

/**
 * Nowhere near a wall: the two-room map with its one-block blockmap moved
 * far off, so every point these tests reach is off the grid and has no
 * lines nearby. For testing momentum and friction on their own.
 */
const OPEN_FIELD = loadLevel(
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

describe('spawnPlayer (P_SpawnPlayer)', () => {
  it('stands on the player 1 start, in fixed point, not moving', () => {
    const p = spawnPlayer(levelWith([{ x: 64, y: -32, angle: 90, type: 1 }]));
    expect([p.x, p.y]).toEqual([toFixed(64), toFixed(-32)]);
    expect([p.momx, p.momy]).toEqual([0, 0]);
    expect(p.angle).toBe(ANG90);
    expect(p.radius).toBe(PLAYERRADIUS);
  });

  it('uses the type-1 thing, not other players’ starts or monsters', () => {
    const p = spawnPlayer(
      levelWith([
        { x: 10, y: 10, angle: 0, type: 2 }, // player 2 start
        { x: 20, y: 20, angle: 0, type: 3004 },
        { x: 30, y: 40, angle: 180, type: 1 },
      ]),
    );
    expect([p.x, p.y, p.angle]).toEqual([toFixed(30), toFixed(40), ANG180]);
  });

  it('snaps the facing down to a multiple of 45° (integer division)', () => {
    const facing = (angle: number): number => spawnPlayer(levelWith([{ x: 0, y: 0, angle, type: 1 }])).angle;
    expect(facing(0)).toBe(0);
    expect(facing(44)).toBe(0);
    expect(facing(89)).toBe(ANG45);
    expect(facing(270)).toBe(ANG270);
    expect(facing(359)).toBe((7 * ANG45) >>> 0);
  });

  it('stands on the floor of the sector it starts in, eyes VIEWHEIGHT up, with MF_DROPOFF', () => {
    // The east room of the two-room map: floor 24, ceiling 128.
    const p = spawnPlayer(levelWith([{ x: 192, y: 64, angle: 0, type: 1 }]));
    expect([p.z, p.floorz, p.ceilingz]).toEqual([toFixed(24), toFixed(24), toFixed(128)]);
    expect([p.height, p.momz]).toEqual([PLAYERHEIGHT, 0]);
    expect([p.viewheight, p.deltaviewheight, p.viewz]).toEqual([VIEWHEIGHT, 0, toFixed(24 + 41)]);
    expect(p.flags & MF_DROPOFF).toBeTruthy();
    expect(PLAYERHEIGHT).toBe(toFixed(56));
  });

  it('throws if the map has no player 1 start', () => {
    expect(() => spawnPlayer(levelWith([{ x: 0, y: 0, angle: 0, type: 2 }]))).toThrow(/player 1 start/);
  });

  it('has vanilla’s radius', () => {
    expect(PLAYERRADIUS).toBe(16 * FRACUNIT);
  });
});

/** A player at the origin, standing still on a 0 floor under a 128 ceiling, facing `angle`. */
const still = (angle = 0): Player => ({
  x: 0,
  y: 0,
  z: 0,
  radius: PLAYERRADIUS,
  height: toFixed(56),
  angle,
  momx: 0,
  momy: 0,
  momz: 0,
  floorz: 0,
  ceilingz: toFixed(128),
  flags: MF_DROPOFF,
  viewz: VIEWHEIGHT,
  viewheight: VIEWHEIGHT,
  deltaviewheight: 0,
  bob: 0,
});
const cmd = (fields: Partial<TicCmd>): TicCmd => ({ ...emptyTicCmd(), ...fields });

describe('thrust (P_Thrust)', () => {
  // forwardmove 25 (walking) becomes a thrust of 25 × 2048 = 51200 = 0.78 units.
  const WALK = 25 * 2048;

  it('east: all of it goes into momx, less a hair (finecosine[0] is 65535, not 65536)', () => {
    const p = still();
    thrust(p, 0, WALK);
    expect([p.momx, p.momy]).toEqual([51199, 0 + 19]); // finesine[0] is 25, not 0: 51200 × 25 >> 16 = 19
  });

  it('north: momy, and a sliver of momx because cos(90°) in the table is −25, not 0', () => {
    const p = still();
    thrust(p, ANG90, WALK);
    expect([p.momx, p.momy]).toEqual([-20, 51199]); // FixedMul floors: −19.5 → −20
  });

  it('west and south are the mirror images', () => {
    const w = still();
    thrust(w, ANG180, WALK);
    expect([w.momx, w.momy]).toEqual([-51200, -20]);
    const s = still();
    thrust(s, ANG270, WALK);
    expect([s.momx, s.momy]).toEqual([19, -51200]);
  });

  it('adds to the momentum already there', () => {
    const p = { ...still(), momx: 1000, momy: -1000 };
    thrust(p, ANG90, WALK);
    expect([p.momx, p.momy]).toEqual([980, 50199]);
  });
});

describe('movePlayer (P_MovePlayer)', () => {
  it('only thrusts with the feet on the ground: in the air the keys still turn you, but don’t push', () => {
    const p = { ...still(), z: toFixed(10) }; // 10 units above its floor
    movePlayer(p, cmd({ forwardmove: 50, sidemove: 40, angleturn: 640 }));
    expect([p.momx, p.momy]).toEqual([0, 0]);
    expect(p.angle).toBe(640 << 16);
  });

  it('turns by angleturn << 16, wrapping round as a BAM angle', () => {
    const p = still();
    movePlayer(p, cmd({ angleturn: 640 }));
    expect(p.angle).toBe(640 << 16);
    movePlayer(p, cmd({ angleturn: -1280 }));
    expect(p.angle).toBe((-640 << 16) >>> 0); // turned right past east: just under a full turn
  });

  it('turns first, then thrusts along the new facing', () => {
    const p = still();
    movePlayer(p, cmd({ angleturn: ANG90 >>> 16, forwardmove: 25 }));
    expect(p.angle).toBe(ANG90);
    expect([p.momx, p.momy]).toEqual([-20, 51199]);
  });

  it('sidemove thrusts 90° clockwise of the facing: positive is to the right', () => {
    const p = still(ANG90); // facing north, so right is east
    movePlayer(p, cmd({ sidemove: 24 }));
    expect(p.momx).toBe(49151); // 24 × 2048 × 65535 >> 16
    expect(Math.abs(p.momy)).toBeLessThan(20);
  });

  it('backwards is a negative forwardmove', () => {
    const p = still();
    movePlayer(p, cmd({ forwardmove: -25 }));
    expect(p.momx).toBe(-51200); // floors to −51199.2 → −51200
  });

  it('does nothing with an empty cmd', () => {
    const p = still(ANG45);
    movePlayer(p, emptyTicCmd());
    expect(p).toEqual(still(ANG45));
  });
});

describe('xyMovement (P_XYMovement) in the open', () => {
  it('keeps vanilla’s constants', () => {
    expect(FRICTION).toBe(0xe800); // 59392 / 65536 = 0.90625
    expect(STOPSPEED).toBe(0x1000); // 1/16 of a unit per tic
    expect(MAXMOVE).toBe(30 * FRACUNIT);
  });

  it('moves by the momentum, then applies friction to it', () => {
    const p = { ...still(), momx: 51200, momy: -51200 };
    xyMovement(OPEN_FIELD, p, emptyTicCmd());
    expect([p.x, p.y]).toEqual([51200, -51200]);
    expect([p.momx, p.momy]).toEqual([46400, -46400]); // × 0.90625 exactly
  });

  it('caps momentum at MAXMOVE on each axis before moving', () => {
    const p = { ...still(), momx: 40 * FRACUNIT, momy: -40 * FRACUNIT };
    xyMovement(OPEN_FIELD, p, emptyTicCmd());
    expect([p.x, p.y]).toEqual([MAXMOVE, -MAXMOVE]);
  });

  it('VANILLA QUIRK: a move over MAXMOVE/2 goes in two halves, and an odd one loses 1/65536', () => {
    // First half: x += xmove / 2 (C division, toward zero). Then xmove >>= 1
    // (floors) and x += xmove. For an odd positive move both halves round
    // down, so the player ends 1/65536 short. (Vanilla splits big moves so
    // collision can't skip through thin walls; the halving is what matters to demos.)
    const p = { ...still(), momx: 20 * FRACUNIT + 1 };
    xyMovement(OPEN_FIELD, p, emptyTicCmd());
    expect(p.x).toBe(20 * FRACUNIT);
    // Odd and negative: the halves round in opposite directions and add up exactly.
    const q = { ...still(), momx: -(20 * FRACUNIT + 1), momy: 20 * FRACUNIT };
    xyMovement(OPEN_FIELD, q, emptyTicCmd());
    expect([q.x, q.y]).toEqual([-(20 * FRACUNIT + 1), 20 * FRACUNIT]);
    // Under MAXMOVE/2 it's one step, odd or not.
    const r = { ...still(), momx: 10 * FRACUNIT + 1 };
    xyMovement(OPEN_FIELD, r, emptyTicCmd());
    expect(r.x).toBe(10 * FRACUNIT + 1);
  });

  it('stops dead below STOPSPEED when no move keys are held', () => {
    const p = { ...still(), momx: STOPSPEED - 1, momy: -(STOPSPEED - 1) };
    xyMovement(OPEN_FIELD, p, emptyTicCmd());
    expect([p.momx, p.momy]).toEqual([0, 0]);
    expect([p.x, p.y]).toEqual([STOPSPEED - 1, -(STOPSPEED - 1)]); // it still made this tic's move
  });

  it('keeps applying friction below STOPSPEED while a move key is held', () => {
    const p = { ...still(), momx: STOPSPEED - 1 };
    xyMovement(OPEN_FIELD, p, cmd({ forwardmove: 25 }));
    expect(p.momx).toBe(FixedMul(STOPSPEED - 1, FRICTION));
  });

  it('friction alone brings a running player to a full stop', () => {
    const p = { ...still(), momx: 16 * FRACUNIT };
    let tics = 0;
    while (p.momx !== 0) {
      xyMovement(OPEN_FIELD, p, emptyTicCmd());
      tics++;
    }
    expect(tics).toBe(planned(16 * FRACUNIT));
    expect(p.x).toBeGreaterThan(150 * FRACUNIT); // a running player glides ~170 units
    expect(p.x).toBeLessThan(180 * FRACUNIT);
  });

  it('does nothing when standing still', () => {
    const p = still(ANG45);
    xyMovement(OPEN_FIELD, p, emptyTicCmd());
    expect(p).toEqual(still(ANG45));
  });

  it('applies no friction in the air: you keep your speed off a ledge', () => {
    const p = { ...still(), z: toFixed(10), momx: toFixed(8) };
    xyMovement(OPEN_FIELD, p, emptyTicCmd());
    expect(p.momx).toBe(toFixed(8));
  });
});

describe('xyMovement (P_XYMovement) into walls', () => {
  /** A player in the two-room map at (x, y) map units, moving `momx` units per tic. */
  const moving = (x: number, y: number, momx: number): Player => ({
    ...still(),
    x: toFixed(x),
    y: toFixed(y),
    momx: toFixed(momx),
  });

  it('runs straight into a wall: right up to it, then no momentum left', () => {
    // Gliding west at 10 units a tic towards the wall at x = 0. Friction slows it
    // to ~9.1 then ~8.2; the third step would put the box's left edge past x = 0,
    // so it slides instead: up to just short of the wall, nothing left along it.
    const p = moving(40, 64, -10);
    const xs: number[] = [];
    for (let tic = 0; tic < 4; tic++) {
      xyMovement(twoRooms(), p, emptyTicCmd());
      xs.push(Math.round((p.x / FRACUNIT) * 100) / 100);
    }
    expect(xs).toEqual([30, 20.94, 16.26, 16.26]);
    expect([p.momx, p.momy]).toEqual([0, 0]);
  });

  it('runs diagonally into a wall and slides along it', () => {
    // Facing north-east, running, from 30 units below the north wall (y = 128).
    const level = twoRooms();
    const p: Player = { ...still(ANG45), x: toFixed(40), y: toFixed(82) };
    const path: [number, number][] = [];
    for (let tic = 0; tic < 12; tic++) {
      playerThink(level, p, cmd({ forwardmove: 50 }), tic);
      path.push([p.x / FRACUNIT, p.y / FRACUNIT]);
    }
    // It reaches the wall on tic 8 and stays against it (centre at most 112)…
    expect(Math.max(...path.map(([, y]) => y))).toBeLessThanOrEqual(112);
    expect(path[7]![1]).toBeGreaterThan(111);
    expect(p.momy).toBe(0); // each tic's slide drops the push into the wall
    // …but keeps going east every tic instead of sticking, speeding up as the
    // east half of each tic's thrust survives: ~15 units in the next 4 tics.
    for (let i = 1; i < path.length; i++) expect(path[i]![0]).toBeGreaterThan(path[i - 1]![0]);
    expect(path.at(-1)![0] - path[7]![0]).toBeGreaterThan(14);
  });

  it('VANILLA QUIRK: a blocked half-step slides with the full momentum, not the half', () => {
    // 20 units east goes in two 10-unit halves towards the wall at x = 256:
    // 226 → 236 fits, 236 → 246 doesn't. The slide traces the whole 20 (the
    // wall is 0.2 of it away), so it moves 0.16875 · 20 = 3.375 to 239.375,
    // not 0.36875 · 10 = 3.6875 as tracing the blocked half would.
    const p = moving(226, 64, 20);
    xyMovement(twoRooms(), p, emptyTicCmd());
    expect(p.x / FRACUNIT).toBeCloseTo(239.375, 3);
    expect(p.momx).toBe(0);
  });

  it('VANILLA QUIRK: a big negative move is not split, but the slide still takes it up to the wall', () => {
    // The mirror image, 20 units west towards x = 0: `xmove > MAXMOVE/2` is
    // false for -20, so it's one step, 30 → 10, blocked whole. In Lesson 32
    // that meant no move at all; the slide now takes it up to the wall, the
    // same 0.625 short as the eastward run above.
    const p = moving(30, 64, -20);
    xyMovement(twoRooms(), p, emptyTicCmd());
    expect(p.x / FRACUNIT).toBeCloseTo(16.625, 3);
    expect(p.momx).toBe(0);
  });

  it('walks through an open two-sided line', () => {
    // The middle line at x = 128 is open (no ML_BLOCKING): west room to east room.
    const p = moving(100, 64, 12);
    for (let tic = 0; tic < 6; tic++) xyMovement(twoRooms(), p, emptyTicCmd());
    expect(p.x).toBeGreaterThan(toFixed(150));
    expect(p.momx).toBeGreaterThan(0);
  });

  it('holding forward into a wall keeps you pressed against it, never through it', () => {
    const level = twoRooms();
    const p: Player = { ...still(ANG90), x: toFixed(64), y: toFixed(64) }; // facing north
    const ys: number[] = [];
    for (let tic = 0; tic < 35; tic++) {
      playerThink(level, p, cmd({ forwardmove: 50 }), tic);
      ys.push(p.y);
    }
    // The north wall is at y = 128, so the centre can never pass 112.
    expect(Math.max(...ys)).toBeLessThanOrEqual(toFixed(112));
    expect(ys.at(-1)! / FRACUNIT).toBeGreaterThan(100); // but it got close
  });
});

/** How many tics friction takes to stop momentum `m`, worked out independently. */
function planned(m: number): number {
  let tics = 1;
  while (m >= STOPSPEED) {
    m = FixedMul(m, FRICTION);
    tics++;
  }
  return tics;
}

describe('playerThink (P_PlayerThink + the player’s mobj thinker)', () => {
  /** Units moved in the last tic after holding `cmd` for a few seconds. */
  function topSpeed(c: TicCmd): number {
    const p = still();
    let x = 0;
    let step = 0;
    for (let i = 0; i < 140; i++) {
      playerThink(OPEN_FIELD, p, c, i);
      step = p.x - x;
      x = p.x;
    }
    return step / FRACUNIT;
  }

  it('walking settles at about 8.3 units per tic, running at about 16.7', () => {
    // Steady state: thrust T, friction f, moved per tic = T / (1 − f) = 0.78 / 0.09375.
    expect(topSpeed(cmd({ forwardmove: 25 }))).toBeCloseTo(8.33, 1);
    expect(topSpeed(cmd({ forwardmove: 50 }))).toBeCloseTo(16.67, 1);
  });

  it('turns, thrusts and moves in the same tic', () => {
    const p = still();
    playerThink(OPEN_FIELD, p, cmd({ angleturn: ANG90 >>> 16, forwardmove: 25 }), 0);
    expect(p.angle).toBe(ANG90);
    expect([p.x, p.y]).toEqual([-20, 51199]); // moved by this tic's thrust
    expect([p.momx, p.momy]).toEqual([FixedMul(-20, FRICTION), FixedMul(51199, FRICTION)]);
  });
});

describe('calcHeight (P_CalcHeight)', () => {
  /** Where the eyes are above the feet after calcHeight, in units. */
  const eyeHeight = (p: Player): number => (p.viewz - p.z) / FRACUNIT;

  it('at rest: the eyes are VIEWHEIGHT (41) above the feet, with no bob', () => {
    const p = { ...still(), z: toFixed(24), floorz: toFixed(24) };
    calcHeight(p, 7);
    expect(p.bob).toBe(0);
    expect(p.viewz).toBe(toFixed(24 + 41));
  });

  it('bobs by a quarter of the speed squared, capped at MAXBOB (16 units)', () => {
    const moving = (momx: number, momy: number): number => {
      const p = { ...still(), momx: toFixed(momx), momy: toFixed(momy) };
      calcHeight(p, 0);
      return p.bob / FRACUNIT;
    };
    expect(moving(4, 0)).toBe(4); // 16 / 4
    expect(moving(3, 4)).toBe(6.25); // 25 / 4: the true speed, squared, no square root needed
    expect(moving(10, 0)).toBe(16); // 25 would be over the cap
    expect(MAXBOB).toBe(toFixed(16));
  });

  it('swings the eyes up and down by at most half the bob, in a wave about 20 tics long', () => {
    // Walking speed: the bob is capped, so the eyes swing between 33 and 49.
    const offsets: number[] = [];
    for (let leveltime = 0; leveltime < 40; leveltime++) {
      const p = { ...still(), momx: toFixed(8) };
      calcHeight(p, leveltime);
      offsets.push(eyeHeight(p) - 41);
    }
    expect(Math.max(...offsets)).toBeLessThanOrEqual(8);
    expect(Math.min(...offsets)).toBeGreaterThanOrEqual(-8);
    expect(Math.max(...offsets)).toBeGreaterThan(7.9);
    expect(Math.min(...offsets)).toBeLessThan(-7.9);
    expect(offsets[0]).toBe((8 * 25) / FRACUNIT); // finesine[0] is 25/65536, not 0 (Lesson 06)
    expect(offsets[5]).toBeCloseTo(8, 1); // a quarter of the way round: the top
    expect(offsets[10]).toBeCloseTo(0, 1);
    expect(offsets[15]).toBeCloseTo(-8, 1); // the bottom
    // VANILLA QUIRK: 20 tics × 409 is 8180 fine angles, 12 short of a full
    // turn (8192): the wave comes back a hair early, and drifts each cycle.
    expect(offsets[20]).toBeCloseTo(8 * Math.sin((-12 / 8192) * 2 * Math.PI), 2);
  });

  it('eases the eyes back up after a step up, faster each tic, never below half VIEWHEIGHT', () => {
    // What zMovement leaves after a 24 step: eyes 17 up, climbing at 3 a tic.
    const p = { ...still(), viewheight: toFixed(17), deltaviewheight: toFixed(3) };
    const heights: number[] = [];
    for (let tic = 0; tic < 8; tic++) {
      calcHeight(p, 0);
      heights.push(p.viewheight / FRACUNIT);
    }
    // 17 + 3 = 20 is under 20.5 (VIEWHEIGHT / 2), so it's held there; the
    // push grows by a quarter each tic: +3.25, +3.5, … until it passes 41.
    expect(heights).toEqual([20.5, 23.75, 27.25, 31, 35, 39.25, 41, 41]);
    expect(p.deltaviewheight).toBe(0);
  });

  it('dips the eyes after a hard landing, then brings them back', () => {
    // A landing at −14 a tic: zMovement set deltaviewheight to −14/8.
    const p = { ...still(), deltaviewheight: toFixed(-14) >> 3 };
    const heights: number[] = [];
    for (let tic = 0; tic < 30 && (tic === 0 || p.deltaviewheight !== 0); tic++) {
      calcHeight(p, 0);
      heights.push(p.viewheight / FRACUNIT);
    }
    expect(Math.min(...heights)).toBe(34); // 41 − 1.75 − 1.5 − … − 0.25
    expect(heights.at(-1)).toBe(41);
    expect(heights.length).toBeLessThan(30);
  });

  it('keeps the eyes at least 4 units under the ceiling', () => {
    const p = { ...still(), ceilingz: toFixed(40) };
    calcHeight(p, 0);
    expect(p.viewz).toBe(toFixed(36));
  });

  it('VANILLA QUIRK: in the air there is no bob, no easing, and no ceiling clamp', () => {
    // Falling (feet above the floor), moving fast, under a low ceiling.
    const p = { ...still(), z: toFixed(100), ceilingz: toFixed(120), momx: toFixed(10), viewheight: toFixed(30), deltaviewheight: toFixed(2) };
    calcHeight(p, 5);
    // Vanilla clamps z + VIEWHEIGHT to the ceiling and then overwrites it with
    // z + viewheight, unclamped: the eyes can end up above the ceiling.
    expect(p.viewz).toBe(toFixed(130));
    expect([p.viewheight, p.deltaviewheight]).toEqual([toFixed(30), toFixed(2)]);
    expect(p.bob).toBe(MAXBOB); // still worked out (the weapon sways with it, Lesson 42)
  });
});

describe('playerThink on steps and ledges', () => {
  /** Hold `c` for `tics` tics from `p` in the two-room map: the player after each tic. */
  function walk(p: Player, c: TicCmd, tics: number): Player[] {
    const level = twoRooms();
    const after: Player[] = [];
    for (let tic = 0; tic < tics; tic++) {
      playerThink(level, p, c, tic);
      after.push({ ...p });
    }
    return after;
  }

  it('walks up the 24-unit step: the feet go up in one tic, the eyes glide up after them', () => {
    // From the west room (floor 0) east into the east room (floor 24).
    const path = walk({ ...still(), x: toFixed(64), y: toFixed(64) }, cmd({ forwardmove: 25 }), 30);
    const up = path.findIndex((p) => p.z !== 0);
    expect(up).toBeGreaterThan(0);
    expect(path.slice(up).every((p) => p.z === toFixed(24))).toBe(true); // no fall back down
    // The tic the feet snap up, the eyes barely move: viewheight drops by the step.
    const eyes = path.map((p) => p.viewz / FRACUNIT);
    expect(path[up]!.viewheight).toBeLessThan(VIEWHEIGHT);
    expect(Math.abs(eyes[up]! - eyes[up - 1]!)).toBeLessThan(10);
    // …and climb back to 41 within a few tics.
    expect(path[up + 8]!.viewheight).toBe(VIEWHEIGHT);
    expect(path.at(-1)!.x).toBeGreaterThan(toFixed(150));
  });

  it('walks off the step: falls from when the box clears the edge, keeping its speed, and lands softly', () => {
    // From the east room (floor 24) west, running, into the west room (floor 0).
    const start = { ...still(ANG180), x: toFixed(200), y: toFixed(64), z: toFixed(24), floorz: toFixed(24) };
    const path = walk(start, cmd({ forwardmove: 50 }), 30);
    const airborne = path.map((p, i) => [i, p] as const).filter(([, p]) => p.z > p.floorz);
    expect(airborne.length).toBeGreaterThan(2);
    // The floor drops only once the whole box (16 each side) is west of x = 128.
    const [first] = airborne[0]!;
    expect(path[first]!.x + PLAYERRADIUS).toBeLessThan(toFixed(128));
    expect(path[first - 1]!.floorz).toBe(toFixed(24));
    // In the air: no thrust and no friction, so momx doesn't change.
    for (const [i] of airborne.slice(1)) expect(path[i]!.momx).toBe(path[i - 1]!.momx);
    // Falling: momz −2, −3, …, and down on the floor at the end with no squat.
    expect(airborne.map(([, p]) => p.momz / FRACUNIT)).toEqual(airborne.map((_, k) => -2 - k));
    expect(path.at(-1)!.z).toBe(0);
    expect(path.at(-1)!.viewheight).toBe(VIEWHEIGHT);
  });
});
