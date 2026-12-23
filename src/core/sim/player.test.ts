import { describe, expect, it } from '@jest/globals';
import { sk_medium } from '../game/skill';
import { Random } from '../math/random';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { playerAt, thingAt, type ThingSpec } from '../../../test/helpers/thingAt';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { BT_CHANGE, BT_USE, BT_WEAPONSHIFT, emptyTicCmd, type TicCmd } from '../game/ticcmd';
import { type Level, loadLevel } from '../map/Level';
import { ANG45, ANG90, ANG180, ANG270 } from '../math/angle';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { Wad } from '../wad/Wad';
import { states } from './info';
import { pw_allmap, pw_infrared, pw_invisibility, pw_invulnerability, pw_ironfeet, pw_strength, wp_chainsaw, wp_fist, wp_nochange, wp_pistol, wp_shotgun, wp_supershotgun, type WeaponType } from './items';
import { MF_SHADOW } from './mobjFlags';
import { FRICTION } from './mobjMove';
import { ps_weapon, setupPsprites } from './pspr';
import type { UseWorld } from './specials/use';
import { ThinkerList } from './thinkers';
import {
  calcHeight,
  CF_GODMODE,
  deathThink,
  finishLevel,
  INVERSECOLORMAP,
  MAXBOB,
  movePlayer,
  placePlayer,
  type Player,
  PLAYERRADIUS,
  type PlayerState,
  playerState,
  playerStats,
  playerThink,
  PST_DEAD,
  PST_LIVE,
  PST_REBORN,
  thrust,
  toggleGodMode,
  VIEWHEIGHT,
} from './player';

/** The two-room fixture: walls at x = 0, x = 256, y = 0 and y = 128; floors 0 (west) and 24 (east). */
const twoRooms = (): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/**
 * Nowhere near a wall: the two-room map with its one-block blockmap moved
 * far off, so every point these tests reach is off the grid and has no
 * lines nearby. For testing momentum on its own.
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

/** A player at the origin of the open field, standing still on a 0 floor under a 128 ceiling, facing `angle`. */
const still = (angle = 0, spec: ThingSpec = {}): Player => playerAt(openField(), 0, 0, { angle, ...spec });
const cmd = (fields: Partial<TicCmd>): TicCmd => ({ ...emptyTicCmd(), ...fields });
/** What `playerThink` needs to start a door: the player's level and a thinker list of its own (these tests use none). */
const noSpecials = (p: Player): UseWorld => ({ level: p.mo.level, thinkers: new ThinkerList(), rng: new Random(), leveltime: 0, activeceilings: [], activeplats: [], buttonlist: [], textureheight: () => 0, gamemap: 0, exit: null, players: [p, null, null, null], playeringame: [true, false, false, false], netgame: false, skill: sk_medium, gametic: 0, sounds: [] });

/**
 * One whole tic for `p`, as `Game.tick` runs it: hand it the cmd, let the
 * player think (turn, thrust, eyes), then let its body's thinker move it.
 */
function tic(p: Player, c: TicCmd, leveltime: number): void {
  p.cmd = c;
  playerThink(noSpecials(p), p, leveltime);
  p.mo.think();
}

describe('thrust (P_Thrust)', () => {
  // forwardmove 25 (walking) becomes a thrust of 25 × 2048 = 51200 = 0.78 units.
  const WALK = 25 * 2048;
  const mom = (p: Player) => [p.mo.momx, p.mo.momy];

  it('pushes the body: east, all of it goes into momx, less a hair (finecosine[0] is 65535, not 65536)', () => {
    const p = still();
    thrust(p, 0, WALK);
    expect(mom(p)).toEqual([51199, 0 + 19]); // finesine[0] is 25, not 0: 51200 × 25 >> 16 = 19
  });

  it('north: momy, and a sliver of momx because cos(90°) in the table is −25, not 0', () => {
    const p = still();
    thrust(p, ANG90, WALK);
    expect(mom(p)).toEqual([-20, 51199]); // FixedMul floors: −19.5 → −20
  });

  it('west and south are the mirror images', () => {
    const w = still();
    thrust(w, ANG180, WALK);
    expect(mom(w)).toEqual([-51200, -20]);
    const s = still();
    thrust(s, ANG270, WALK);
    expect(mom(s)).toEqual([19, -51200]);
  });

  it('adds to the momentum already there', () => {
    const p = still();
    p.mo.momx = 1000;
    p.mo.momy = -1000;
    thrust(p, ANG90, WALK);
    expect(mom(p)).toEqual([980, 50199]);
  });
});

describe('movePlayer (P_MovePlayer): this tic’s cmd, applied to the body', () => {
  /** `p` after movePlayer with `c` as its cmd. */
  const move = (p: Player, c: TicCmd): Player => {
    p.cmd = c;
    movePlayer(p);
    return p;
  };

  it('only thrusts with the feet on the ground: in the air the keys still turn you, but don’t push', () => {
    const p = move(still(0, { z: 10, floor: 0 }), cmd({ forwardmove: 50, sidemove: 40, angleturn: 640 }));
    expect([p.mo.momx, p.mo.momy]).toEqual([0, 0]);
    expect(p.mo.angle).toBe(640 << 16);
  });

  it('turns by angleturn << 16, wrapping round as a BAM angle', () => {
    const p = move(still(), cmd({ angleturn: 640 }));
    expect(p.mo.angle).toBe(640 << 16);
    move(p, cmd({ angleturn: -1280 }));
    expect(p.mo.angle).toBe((-640 << 16) >>> 0); // turned right past east: just under a full turn
  });

  it('turns first, then thrusts along the new facing', () => {
    const p = move(still(), cmd({ angleturn: ANG90 >>> 16, forwardmove: 25 }));
    expect(p.mo.angle).toBe(ANG90);
    expect([p.mo.momx, p.mo.momy]).toEqual([-20, 51199]);
  });

  it('sidemove thrusts 90° clockwise of the facing: positive is to the right', () => {
    const p = move(still(ANG90), cmd({ sidemove: 24 })); // facing north, so right is east
    expect(p.mo.momx).toBe(49151); // 24 × 2048 × 65535 >> 16
    expect(Math.abs(p.mo.momy)).toBeLessThan(20);
  });

  it('backwards is a negative forwardmove', () => {
    expect(move(still(), cmd({ forwardmove: -25 })).mo.momx).toBe(-51200); // floors to −51199.2 → −51200
  });

  it('does nothing with an empty cmd', () => {
    expect(playerState(move(still(ANG45), emptyTicCmd()))).toEqual(playerState(still(ANG45)));
  });
});

describe('a whole tic: playerThink (P_PlayerThink), then the body’s thinker (P_MobjThinker)', () => {
  /** Units moved in the last tic after holding `c` for a few seconds. */
  function topSpeed(c: TicCmd): number {
    const p = still();
    let x = 0;
    let step = 0;
    for (let i = 0; i < 140; i++) {
      tic(p, c, i);
      step = p.mo.x - x;
      x = p.mo.x;
    }
    return step / FRACUNIT;
  }

  it('walking settles at about 8.3 units per tic, running at about 16.7', () => {
    // Steady state: thrust T, friction f, moved per tic = T / (1 − f) = 0.78 / 0.09375.
    expect(topSpeed(cmd({ forwardmove: 25 }))).toBeCloseTo(8.33, 1);
    expect(topSpeed(cmd({ forwardmove: 50 }))).toBeCloseTo(16.67, 1);
  });

  it('playerThink turns and thrusts but doesn’t move the body: its thinker does, later in the tic', () => {
    const p = still();
    p.cmd = cmd({ angleturn: ANG90 >>> 16, forwardmove: 25 });
    playerThink(noSpecials(p), p, 0);
    expect(p.mo.angle).toBe(ANG90);
    expect([p.mo.x, p.mo.y, p.mo.momx, p.mo.momy]).toEqual([0, 0, -20, 51199]);
    p.mo.think();
    expect([p.mo.x, p.mo.y]).toEqual([-20, 51199]); // moved by this tic's thrust
    expect([p.mo.momx, p.mo.momy]).toEqual([FixedMul(-20, FRICTION), FixedMul(51199, FRICTION)]);
  });

  it('while the body has a reactiontime (after a teleport) the cmd is ignored: no turn, no thrust; the count goes down instead', () => {
    const p = still();
    p.mo.reactiontime = 2;
    p.cmd = cmd({ angleturn: ANG90 >>> 16, forwardmove: 25 });
    playerThink(noSpecials(p), p, 0);
    playerThink(noSpecials(p), p, 1);
    expect([p.mo.reactiontime, p.mo.angle, p.mo.momx, p.mo.momy]).toEqual([0, 0, 0, 0]);
    expect(p.viewz).toBe(VIEWHEIGHT); // the eyes are still placed
    playerThink(noSpecials(p), p, 2); // free again
    expect(p.mo.angle).toBe(ANG90);
  });

  it('runs diagonally into a wall and slides along it', () => {
    // Facing north-east, running, from 30 units below the north wall (y = 128).
    const p = playerAt(twoRooms(), 40, 82, { angle: ANG45 });
    const path: [number, number][] = [];
    for (let t = 0; t < 12; t++) {
      tic(p, cmd({ forwardmove: 50 }), t);
      path.push([p.mo.x / FRACUNIT, p.mo.y / FRACUNIT]);
    }
    // It reaches the wall on tic 8 and stays against it (centre at most 112)…
    expect(Math.max(...path.map(([, y]) => y))).toBeLessThanOrEqual(112);
    expect(path[7]![1]).toBeGreaterThan(111);
    expect(p.mo.momy).toBe(0); // each tic's slide drops the push into the wall
    // …but keeps going east every tic instead of sticking, speeding up as the
    // east half of each tic's thrust survives: ~15 units in the next 4 tics.
    for (let i = 1; i < path.length; i++) expect(path[i]![0]).toBeGreaterThan(path[i - 1]![0]);
    expect(path.at(-1)![0] - path[7]![0]).toBeGreaterThan(14);
  });

  it('holding forward into a wall keeps you pressed against it, never through it', () => {
    const p = playerAt(twoRooms(), 64, 64, { angle: ANG90 }); // facing north
    const ys: number[] = [];
    for (let t = 0; t < 35; t++) {
      tic(p, cmd({ forwardmove: 50 }), t);
      ys.push(p.mo.y);
    }
    // The north wall is at y = 128, so the centre can never pass 112.
    expect(Math.max(...ys)).toBeLessThanOrEqual(toFixed(112));
    expect(ys.at(-1)! / FRACUNIT).toBeGreaterThan(100); // but it got close
  });
});

describe('playerThink cycles the psprites (P_MovePsprites)', () => {
  it('runs the weapon’s states a tic at a time: a pistol coming up is ready 15 tics later', () => {
    const p = still();
    setupPsprites(noSpecials(p), p);
    for (let t = 0; t < 15; t++) playerThink(noSpecials(p), p, t);
    expect(states[p.psprites[ps_weapon]!.state]!.name).toBe('S_PISTOL');
  });
});

describe('playerThink: changing weapon (BT_CHANGE)', () => {
  /** A still player, owning `owned` as well as the fist and pistol, with the pistol in hand. */
  function holding(owned: number[] = [], ready: WeaponType = wp_pistol): Player {
    const p = still();
    for (const w of owned) p.weaponowned[w] = true;
    p.readyweapon = ready;
    p.pendingweapon = wp_nochange;
    return p;
  }
  /** The pendingweapon after one tic with the cmd asking for weapon number `n`. */
  function ask(p: Player, n: number): number {
    p.cmd = cmd({ buttons: BT_CHANGE | (n << BT_WEAPONSHIFT) });
    playerThink(noSpecials(p), p, 0);
    return p.pendingweapon;
  }

  it('asks for an owned weapon that isn’t in hand; an unowned one, or the one in hand, changes nothing', () => {
    expect(ask(holding(), wp_fist)).toBe(wp_fist);
    expect(ask(holding(), wp_shotgun)).toBe(wp_nochange); // not owned
    expect(ask(holding(), wp_pistol)).toBe(wp_nochange); // already in hand
    expect(ask(holding([wp_shotgun]), wp_shotgun)).toBe(wp_shotgun);
  });

  it('the fist’s key picks the chainsaw if you have one, unless it’s in hand and you’re berserk: then the fist', () => {
    expect(ask(holding([wp_chainsaw]), wp_fist)).toBe(wp_chainsaw);
    expect(ask(holding([wp_chainsaw], wp_chainsaw), wp_fist)).toBe(wp_nochange); // chainsaw again: in hand
    const berserk = holding([wp_chainsaw], wp_chainsaw);
    berserk.powers[pw_strength] = 1;
    expect(ask(berserk, wp_fist)).toBe(wp_fist);
  });

  it('the shotgun’s key picks the super shotgun if you have one and it isn’t in hand; pressed again, the shotgun', () => {
    expect(ask(holding([wp_shotgun, wp_supershotgun]), wp_shotgun)).toBe(wp_supershotgun);
    expect(ask(holding([wp_shotgun, wp_supershotgun], wp_supershotgun), wp_shotgun)).toBe(wp_shotgun);
    expect(ask(holding([wp_supershotgun]), wp_shotgun)).toBe(wp_supershotgun); // no plain shotgun needed
  });
});

describe('playerThink counts the pickup flash down (P_PlayerThink’s counters)', () => {
  it('takes one off bonuscount a tic, down to 0', () => {
    const p = still();
    p.bonuscount = 2;
    const counts: number[] = [];
    for (let t = 0; t < 4; t++) {
      playerThink(noSpecials(p), p, t);
      counts.push(p.bonuscount);
    }
    expect(counts).toEqual([1, 0, 0, 0]);
  });
});

describe("the body's animation: standing (S_PLAY) and running (S_PLAY_RUN1–4)", () => {
  const name = (p: Player): string => states[p.mo.state]!.name;

  it('a still player stands in S_PLAY, which lasts forever', () => {
    const p = still();
    for (let t = 0; t < 10; t++) tic(p, emptyTicCmd(), t);
    expect([name(p), p.mo.tics]).toEqual(['S_PLAY', -1]);
  });

  it('holding a move key starts the run, which cycles through its four frames, 4 tics each', () => {
    const p = still();
    const seen: string[] = [];
    for (let t = 0; t < 16; t++) {
      tic(p, cmd({ forwardmove: 25 }), t);
      seen.push(name(p));
    }
    expect(seen.slice(0, 5)).toEqual(['S_PLAY_RUN1', 'S_PLAY_RUN1', 'S_PLAY_RUN1', 'S_PLAY_RUN2', 'S_PLAY_RUN2']);
    expect(new Set(seen)).toEqual(new Set(['S_PLAY_RUN1', 'S_PLAY_RUN2', 'S_PLAY_RUN3', 'S_PLAY_RUN4']));
  });

  it('strafing runs too; a held key doesn’t restart the run from RUN1 each tic', () => {
    const p = still();
    tic(p, cmd({ sidemove: 24 }), 0);
    expect(name(p)).toBe('S_PLAY_RUN1');
    for (let t = 1; t < 6; t++) tic(p, cmd({ sidemove: 24 }), t);
    expect(name(p)).toBe('S_PLAY_RUN2');
  });

  it('letting go: back to S_PLAY on the tic friction stops the body', () => {
    const p = still();
    for (let t = 0; t < 10; t++) tic(p, cmd({ forwardmove: 25 }), t);
    let t = 10;
    while (p.mo.momx !== 0) {
      expect(name(p)).toMatch(/^S_PLAY_RUN/); // still sliding to a halt
      tic(p, emptyTicCmd(), t++);
    }
    expect(name(p)).toBe('S_PLAY');
  });
});

describe('calcHeight (P_CalcHeight)', () => {
  /** Where the eyes are above the feet after calcHeight, in units. */
  const eyeHeight = (p: Player): number => (p.viewz - p.mo.z) / FRACUNIT;

  it('at rest: the eyes are VIEWHEIGHT (41) above the feet, with no bob', () => {
    const p = still(0, { z: 24 });
    calcHeight(p, 7);
    expect(p.bob).toBe(0);
    expect(p.viewz).toBe(toFixed(24 + 41));
  });

  it('bobs by a quarter of the body’s speed squared, capped at MAXBOB (16 units)', () => {
    const moving = (momx: number, momy: number): number => {
      const p = still(0, { momx, momy });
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
      const p = still(0, { momx: 8 });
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
    const p = still();
    p.viewheight = toFixed(17);
    p.deltaviewheight = toFixed(3);
    const heights: number[] = [];
    for (let t = 0; t < 8; t++) {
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
    const p = still();
    p.deltaviewheight = toFixed(-14) >> 3;
    const heights: number[] = [];
    for (let t = 0; t < 30 && (t === 0 || p.deltaviewheight !== 0); t++) {
      calcHeight(p, 0);
      heights.push(p.viewheight / FRACUNIT);
    }
    expect(Math.min(...heights)).toBe(34); // 41 − 1.75 − 1.5 − … − 0.25
    expect(heights.at(-1)).toBe(41);
    expect(heights.length).toBeLessThan(30);
  });

  it('keeps the eyes at least 4 units under the ceiling', () => {
    const p = still(0, { ceiling: 40 });
    calcHeight(p, 0);
    expect(p.viewz).toBe(toFixed(36));
  });

  it('VANILLA QUIRK: in the air there is no bob, no easing, and no ceiling clamp', () => {
    // Falling (feet above the floor), moving fast, under a low ceiling.
    const p = still(0, { z: 100, floor: 0, ceiling: 120, momx: 10 });
    p.viewheight = toFixed(30);
    p.deltaviewheight = toFixed(2);
    calcHeight(p, 5);
    // Vanilla clamps z + VIEWHEIGHT to the ceiling and then overwrites it with
    // z + viewheight, unclamped: the eyes can end up above the ceiling.
    expect(p.viewz).toBe(toFixed(130));
    expect([p.viewheight, p.deltaviewheight]).toEqual([toFixed(30), toFixed(2)]);
    expect(p.bob).toBe(MAXBOB); // still worked out (the weapon sways with it, Lesson 42)
  });
});

describe('whole tics on steps and ledges', () => {
  /** Hold `c` for `tics` tics: the player's state after each tic. */
  function walk(p: Player, c: TicCmd, tics: number): PlayerState[] {
    const after: PlayerState[] = [];
    for (let t = 0; t < tics; t++) {
      tic(p, c, t);
      after.push(playerState(p));
    }
    return after;
  }

  it('walks up the 24-unit step: the feet go up in one tic, the eyes glide up after them', () => {
    // From the west room (floor 0) east into the east room (floor 24).
    const path = walk(playerAt(twoRooms(), 64, 64), cmd({ forwardmove: 25 }), 30);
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
    const path = walk(playerAt(twoRooms(), 200, 64, { angle: ANG180, z: 24 }), cmd({ forwardmove: 50 }), 30);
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

describe('playerStats: the player’s stats as plain numbers', () => {
  it('copies the health (both), armour, counts and flash', () => {
    const p = still();
    Object.assign(p, { health: 120, armorpoints: 50, armortype: 1, itemcount: 2, secretcount: 1, bonuscount: 6 });
    p.mo.health = 120;
    expect(playerStats(p)).toMatchObject({ health: 120, bodyhealth: 120, armorpoints: 50, armortype: 1, itemcount: 2, secretcount: 1, bonuscount: 6 });
  });

  it('copies the kit: ammo, maximums, backpack, weapons, power-ups; changing the copy leaves the player alone', () => {
    const p = still();
    p.ammo[1] = 8;
    p.weaponowned[2] = true;
    p.powers[3] = 2100;
    p.cards[0] = true;
    const stats = playerStats(p);
    expect(stats).toMatchObject({
      ammo: [50, 8, 0, 0],
      maxammo: [200, 50, 300, 50],
      backpack: false,
      weaponowned: [true, true, true, false, false, false, false, false, false],
      readyweapon: 1,
      pendingweapon: 1,
      powers: [0, 0, 0, 2100, 0, 0],
      cards: [true, false, false, false, false, false],
      message: null,
    });
    stats.ammo[1] = 0;
    stats.cards[0] = false;
    expect([p.ammo[1], p.cards[0]]).toEqual([8, true]);
  });
});

describe('placePlayer (the shell’s debug teleport)', () => {
  it('moves the body to the spot, at rest on its floor, and refiles it under its new sector', () => {
    const level = twoRooms();
    const [west, east] = level.sectors;
    const p = playerAt(level, 64, 64, { momx: 5 });
    p.viewheight = toFixed(20);
    placePlayer(level, p, toFixed(192), toFixed(64), ANG180);
    expect(playerState(p)).toEqual({
      x: toFixed(192),
      y: toFixed(64),
      z: toFixed(24),
      angle: ANG180,
      momx: 0,
      momy: 0,
      momz: 0,
      floorz: toFixed(24),
      ceilingz: toFixed(128),
      viewz: toFixed(24 + 41),
      viewheight: VIEWHEIGHT,
      deltaviewheight: 0,
      bob: 0,
    });
    expect([west!.thinglist, east!.thinglist, level.blocklinks[1]]).toEqual([null, p.mo, p.mo]);
  });
});

describe('playerThink: the power-up counters (P_PlayerThink)', () => {
  /** `p` after `n` tics of standing still. */
  const think = (p: Player, n: number) => {
    for (let i = 0; i < n; i++) tic(p, emptyTicCmd(), 0);
    return p;
  };

  it('the timers count down a tic at a time, and stop at 0', () => {
    const p = still();
    p.powers[pw_invulnerability] = 3;
    p.powers[pw_ironfeet] = 2;
    p.powers[pw_infrared] = 1;
    think(p, 1);
    expect([p.powers[pw_invulnerability], p.powers[pw_ironfeet], p.powers[pw_infrared]]).toEqual([2, 1, 0]);
    think(p, 5);
    expect([p.powers[pw_invulnerability], p.powers[pw_ironfeet], p.powers[pw_infrared]]).toEqual([0, 0, 0]);
  });

  it('invisibility wears off: the body loses MF_SHADOW the tic it reaches 0', () => {
    const p = still();
    p.powers[pw_invisibility] = 2;
    p.mo.flags |= MF_SHADOW;
    think(p, 1);
    expect(p.mo.flags & MF_SHADOW).toBe(MF_SHADOW);
    think(p, 1);
    expect([p.powers[pw_invisibility], p.mo.flags & MF_SHADOW]).toEqual([0, 0]);
  });

  it('berserk counts up, for ever, once started; the computer map just stays on', () => {
    const p = still();
    p.powers[pw_strength] = 1;
    p.powers[pw_allmap] = 1;
    think(p, 10);
    expect([p.powers[pw_strength], p.powers[pw_allmap]]).toEqual([11, 1]);
  });
});

describe('playerThink: the fixed colormap (P_PlayerThink’s "Handling colormaps")', () => {
  const think = (p: Player) => {
    tic(p, emptyTicCmd(), 0);
    return p;
  };

  it('a new player sees through the light tables: fixedcolormap 0', () => {
    expect(still().fixedcolormap).toBe(0);
  });

  it('light amplification: colormap 1, nearly full bright', () => {
    const p = still();
    p.powers[pw_infrared] = 1000;
    expect(think(p).fixedcolormap).toBe(1);
  });

  it('invulnerability: the inverse colormap (32), and it wins over light amplification', () => {
    const p = still();
    p.powers[pw_invulnerability] = 1000;
    p.powers[pw_infrared] = 1000;
    expect(INVERSECOLORMAP).toBe(32);
    expect(think(p).fixedcolormap).toBe(INVERSECOLORMAP);
  });

  it('in the last 128 tics it flickers: on while bit 3 of the count is set, so 8 tics off, 8 on', () => {
    const p = still();
    p.powers[pw_infrared] = 4 * 32 + 1 + 16; // after this tic's countdown: 144
    const seen: number[] = [];
    for (let i = 0; i < 32; i++) seen.push(think(p).fixedcolormap);
    // Counts 144..129: over 128, on. Then 128 (0b1000_0000): off; 127..120 (0b111_1xxx): on; 119..113: off.
    expect(seen.slice(0, 16)).toEqual(Array<number>(16).fill(1));
    expect(seen.slice(16)).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('when the power runs out the view goes back to normal', () => {
    const p = still();
    p.powers[pw_invulnerability] = 2;
    expect(think(p).fixedcolormap).toBe(0); // 1 left: bit 3 clear, under 128
    expect(think(p).fixedcolormap).toBe(0);
    expect(p.powers[pw_invulnerability]).toBe(0);
  });

  it('is in the stats snapshot', () => {
    const p = still();
    p.powers[pw_infrared] = 1000;
    expect(playerStats(think(p)).fixedcolormap).toBe(1);
  });
});

describe('deathThink (P_DeathThink): what a dead player sees', () => {
  const ANG5 = 0x40000000 / 18;
  /** A dead player facing `angle`, killed by something at (x, y) map units, or by nobody. */
  function dead(angle: number, killer?: [number, number]): Player {
    const p = still(angle);
    p.playerstate = PST_DEAD;
    if (killer) p.attacker = thingAt(p.mo.level, ...killer);
    return p;
  }
  const think = (p: Player, tics = 1, c: Partial<TicCmd> = {}): void => {
    for (let i = 0; i < tics; i++) {
      p.cmd = cmd(c);
      playerThink(noSpecials(p), p, i);
    }
  };

  it('the eyes sink a unit a tic, from 41 above the floor to 6, and stay there', () => {
    const p = dead(0);
    think(p);
    expect(p.viewz).toBe(toFixed(40));
    think(p, 34);
    expect(p.viewheight).toBe(toFixed(6));
    think(p, 20);
    expect([p.viewheight, p.viewz, p.deltaviewheight]).toEqual([toFixed(6), toFixed(6), 0]);
  });

  it('turns 5° a tic towards the killer, the short way round, then faces it exactly', () => {
    const left = dead(0, [0, 100]); // killer to the north, 90° to the left
    think(left);
    expect(left.mo.angle).toBe(Math.trunc(ANG5));
    think(left, 18);
    expect(left.mo.angle).toBe(pointToAngle2(0, 0, 0, toFixed(100)));
    const right = dead(0, [0, -100]);
    think(right);
    expect(right.mo.angle).toBe(-Math.trunc(ANG5) >>> 0);
  });

  it('the red fades only once you’re looking at the killer', () => {
    const p = dead(0, [0, 100]);
    p.damagecount = 50;
    think(p, 10);
    expect(p.damagecount).toBe(50);
    think(p, 30);
    expect(p.damagecount).toBeLessThan(50);
  });

  it('killed by nobody (slime), or by yourself: no turn, and the red fades at once', () => {
    const p = dead(0x12345678);
    p.damagecount = 50;
    think(p, 10);
    expect([p.mo.angle, p.damagecount]).toEqual([0x12345678, 40]);
    p.attacker = p.mo;
    think(p, 10);
    expect([p.mo.angle, p.damagecount]).toEqual([0x12345678, 30]);
  });

  it('the move keys do nothing; use asks to be reborn', () => {
    const p = dead(0);
    think(p, 5, { forwardmove: 50, angleturn: 1000 });
    expect([p.mo.momx, p.mo.angle, p.playerstate]).toEqual([0, 0, PST_DEAD]);
    think(p, 1, { buttons: BT_USE });
    expect(p.playerstate).toBe(PST_REBORN);
  });

  it('VANILLA QUIRK: use held since before you died counts: you restart at once', () => {
    const p = dead(0);
    p.usedown = true;
    deathThink(noSpecials(p), p, 0);
    expect(p.playerstate).toBe(PST_DEAD);
    think(p, 1, { buttons: BT_USE });
    expect(p.playerstate).toBe(PST_REBORN);
  });
});

describe('the damage flash and a fresh player', () => {
  it('damagecount goes down one a tic while alive', () => {
    const p = still();
    p.damagecount = 2;
    expect([0, 1, 2].map((t) => (tic(p, cmd({}), t), p.damagecount))).toEqual([1, 0, 0]);
  });

  it('starts alive, with fire and use counted as already held (G_PlayerReborn): the press that restarts the level does nothing else', () => {
    const p = still();
    expect([p.playerstate, p.usedown, p.attackdown, p.cheats, p.damagecount]).toEqual([PST_LIVE, true, true, 0, 0]);
    expect(p.attacker).toBeNull();
  });
});

describe('toggleGodMode (the god mode cheat)', () => {
  it('on: 100 health and hits ignored; off again: health stays', () => {
    const p = still();
    p.health = p.mo.health = 7;
    toggleGodMode(p);
    expect([p.cheats & CF_GODMODE, p.health, p.mo.health]).toEqual([CF_GODMODE, 100, 100]);
    expect(playerStats(p).godmode).toBe(true);
    toggleGodMode(p);
    expect([p.cheats, p.health]).toEqual([0, 100]);
  });

  it('does nothing for the dead', () => {
    const p = still();
    p.playerstate = PST_DEAD;
    p.health = p.mo.health = 0;
    toggleGodMode(p);
    expect([p.cheats, p.health]).toEqual([0, 0]);
  });
});

describe('finishLevel (G_PlayerFinishLevel): what leaving a level takes away', () => {
  it('clears power-ups, keys, MF_SHADOW and what’s tinting the view; keeps the rest', () => {
    const p = still();
    p.powers.fill(100);
    p.cards.fill(true);
    p.mo.flags |= MF_SHADOW;
    Object.assign(p, { extralight: 2, fixedcolormap: 32, damagecount: 50, bonuscount: 6, health: 42, armorpoints: 80, armortype: 2, backpack: true, cheats: CF_GODMODE });
    p.ammo[1] = 20;
    p.weaponowned[wp_shotgun] = true;
    finishLevel(p);
    expect(p.powers).toEqual([0, 0, 0, 0, 0, 0]);
    expect(p.cards).toEqual([false, false, false, false, false, false]);
    expect(p.mo.flags & MF_SHADOW).toBe(0);
    expect(p).toMatchObject({ extralight: 0, fixedcolormap: 0, damagecount: 0, bonuscount: 0 });
    expect(p).toMatchObject({ health: 42, armorpoints: 80, armortype: 2, backpack: true, cheats: CF_GODMODE });
    expect([p.ammo[1], p.weaponowned[wp_shotgun]]).toEqual([20, true]);
  });
});
