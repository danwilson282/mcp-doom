import { describe, expect, it } from '@jest/globals';
import { mapLumps, type MapThingSpec } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { ANG45, ANG90, ANG180, ANG270 } from '../math/angle';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { emptyTicCmd, type TicCmd } from '../game/ticcmd';
import {
  FRICTION,
  MAXMOVE,
  movePlayer,
  type Player,
  PLAYERRADIUS,
  playerThink,
  spawnPlayer,
  STOPSPEED,
  thrust,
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

  it('throws if the map has no player 1 start', () => {
    expect(() => spawnPlayer(levelWith([{ x: 0, y: 0, angle: 0, type: 2 }]))).toThrow(/player 1 start/);
  });

  it('has vanilla’s radius', () => {
    expect(PLAYERRADIUS).toBe(16 * FRACUNIT);
  });
});

/** A player at the origin, standing still, facing `angle`. */
const still = (angle = 0): Player => ({ x: 0, y: 0, radius: PLAYERRADIUS, angle, momx: 0, momy: 0 });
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
      playerThink(level, p, cmd({ forwardmove: 50 }));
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
      playerThink(level, p, cmd({ forwardmove: 50 }));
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
      playerThink(OPEN_FIELD, p, c);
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
    playerThink(OPEN_FIELD, p, cmd({ angleturn: ANG90 >>> 16, forwardmove: 25 }));
    expect(p.angle).toBe(ANG90);
    expect([p.x, p.y]).toEqual([-20, 51199]); // moved by this tic's thrust
    expect([p.momx, p.momy]).toEqual([FixedMul(-20, FRICTION), FixedMul(51199, FRICTION)]);
  });
});
