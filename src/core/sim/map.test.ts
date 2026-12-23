import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { lineBox, slopeType } from '../map/loadGeometry';
import { type Line, ML_BLOCKING, ML_TWOSIDED, type Sector, SlopeType } from '../map/types';
import type { BBox } from '../math/bbox';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { approxDistance, boxOnLineSide, changeSector, checkPosition, hitSlideLine, lineOpening, pointOnLineSide, slideMove, teleportMove, thingHeightClip, thingLinks, tryMove } from './map';
import { sk_medium } from '../game/skill';
import { Random } from '../math/random';
import { mobjinfo, mobjType, states } from './info';
import { Mobj } from './Mobj';
import { spawnPlayerMissile } from './missiles';
import { MF_DROPOFF, MF_DROPPED, MF_MISSILE, MF_PICKUP, MF_SHOOTABLE, MF_SOLID, MF_SPECIAL } from './mobjFlags';
import { removeMobj } from './mobjState';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';
import { DOOR_SECTOR, doorMap } from '../../../test/helpers/doorMap';
import { playerAt, thingAt } from '../../../test/helpers/thingAt';

/** The parts of a line the side tests read, from (x1, y1) to (x2, y2) in map units. */
function line(x1: number, y1: number, x2: number, y2: number): Pick<Line, 'v1' | 'v2' | 'dx' | 'dy' | 'slopetype' | 'bbox'> {
  const v1 = { x: toFixed(x1), y: toFixed(y1) };
  const v2 = { x: toFixed(x2), y: toFixed(y2) };
  const dx = v2.x - v1.x;
  const dy = v2.y - v1.y;
  return { v1, v2, dx, dy, slopetype: slopeType(dx, dy), bbox: lineBox(v1, v2) };
}

/** A box from its edges in map units: `[top, bottom, left, right]`, fixed. */
const box = (top: number, bottom: number, left: number, right: number): BBox => [
  toFixed(top),
  toFixed(bottom),
  toFixed(left),
  toFixed(right),
];

describe('pointOnLineSide (P_PointOnLineSide)', () => {
  // Front (0) is the right-hand side, looking from v1 to v2.
  it.each([
    ['north', line(0, 0, 0, 128), [10, 64], 0],
    ['north', line(0, 0, 0, 128), [-10, 64], 1],
    ['south', line(0, 128, 0, 0), [10, 64], 1],
    ['east', line(0, 0, 128, 0), [64, -10], 0],
    ['east', line(0, 0, 128, 0), [64, 10], 1],
    ['west', line(128, 0, 0, 0), [64, 10], 0],
    ['north-east', line(0, 0, 128, 128), [100, 0], 0],
    ['north-east', line(0, 0, 128, 128), [0, 100], 1],
    ['south-east', line(0, 128, 128, 0), [10, 10], 0],
    ['south-east', line(0, 128, 128, 0), [120, 120], 1],
  ] as const)('a %s line: point %j is on side %i', (_dir, ld, [x, y], side) => {
    expect(pointOnLineSide(toFixed(x), toFixed(y), ld)).toBe(side);
  });

  it('puts a point exactly on an axis-aligned line on its west or south side, and on a sloped line behind it', () => {
    // West/south of a north line is its back, of a south line its front…
    expect(pointOnLineSide(toFixed(0), toFixed(64), line(0, 0, 0, 128))).toBe(1);
    expect(pointOnLineSide(toFixed(0), toFixed(64), line(0, 128, 0, 0))).toBe(0);
    // …of an east line its front, of a west line its back.
    expect(pointOnLineSide(toFixed(64), toFixed(0), line(0, 0, 128, 0))).toBe(0);
    expect(pointOnLineSide(toFixed(64), toFixed(0), line(128, 0, 0, 0))).toBe(1);
    // Sloped: the cross products are equal, and a tie is the back.
    expect(pointOnLineSide(toFixed(64), toFixed(64), line(0, 0, 128, 128))).toBe(1);
    expect(pointOnLineSide(toFixed(64), toFixed(64), line(128, 128, 0, 0))).toBe(1);
  });
});

describe('boxOnLineSide (P_BoxOnLineSide)', () => {
  it('uses the slope type the loader worked out', () => {
    expect(
      [line(0, 0, 0, 1), line(0, 0, 1, 0), line(0, 0, 1, 1), line(0, 1, 1, 0)].map((l) => l.slopetype),
    ).toEqual([SlopeType.VERTICAL, SlopeType.HORIZONTAL, SlopeType.POSITIVE, SlopeType.NEGATIVE]);
  });

  // Each line gets a box wholly in front (0), wholly behind (1) and straddling it (-1).
  it.each([
    ['north (vertical)', line(0, 0, 0, 128), [box(74, 54, 10, 30), box(74, 54, -30, -10), box(74, 54, -10, 10)]],
    ['south (vertical, flipped)', line(0, 128, 0, 0), [box(74, 54, -30, -10), box(74, 54, 10, 30), box(74, 54, -10, 10)]],
    ['east (horizontal)', line(0, 0, 128, 0), [box(-10, -30, 54, 74), box(30, 10, 54, 74), box(10, -10, 54, 74)]],
    ['west (horizontal, flipped)', line(128, 0, 0, 0), [box(30, 10, 54, 74), box(-10, -30, 54, 74), box(10, -10, 54, 74)]],
    ['north-east (positive)', line(0, 0, 128, 128), [box(20, 0, 100, 120), box(120, 100, 0, 20), box(74, 54, 54, 74)]],
    ['south-east (negative)', line(0, 128, 128, 0), [box(20, 0, 0, 20), box(128, 108, 108, 128), box(74, 54, 54, 74)]],
  ] as const)('a %s line: front 0, back 1, across -1', (_dir, ld, [front, back, across]) => {
    expect([boxOnLineSide(front, ld), boxOnLineSide(back, ld), boxOnLineSide(across, ld)]).toEqual([0, 1, -1]);
  });

  it('tests the two corners nearest a sloped line, so a box that only grazes it still straddles', () => {
    // The line y = x passes the box's top-left corner (10, 12) by 2 units on one side
    // and its bottom-right corner (12, 10) on the other.
    expect(boxOnLineSide(box(12, 10, 10, 12), line(0, 0, 128, 128))).toBe(-1);
  });
});

/** A sector with these floor and ceiling heights (map units). */
const sector = (floor: number, ceiling: number): Sector => ({
  floorheight: toFixed(floor),
  ceilingheight: toFixed(ceiling),
  floorpic: 'FLOOR4_8',
  ceilingpic: 'CEIL3_5',
  lightlevel: 160,
  special: 0,
  tag: 0,
  thinglist: null,
  lines: [],
  blockbox: [-1, 0, 0, -1],
  specialdata: null,
  soundtarget: null,
  soundtraversed: 0,
  soundorg: { x: 0, y: 0 },
  validcount: 0,
});

describe('lineOpening (P_LineOpening)', () => {
  const between = (front: Sector, back: Sector | null) => ({
    sidenum: [0, back ? 1 : -1] as [number, number],
    frontsector: front,
    backsector: back,
  });

  it('is the gap both sides leave: the lower ceiling over the higher floor', () => {
    expect(lineOpening(between(sector(0, 128), sector(24, 96)))).toEqual({
      opentop: toFixed(96),
      openbottom: toFixed(24),
      openrange: toFixed(72),
      lowfloor: toFixed(0),
    });
  });

  it('gives the same opening whichever side is the front', () => {
    expect(lineOpening(between(sector(24, 96), sector(0, 128)))).toEqual(
      lineOpening(between(sector(0, 128), sector(24, 96))),
    );
  });

  it('has a zero or negative range for a closed door (ceiling down on the floor)', () => {
    expect(lineOpening(between(sector(0, 128), sector(0, 0)))!.openrange).toBe(0);
    expect(lineOpening(between(sector(0, 128), sector(64, 32)))!.openrange).toBe(toFixed(-32));
  });

  it('is null for a one-sided line: there is no gap', () => {
    expect(lineOpening(between(sector(0, 128), null))).toBeNull();
  });
});

// TWO_ROOM_MAP: two 128×128 rooms side by side, walls all round (lines 0–5),
// and an open two-sided line up the middle at x = 128 (line 6). The west
// room's floor is 0, the east room's 24; both ceilings are 128. `east`
// changes the east room's floor and ceiling.
function twoRooms(middleFlags = ML_TWOSIDED, east = { floor: 24, ceiling: 128 }): Level {
  const linedefs = TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, flags: middleFlags } : l));
  const sectors = [TWO_ROOM_MAP.sectors[0], east];
  return loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, linedefs, sectors }))), 'MAP01');
}

/**
 * A player-sized thing (radius 16, height 56) at (x, y) map units in
 * `level`, feet at `z`, standing on the floor there (`floorz` = z) under the
 * 128 ceiling, with MF_DROPOFF as the player has. A real mobj, filed in the
 * level's lists: a move refiles it.
 */
const at = (level: Level, x: number, y: number, z = 0, flags = MF_DROPOFF) => thingAt(level, x, y, { z, flags });

describe('checkPosition (P_CheckPosition, PIT_CheckLine)', () => {
  /** A player-sized mover standing at (x, y), checked where it stands (it never blocks itself). */
  const clear = (level: Level, x: number, y: number) => checkPosition(level, at(level, x, y), toFixed(x), toFixed(y));

  it('is clear in the middle of a room, with that sector’s floor and ceiling', () => {
    expect(clear(twoRooms(), 64, 64)).toEqual({ floorz: 0, ceilingz: toFixed(128), dropoffz: 0, spechit: [], ceilingline: null });
    expect(clear(twoRooms(), 192, 64)).toEqual({ floorz: toFixed(24), ceilingz: toFixed(128), dropoffz: toFixed(24), spechit: [], ceilingline: null });
  });

  it('is blocked where the box crosses a one-sided wall', () => {
    const level = twoRooms();
    expect(clear(level, 10, 64)).toBeNull(); // west wall, x = 0
    expect(clear(level, 64, 120)).toBeNull(); // north wall, y = 128
    expect(clear(level, 250, 10)).toBeNull(); // a corner: east and south walls
  });

  it('lets the box touch a wall but not cross it, by even 1/65536 of a unit', () => {
    const level = twoRooms();
    // Box left edge exactly on x = 0: the line's bbox only touches the box's.
    const mover = at(level, 64, 64);
    expect(checkPosition(level, mover, toFixed(16), toFixed(64))).not.toBeNull();
    expect(checkPosition(level, mover, toFixed(16) - 1, toFixed(64))).toBeNull();
  });

  it('lets the box straddle an open two-sided line, narrowing to its opening', () => {
    // Standing across x = 128: the floor is the higher of the two (24), the
    // dropoff the lower (0): half the box hangs over a 24-unit drop.
    expect(clear(twoRooms(), 128, 64)).toEqual({ floorz: toFixed(24), ceilingz: toFixed(128), dropoffz: 0, spechit: [], ceilingline: null });
  });

  it('is blocked by a two-sided line flagged ML_BLOCKING (an impassable railing)', () => {
    expect(clear(twoRooms(ML_TWOSIDED | ML_BLOCKING), 128, 64)).toBeNull();
    expect(clear(twoRooms(ML_TWOSIDED | ML_BLOCKING), 100, 64)).not.toBeNull();
  });

  it('bumps validcount once per check', () => {
    const level = twoRooms();
    clear(level, 64, 64);
    clear(level, 128, 64);
    expect(level.validcount).toBe(2);
  });
});

describe('checkPosition tests things first (PIT_CheckThing)', () => {
  // Every thing here is player-sized (radius 16), so two boxes overlap when
  // the centres are less than blockdist = 16 + 16 = 32 apart on both axes.
  it('is blocked by a solid thing whose box overlaps, not one whose box only touches', () => {
    const level = twoRooms();
    const mover = at(level, 20, 64);
    at(level, 100, 64, 0, MF_SOLID);
    expect(checkPosition(level, mover, toFixed(68), toFixed(64))).not.toBeNull(); // 32 apart: edges touch
    expect(checkPosition(level, mover, toFixed(68) + 1, toFixed(64))).toBeNull();
    expect(checkPosition(level, mover, toFixed(100), toFixed(31))).not.toBeNull(); // overlapping in x, clear in y
    expect(checkPosition(level, mover, toFixed(100), toFixed(33))).toBeNull();
  });

  it('ignores things that are neither solid, special nor shootable (decorations, corpses)', () => {
    const level = twoRooms();
    const mover = at(level, 20, 64);
    at(level, 100, 64, 0, 0);
    expect(checkPosition(level, mover, toFixed(100), toFixed(64))).not.toBeNull();
  });

  it('never blocks a thing on itself', () => {
    const level = twoRooms();
    const mover = at(level, 64, 64, 0, MF_SOLID);
    expect(checkPosition(level, mover, toFixed(64), toFixed(64))).not.toBeNull();
  });

  it('treats things as infinitely tall: one far overhead still blocks', () => {
    const level = twoRooms();
    const mover = at(level, 20, 64);
    at(level, 100, 64, 100, MF_SOLID); // feet at 100, the mover's head at 56
    expect(checkPosition(level, mover, toFixed(100), toFixed(64))).toBeNull();
  });

  it('finds a thing filed in a block its box reaches into but the mover’s box doesn’t', () => {
    // A thing is filed under its centre only. Blocks are 128 wide from the
    // origin at x = -8, so block 1 starts at 120: the solid thing's centre
    // (130) is in it, though its box reaches back to 114; the mover's box at
    // x = 100 (84..116) is all in block 0.
    // So the search must widen the box by MAXRADIUS, or it would miss it.
    const level = twoRooms();
    const mover = at(level, 20, 64);
    at(level, 130, 64, 0, MF_SOLID);
    expect(checkPosition(level, mover, toFixed(100), toFixed(64))).toBeNull();
  });

  it('stops at a blocking thing before testing any line', () => {
    // Straddling the step at x = 128, the lines would raise the floor to 24.
    // With a solid thing in the way, the check stops first, so a re-fit after
    // a floor move (which ignores "blocked") sees only the centre's sector.
    const level = twoRooms();
    const mover = at(level, 120, 64);
    at(level, 120, 80, 0, MF_SOLID);
    expect(checkPosition(level, mover, toFixed(120), toFixed(64))).toBeNull();
    thingHeightClip(mover);
    expect(mover.floorz).toBe(0);
  });

  it('tryMove refuses to walk into a solid thing', () => {
    const level = twoRooms();
    const mover = at(level, 64, 64);
    at(level, 100, 64, 0, MF_SOLID);
    expect(tryMove(level, mover, toFixed(70), toFixed(64))).toBe(false);
    expect(mover.x).toBe(toFixed(64));
  });
});

describe('checkPosition touches special things (PIT_CheckThing → P_TouchSpecialThing)', () => {
  /** The two-room map, recording each touch the level reports as "special (x) touched by toucher (x)". */
  function touching(): { level: Level; touched: string[] } {
    const level = twoRooms();
    const touched: string[] = [];
    level.touchSpecialThing = (special, toucher) => touched.push(`${special.x >> 16} by ${toucher.x >> 16}`);
    return { level, touched };
  }

  it('a mover with MF_PICKUP touches a special it overlaps, and walks on through it', () => {
    const { level, touched } = touching();
    const mover = at(level, 20, 64, 0, MF_DROPOFF | MF_PICKUP);
    at(level, 100, 64, 0, MF_SPECIAL);
    expect(checkPosition(level, mover, toFixed(80), toFixed(64))).not.toBeNull();
    expect(touched).toEqual(['100 by 20']);
  });

  it('a mover without MF_PICKUP (a monster) passes over it and leaves it be', () => {
    const { level, touched } = touching();
    const mover = at(level, 20, 64);
    at(level, 100, 64, 0, MF_SPECIAL);
    expect(checkPosition(level, mover, toFixed(80), toFixed(64))).not.toBeNull();
    expect(touched).toEqual([]);
  });

  it('a special that is also solid is touched and still blocks', () => {
    const { level, touched } = touching();
    const mover = at(level, 20, 64, 0, MF_PICKUP);
    at(level, 100, 64, 0, MF_SPECIAL | MF_SOLID);
    expect(checkPosition(level, mover, toFixed(80), toFixed(64))).toBeNull();
    expect(touched).toEqual(['100 by 20']);
  });

  it('touches only what the box overlaps, and every one it overlaps', () => {
    const { level, touched } = touching();
    const mover = at(level, 20, 64, 0, MF_PICKUP);
    at(level, 90, 64, 0, MF_SPECIAL);
    at(level, 110, 64, 0, MF_SPECIAL);
    at(level, 113, 64, 0, MF_SPECIAL); // 33 away: just out of reach
    expect(checkPosition(level, mover, toFixed(80), toFixed(64))).not.toBeNull();
    expect(touched.sort()).toEqual(['110 by 20', '90 by 20']);
  });

  it('a touched item that removes itself mid-search doesn’t stop the search', () => {
    // P_TouchSpecialThing removes the item while the block's list is being
    // walked: the walk must carry on to the things after it.
    const level = twoRooms();
    const mover = at(level, 20, 64, 0, MF_PICKUP);
    const first = at(level, 90, 64, 0, MF_SPECIAL);
    const second = at(level, 92, 64, 0, MF_SPECIAL);
    const touched: Mobj[] = [];
    level.touchSpecialThing = (special) => {
      touched.push(special);
      removeMobj(special);
    };
    checkPosition(level, mover, toFixed(80), toFixed(64));
    expect(touched).toHaveLength(2);
    expect(touched).toContain(first);
    expect(touched).toContain(second);
  });

  it('a bare level (no world) touches nothing', () => {
    const level = twoRooms();
    const mover = at(level, 20, 64, 0, MF_PICKUP);
    at(level, 100, 64, 0, MF_SPECIAL);
    expect(level.touchSpecialThing).toBeNull();
    expect(checkPosition(level, mover, toFixed(80), toFixed(64))).not.toBeNull();
  });
});

describe('tryMove (P_TryMove)', () => {
  it('moves the thing when the new spot is clear', () => {
    const level = twoRooms();
    const thing = at(level, 64, 64);
    expect(tryMove(level, thing, toFixed(100), toFixed(70))).toBe(true);
    expect([thing.x, thing.y]).toEqual([toFixed(100), toFixed(70)]);
  });

  it('leaves the thing where it was when the new spot is blocked', () => {
    const level = twoRooms();
    const thing = at(level, 64, 64);
    expect(tryMove(level, thing, toFixed(8), toFixed(64))).toBe(false);
    expect([thing.x, thing.y]).toEqual([toFixed(64), toFixed(64)]);
  });

  it('checks only where the thing ends up, not the path there', () => {
    // A 128-unit jump clean over an impassable railing lands: neither box
    // touches it. Movement never steps that far: xyMovement caps momentum at
    // MAXMOVE (30) and halves any step over 15, so a 32-wide box can't skip a line.
    const level = twoRooms(ML_TWOSIDED | ML_BLOCKING);
    const thing = at(level, 64, 64);
    expect(tryMove(level, thing, toFixed(192), toFixed(64))).toBe(true);
    expect(thing.x).toBe(192 * FRACUNIT);
  });
});

describe('tryMove crosses special lines (spechit, P_TryMove → P_CrossSpecialLine)', () => {
  /** The door map with the door open (ceiling 108), recording every crossing the level reports. */
  function openDoor(): { level: Level; crossed: string[] } {
    const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01');
    level.sectors[DOOR_SECTOR.door]!.ceilingheight = toFixed(108);
    const crossed: string[] = [];
    level.crossSpecialLine = (line, side) => crossed.push(`line ${level.lines.indexOf(line)} from side ${side}`);
    return { level, crossed };
  }

  it('checkPosition lists the special lines the box touches (and only those)', () => {
    const { level } = openDoor();
    // Box 114..146 straddles both door faces (x = 128, 144: special 1).
    const mover = at(level, 64, 64);
    const tm = checkPosition(level, mover, toFixed(130), toFixed(64));
    expect(tm?.spechit.map((l) => level.lines.indexOf(l)).sort()).toEqual([8, 9]);
    // In the middle of the west room it touches none.
    expect(checkPosition(level, mover, toFixed(64), toFixed(64))?.spechit).toEqual([]);
  });

  it('touching a special line is not crossing it', () => {
    const { level, crossed } = openDoor();
    const thing = at(level, 100, 64);
    expect(tryMove(level, thing, toFixed(120), toFixed(64))).toBe(true); // box 104..136 now straddles x = 128
    expect(crossed).toEqual([]);
  });

  it('the centre moving to the other side is: reported once, with the side it came from', () => {
    const { level, crossed } = openDoor();
    const thing = at(level, 120, 64);
    expect(tryMove(level, thing, toFixed(130), toFixed(64))).toBe(true); // over x = 128, touching x = 144
    expect(crossed).toEqual(['line 8 from side 0']);
    expect(tryMove(level, thing, toFixed(150), toFixed(64))).toBe(true); // over x = 144, from the door's side
    expect(crossed).toEqual(['line 8 from side 0', 'line 9 from side 1']);
  });

  it('a move that fails crosses nothing', () => {
    const { level, crossed } = openDoor();
    level.sectors[DOOR_SECTOR.door]!.ceilingheight = toFixed(40); // too low to walk under
    const thing = at(level, 120, 64);
    expect(tryMove(level, thing, toFixed(130), toFixed(64))).toBe(false);
    expect(crossed).toEqual([]);
  });

  it('a line whose special was cleared by an earlier crossing in the same move is skipped', () => {
    const { level, crossed } = openDoor();
    level.crossSpecialLine = (line) => {
      crossed.push(`line ${level.lines.indexOf(line)}`);
      for (const l of level.lines) l.special = 0; // as if a W1 line had used them all up
    };
    // A 20-unit step clean over the door (x 125 → 147) crosses both faces.
    const thing = at(level, 125, 64);
    expect(tryMove(level, thing, toFixed(147), toFixed(64))).toBe(true);
    expect(crossed).toHaveLength(1);
  });
});

describe('tryMove relinks the thing it moves (P_TryMove → P_UnsetThingPosition, P_SetThingPosition)', () => {
  // TWO_ROOM_MAP's blockmap starts at x = −8 with 128-wide blocks, so
  // x = 100 is in block 0 and x = 150 in block 1, as well as in the east room.
  it('crossing into another sector moves it to that sector’s thing list, and to the new block’s', () => {
    const level = twoRooms();
    const [west, east] = level.sectors;
    const thing = at(level, 100, 64);
    expect([west!.thinglist, east!.thinglist, level.blocklinks[0], level.blocklinks[1]]).toEqual([thing, null, thing, null]);

    expect(tryMove(level, thing, toFixed(150), toFixed(64))).toBe(true);
    expect([west!.thinglist, east!.thinglist]).toEqual([null, thing]);
    expect([level.blocklinks[0], level.blocklinks[1]]).toEqual([null, thing]);
    expect(thing.subsector.sector).toBe(east);
  });

  it('keeps the other things in the lists it leaves and joins, putting the mover at the front', () => {
    const level = twoRooms();
    const [west, east] = level.sectors;
    const stay = at(level, 32, 32);
    const there = at(level, 200, 64);
    const thing = at(level, 100, 64); // front of the west list, ahead of `stay`
    tryMove(level, thing, toFixed(150), toFixed(64));
    expect([west!.thinglist, stay.snext, east!.thinglist, thing.snext, there.sprev]).toEqual([stay, null, thing, there, thing]);
  });

  it('leaves the lists alone when the move is blocked', () => {
    const level = twoRooms();
    const thing = at(level, 64, 64);
    expect(tryMove(level, thing, toFixed(8), toFixed(64))).toBe(false);
    expect([level.sectors[0]!.thinglist, level.blocklinks[0]]).toEqual([thing, thing]);
  });
});

describe('thingLinks: where a thing is filed (debug view)', () => {
  it('names its sector and block, and how many things each list holds', () => {
    const level = twoRooms();
    at(level, 32, 32);
    const thing = at(level, 100, 64);
    at(level, 200, 64);
    expect(thingLinks(level, thing)).toEqual({ sector: 0, sectorThings: 2, block: { bx: 0, by: 0 }, blockThings: 2 });
    tryMove(level, thing, toFixed(150), toFixed(64));
    expect(thingLinks(level, thing)).toEqual({ sector: 1, sectorThings: 2, block: { bx: 1, by: 0 }, blockThings: 2 });
  });

  it('off the blockmap grid it is in no block', () => {
    const level = twoRooms();
    expect(thingLinks(level, at(level, -500, 64))).toMatchObject({ block: null, blockThings: 0 });
  });
});

describe('tryMove height rules (P_TryMove)', () => {
  /** From the west room's floor (z 0), step to (x, 64): did it move? */
  const stepEast = (level: Level, x: number, z = 0) => tryMove(level, at(level, 100, 64, z), toFixed(x), toFixed(64));

  it('climbs a step of 24 units but not of 25', () => {
    expect(stepEast(twoRooms(), 150)).toBe(true);
    expect(stepEast(twoRooms(ML_TWOSIDED, { floor: 25, ceiling: 128 }), 150)).toBe(false);
    // Straddling the line counts too: the box's floor is the higher one.
    expect(stepEast(twoRooms(ML_TWOSIDED, { floor: 25, ceiling: 128 }), 120)).toBe(false);
  });

  it('measures the step from the thing’s feet, not from the floor it left', () => {
    // 10 units up (in mid-air, say), a 25-unit floor is only a 15-unit step.
    expect(stepEast(twoRooms(ML_TWOSIDED, { floor: 25, ceiling: 128 }), 150, 10)).toBe(true);
  });

  it('stores the new spot’s floor and ceiling on the thing, but leaves z for zMovement', () => {
    const level = twoRooms(ML_TWOSIDED, { floor: 24, ceiling: 100 });
    const thing = at(level, 100, 64);
    expect(tryMove(level, thing, toFixed(150), toFixed(64))).toBe(true);
    expect([thing.floorz, thing.ceilingz, thing.z]).toEqual([toFixed(24), toFixed(100), 0]);
  });

  it('won’t squeeze into a gap shorter than the thing (56 units for the player)', () => {
    expect(stepEast(twoRooms(ML_TWOSIDED, { floor: 24, ceiling: 24 + 55 }), 150)).toBe(false);
    expect(stepEast(twoRooms(ML_TWOSIDED, { floor: 24, ceiling: 24 + 56 }), 150)).toBe(true);
  });

  it('won’t walk in under a ceiling its head is above', () => {
    // Standing on the east room's 24 floor, heading west under a 64 ceiling:
    // the gap (0 to 64) is tall enough, but from z = 24 the head would be at
    // 80. It has to drop first (vanilla: "mobj must lower itself to fit").
    const level = loadLevel(
      Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, sectors: [{ floor: 0, ceiling: 64 }, TWO_ROOM_MAP.sectors[1]] }))),
      'MAP01',
    );
    expect(tryMove(level, at(level, 160, 64, 24), toFixed(100), toFixed(64))).toBe(false);
    expect(tryMove(level, at(level, 160, 64, 8), toFixed(100), toFixed(64))).toBe(true);
  });

  it('won’t let a thing without MF_DROPOFF hang its box over a drop of more than 24 (monsters stay off ledges)', () => {
    // From the east room's 32 floor, straddling the line: half the box is over a 32-unit drop.
    const ledge = twoRooms(ML_TWOSIDED, { floor: 32, ceiling: 128 });
    expect(tryMove(ledge, at(ledge, 160, 64, 32, 0), toFixed(130), toFixed(64))).toBe(false);
    expect(tryMove(ledge, at(ledge, 160, 64, 32, MF_DROPOFF), toFixed(130), toFixed(64))).toBe(true); // the player
    // 24 is allowed: the same drop as a step.
    const step = twoRooms(ML_TWOSIDED, { floor: 24, ceiling: 128 });
    expect(tryMove(step, at(step, 160, 64, 24, 0), toFixed(130), toFixed(64))).toBe(true);
  });
});

describe('approxDistance (P_AproxDistance)', () => {
  it('is the longer side plus half the shorter: no square root, at most about 12% off', () => {
    expect(approxDistance(toFixed(10), 0)).toBe(toFixed(10));
    expect(approxDistance(toFixed(-3), toFixed(4))).toBe(5.5 * FRACUNIT); // true length 5
    expect(approxDistance(toFixed(1), toFixed(-1))).toBe(1.5 * FRACUNIT); // true length 1.41
  });
});

describe('hitSlideLine (P_HitSlideLine)', () => {
  /** The leftover move (xmove, ymove) units, turned along `ld` for a thing at (x, y): back in units. */
  const slide = (ld: Pick<Line, 'v1' | 'dx' | 'dy' | 'slopetype'>, [x, y]: number[], [mx, my]: number[]) =>
    hitSlideLine(ld, { x: toFixed(x!), y: toFixed(y!) }, toFixed(mx!), toFixed(my!)).map((v) => v / FRACUNIT);

  it('drops the part of the move across an axis-aligned wall, keeping the part along it', () => {
    expect(slide(line(0, 0, 128, 0), [64, 20], [6, -8])).toEqual([6, 0]); // east wall: no y
    expect(slide(line(0, 0, 0, 128), [20, 64], [-8, 6])).toEqual([0, 6]); // north wall: no x
  });

  it('on a sloped wall, keeps the move’s length times the cosine of its angle to the wall', () => {
    // A wall along y = x. Moving north (10 units) into it from its front (below
    // right): 45° off the wall, so 10 · cos 45° ≈ 7.07 units along it, north-east.
    const [x, y] = slide(line(0, 0, 128, 128), [100, 20], [0, 10]);
    expect(x).toBeCloseTo(5, 2);
    expect(y).toBeCloseTo(5, 2);
  });

  it('turns the wall round when the thing is behind it, so the slide still goes the right way', () => {
    // From the back (above left), moving east into the same wall: still north-east.
    const [x, y] = slide(line(0, 0, 128, 128), [20, 100], [10, 0]);
    expect(x).toBeCloseTo(5, 2);
    expect(y).toBeCloseTo(5, 2);
    // Moving west from the front is the other way along it: south-west.
    const [x2, y2] = slide(line(0, 0, 128, 128), [100, 20], [-10, 0]);
    expect(x2).toBeCloseTo(-5, 2);
    expect(y2).toBeCloseTo(-5, 2);
  });

  it('stops a move straight into a sloped wall (at 90° there is nothing along it)', () => {
    const [x, y] = slide(line(0, 0, 128, 128), [100, 20], [-10, 10]);
    expect(Math.abs(x!)).toBeLessThan(0.01);
    expect(Math.abs(y!)).toBeLessThan(0.01);
  });

  it('VANILLA QUIRK: a move pointing away from the wall comes back the wrong way along it', () => {
    // From the front, moving south (away from the wall): the angle to the wall
    // is 225°, and vanilla's "if over 180°, add 180°" makes it 45°, so instead
    // of south-west (-5, -5) the slide goes north-east. A true projection
    // would be (-5, -5).
    const [x, y] = slide(line(0, 0, 128, 128), [100, 20], [0, -10]);
    expect(x).toBeCloseTo(5, 2);
    expect(y).toBeCloseTo(5, 2);
  });
});

describe('slideMove (P_SlideMove, PTR_SlideTraverse)', () => {
  /** A 16-radius thing at (x, y) map units with momentum (momx, momy) units per tic. */
  const moving = (level: Level, x: number, y: number, momx: number, momy: number) => thingAt(level, x, y, { momx, momy });
  const units = (t: { x: number; y: number; momx: number; momy: number }) =>
    [t.x, t.y, t.momx, t.momy].map((v) => v / FRACUNIT);

  it('runs diagonally into a wall: up to it, then along it with only the along-the-wall momentum', () => {
    // North-east at (10, 10) a tic, 4 units short of the north wall (y = 128,
    // box top 124). The leading corners hit it 0.4 of the way; the thing moves
    // 0.4 − 1/32 of the way (3.69, 3.69), then the remaining 0.6 of the move,
    // (6, 6), loses its y: it carries on 6 east.
    const level = twoRooms();
    const thing = moving(level, 64, 108, 10, 10);
    slideMove(level, thing);
    const [x, y, momx, momy] = units(thing);
    expect(x).toBeCloseTo(64 + 3.6875 + 6, 3);
    expect(y).toBeCloseTo(108 + 3.6875, 3);
    expect(momx).toBeCloseTo(6, 3);
    expect(momy).toBe(0);
  });

  it('runs straight into a wall: up to it (less a 1/32 fudge), with no momentum left', () => {
    // 20 north, the wall 12 away: 0.6 of the move, so 0.56875 · 20 = 11.375.
    // (A hair under: 0.6 isn't exact in 16.16, the trace finds 39321/65536.)
    const level = twoRooms();
    const thing = moving(level, 64, 100, 0, 20);
    slideMove(level, thing);
    const [x, y, momx, momy] = units(thing);
    expect([x, momx, momy]).toEqual([64, 0, 0]);
    expect(y).toBeCloseTo(111.375, 3);
  });

  it('ignores a wall it is behind (one-sided lines only block from the front)', () => {
    // Line 5 (x = 0) faces east into the west room. A thing west of it, moving
    // east through it, is on its back: the traces skip it, so nothing is
    // found and the slide falls back to stairstepping, which is blocked too.
    const level = twoRooms();
    const thing = moving(level, -20, 64, 10, 0);
    slideMove(level, thing);
    expect(units(thing)).toEqual([-20, 64, 10, 0]);
  });

  it('VANILLA QUIRK: an impassable two-sided line is invisible to the traces, so it stairsteps instead', () => {
    // The middle railing (ML_BLOCKING) stops the move, but the traces only
    // look for one-sided lines and openings the thing can't get through
    // (the 24-unit step here is fine), so no wall is found. Stairstep: try the y part of the move
    // alone (it fits), keeping the momentum as it was.
    const level = twoRooms(ML_TWOSIDED | ML_BLOCKING);
    const thing = moving(level, 100, 64, 20, 10);
    slideMove(level, thing);
    expect(units(thing)).toEqual([100, 74, 20, 10]);
  });

  it.each([
    ['a step up of over 24', { floor: 25, ceiling: 128 }],
    ['an opening too short for the thing', { floor: 24, ceiling: 24 + 55 }],
  ])('slides along a two-sided line it can’t get through: %s', (_why, east) => {
    // East-north-east at (20, 10) from the west room, the box's right edge 12
    // short of x = 128: up to it at 0.6 − 1/32 of the move, then the
    // remaining 0.4, (8, 4), loses its x.
    const level = twoRooms(ML_TWOSIDED, east);
    const thing = moving(level, 100, 64, 20, 10);
    slideMove(level, thing);
    const [x, y, momx, momy] = units(thing);
    expect(x).toBeCloseTo(100 + 11.375, 3);
    expect(y).toBeCloseTo(64 + 5.6875 + 4, 3);
    expect([momx, momy]).toEqual([0, expect.closeTo(4, 3)]);
  });

  it('doesn’t slide on a two-sided line it can step over: it stairsteps', () => {
    // The same move with the usual 24 step: no trace stops at the line, so
    // nothing is found: try y alone (fits), momentum untouched.
    const level = twoRooms();
    const thing = moving(level, 100, 64, 20, 10);
    slideMove(level, thing);
    expect(units(thing)).toEqual([100, 74, 20, 10]);
  });

  it('pushed into a corner, never ends up through either wall', () => {
    // North-east into the east room's north-east corner (256, 128), tic after tic.
    const level = twoRooms();
    const thing = moving(level, 200, 80, 12, 12);
    for (let tic = 0; tic < 20; tic++) {
      thing.momx = toFixed(12);
      thing.momy = toFixed(12);
      if (!tryMove(level, thing, (thing.x + thing.momx) | 0, (thing.y + thing.momy) | 0)) slideMove(level, thing);
      expect(thing.x).toBeLessThanOrEqual(toFixed(256 - 16));
      expect(thing.y).toBeLessThanOrEqual(toFixed(128 - 16));
    }
    // And it got there: within a unit of the corner on both axes.
    expect(thing.x).toBeGreaterThan(toFixed(256 - 17));
    expect(thing.y).toBeGreaterThan(toFixed(128 - 17));
  });
});

describe('thingHeightClip and changeSector (P_ThingHeightClip, P_ChangeSector, PIT_ChangeSector)', () => {
  const doorLevel = (): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01');
  const worldOn = (level: Level): World => newWorld(level, sk_medium, new Random());
  const blood = (world: World): Mobj[] => [...world.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_BLOOD');
  /** Like the player's: solid, shootable, can step off ledges. */
  const ALIVE = MF_SOLID | MF_SHOOTABLE | MF_DROPOFF;

  /** The door's sector, opened to `ceiling` map units, as if a door thinker had raised it. */
  function openDoor(level: Level, ceiling: number): Sector {
    const door = level.sectors[DOOR_SECTOR.door]!;
    door.ceilingheight = toFixed(ceiling);
    return door;
  }

  it('re-fits a thing between the floor and ceiling where it stands, and says whether it fits', () => {
    const level = doorLevel();
    openDoor(level, 100);
    // In the doorway: its box straddles both faces, so the door's ceiling is the lowest over it.
    const mo = thingAt(level, 136, 64, { ceiling: 128, flags: ALIVE });
    expect(thingHeightClip(mo)).toBe(true);
    expect(mo.ceilingz).toBe(toFixed(100));
    openDoor(level, 40); // lower than its 56-unit height
    expect(thingHeightClip(mo)).toBe(false);
    expect(mo.ceilingz).toBe(toFixed(40));
  });

  it('moves a thing on the floor with the floor, but pushes one in the air only when the ceiling forces it', () => {
    const level = doorLevel();
    const door = openDoor(level, 100);
    const standing = thingAt(level, 136, 40, { flags: ALIVE });
    const floating = thingAt(level, 136, 90, { z: 30, floor: 0, flags: ALIVE });
    door.floorheight = toFixed(8);
    thingHeightClip(standing);
    thingHeightClip(floating);
    expect(standing.z).toBe(toFixed(8)); // rode the floor up
    expect(floating.z).toBe(toFixed(30)); // left alone: 30 + 56 is under 100
    door.ceilingheight = toFixed(80);
    thingHeightClip(floating);
    expect(floating.z).toBe(toFixed(80 - 56)); // pushed down under the ceiling
  });

  it('changeSector reports "doesn’t fit" only for a shootable thing, near the sector', () => {
    const level = doorLevel();
    const world = worldOn(level);
    openDoor(level, 100);
    const player = thingAt(level, 136, 64, { flags: ALIVE });
    const farAway = thingAt(level, 260, 64, { ceiling: 112, flags: ALIVE }); // east room, block 2: outside the door's blockbox
    expect(changeSector(world, openDoor(level, 60), false)).toBe(false); // 60 ≥ 56: still fits
    expect(player.ceilingz).toBe(toFixed(60));
    expect(changeSector(world, openDoor(level, 40), false)).toBe(true);
    expect(farAway.ceilingz).toBe(toFixed(112)); // never visited

    // Something not shootable (a lamp) doesn't stop the door.
    player.flags = MF_SOLID;
    expect(changeSector(world, openDoor(level, 20), false)).toBe(false);
  });

  it('crunches a corpse that doesn’t fit to gibs: no size, not solid, and it doesn’t stop the mover', () => {
    const level = doorLevel();
    const world = worldOn(level);
    const corpse = thingAt(level, 136, 64, { flags: ALIVE });
    corpse.health = 0;
    const rng = world.rng.state;
    expect(changeSector(world, openDoor(level, 20), true)).toBe(false);
    expect(states[corpse.state]!.name).toBe('S_GIBS');
    expect([corpse.radius, corpse.height, corpse.flags & MF_SOLID]).toEqual([0, 0, 0]);
    expect(world.rng.state).toEqual(rng); // no damage, no blood
  });

  it('deletes a dropped item that doesn’t fit', () => {
    const level = doorLevel();
    const world = worldOn(level);
    const clip = thingAt(level, 136, 64, { flags: MF_DROPPED });
    expect(changeSector(world, openDoor(level, 20), true)).toBe(false);
    expect(clip.removed).toBe(true);
    expect(thingLinks(level, clip).blockThings).toBe(0); // out of the blockmap
  });

  it('crunch: 10 damage only on tics where leveltime & 3 is 0, each with a spray of blood', () => {
    const level = doorLevel();
    const world = worldOn(level);
    const mo = thingAt(level, 136, 64, { flags: ALIVE }); // 100 health
    const health: number[] = [];
    for (world.leveltime = 0; world.leveltime < 9; world.leveltime++) {
      expect(changeSector(world, openDoor(level, 40), true)).toBe(true);
      health.push(mo.health);
    }
    expect(health).toEqual([90, 90, 90, 90, 80, 80, 80, 80, 70]);
    expect(blood(world)).toHaveLength(3);

    // Without crunch (a door, a lift), nothing is hurt.
    world.leveltime = 12;
    changeSector(world, openDoor(level, 40), false);
    expect(mo.health).toBe(70);
  });

  it('the blood starts at half the thing’s height, pushed (P_Random − P_Random) << 12 each way', () => {
    const level = doorLevel();
    const world = worldOn(level);
    const mo = thingAt(level, 136, 64, { z: 0, flags: ALIVE });
    const probe = new Random();
    probe.state = world.rng.state;
    const [, , a, b, c, d] = Array.from({ length: 6 }, () => probe.pRandom()); // pain roll, blood's spawn roll, then the push
    changeSector(world, openDoor(level, 40), true);
    const [spray] = blood(world);
    expect([spray!.x, spray!.y, spray!.z]).toEqual([mo.x, mo.y, (mo.height / 2) | 0]);
    expect([spray!.momx, spray!.momy]).toEqual([(a! - b!) << 12, (c! - d!) << 12]);
  });
});

describe('teleportMove (P_TeleportMove, PIT_StompThing)', () => {
  const twoRooms = (): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');
  const ALIVE = MF_SOLID | MF_SHOOTABLE | MF_DROPOFF;
  /** A player in the west room of the two-room map, and a world to stomp in. */
  function setup(): { world: World; player: Mobj } {
    const level = twoRooms();
    const world = newWorld(level, sk_medium, new Random());
    const player = thingAt(level, 64, 64, { flags: ALIVE });
    player.player = playerAt(twoRooms(), 0, 0); // any player will do: only `!thing.player` is asked
    return { world, player };
  }

  it('puts the thing on the spot, ignoring walls, with the floor and ceiling of the sector under its centre', () => {
    const { world, player } = setup();
    // 8 units from the east wall: the 16-unit box pokes 8 into it. tryMove would refuse.
    expect(teleportMove(world, player, toFixed(248), toFixed(64))).toBe(true);
    expect([player.x, player.y, player.floorz, player.ceilingz]).toEqual([toFixed(248), toFixed(64), toFixed(24), toFixed(128)]);
    expect(world.level.sectors[1]!.thinglist).toBe(player); // refiled in the east room
    expect(world.level.sectors[0]!.thinglist).toBeNull();
    expect(player.z).toBe(0); // the feet are the caller's job
  });

  it('a player stomps every shootable thing whose box overlaps its own there, whatever their height; not lamps, not things just out of reach', () => {
    const { world, player } = setup();
    const victim = thingAt(world.level, 200, 70, { flags: ALIVE }); // 8 east, 6 north of the spot
    const floating = thingAt(world.level, 180, 64, { z: 60, floor: 24, flags: ALIVE }); // high above
    const lamp = thingAt(world.level, 192, 64, { flags: MF_SOLID });
    const justClear = thingAt(world.level, 192 - 32, 64, { flags: ALIVE }); // radius 16 + 16 = 32 away
    expect(teleportMove(world, player, toFixed(192), toFixed(64))).toBe(true);
    expect([victim.health, floating.health]).toEqual([100 - 10000, 100 - 10000]);
    expect(victim.state).toBe(victim.info.xdeathstate); // so far below 0: gibbed
    expect([lamp.health, justClear.health]).toEqual([100, 100]);
  });

  it('never stomps the thing itself (teleporting onto the spot it stands on)', () => {
    const { world, player } = setup();
    expect(teleportMove(world, player, player.x, player.y)).toBe(true);
    expect(player.health).toBe(100);
  });

  it('a monster is refused if a shootable thing is in the way, and stays put; only on MAP30 does it stomp', () => {
    const { world } = setup();
    const monster = thingAt(world.level, 64, 64, { flags: ALIVE }); // no player
    const inTheWay = thingAt(world.level, 192, 64, { flags: ALIVE });
    expect(teleportMove(world, monster, toFixed(192), toFixed(64))).toBe(false);
    expect([monster.x, inTheWay.health]).toEqual([toFixed(64), 100]);
    world.gamemap = 30;
    expect(teleportMove(world, monster, toFixed(192), toFixed(64))).toBe(true);
    expect(inTheWay.health).toBeLessThanOrEqual(0);
  });
});

describe('missiles hit what they touch (the MF_MISSILE parts of PIT_CheckThing and PIT_CheckLine)', () => {
  /** The two-room map in a fresh world; `line6Flags` replaces the middle line's flags. */
  function rooms(line6Flags = ML_TWOSIDED): World {
    const linedefs = TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, flags: line6Flags } : l));
    return newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, linedefs }))), 'MAP01'), sk_medium, new Random());
  }
  /** A `name` thing at (x, y) map units, feet at `z` (default: on the floor). */
  const put = (world: World, name: string, x: number, y: number, z?: number): Mobj =>
    spawnMobj(world, toFixed(x), toFixed(y), z === undefined ? ONFLOORZ : toFixed(z), mobjinfo[mobjType(name)]!);
  /** A `name` missile at (x, y, z) map units, fired by `target`. */
  function missile(world: World, name: string, x: number, y: number, z: number, target: Mobj | null): Mobj {
    const mo = put(world, name, x, y, z);
    mo.target = target;
    return mo;
  }

  it('is blocked by a shootable thing it overlaps, and hurts it for (P_Random % 8 + 1) × its damage, blamed on its shooter', () => {
    const world = rooms();
    const shooter = put(world, 'MT_POSSESSED', 20, 64);
    const demon = put(world, 'MT_SERGEANT', 64, 64); // 150 health, radius 30
    const ball = missile(world, 'MT_PLASMA', 20, 64, 20, shooter); // damage 5
    const twin = new Random();
    twin.state = world.rng.state;
    const damage = ((twin.pRandom() % 8) + 1) * 5;

    expect(tryMove(world.level, ball, toFixed(40), toFixed(64))).toBe(false);
    expect(demon.health).toBe(150 - damage);
    // Kicked back, away from the plasma ball (the inflictor), east.
    expect(demon.momx).toBeGreaterThan(0);
  });

  it('flies over and under things: only an overlap in height counts', () => {
    const world = rooms();
    const zombie = put(world, 'MT_POSSESSED', 64, 64); // z 0..56
    const over = missile(world, 'MT_ROCKET', 40, 64, 57, null);
    expect(tryMove(world.level, over, toFixed(50), toFixed(64))).toBe(true);
    zombie.z = toFixed(30); // now 30..86: a rocket from 0..8 passes under it
    const under = missile(world, 'MT_ROCKET', 40, 64, 0, null);
    under.z = toFixed(21); // top at 29, below the zombie's feet
    expect(tryMove(world.level, under, toFixed(50), toFixed(64))).toBe(true);
    expect(zombie.health).toBe(20);
  });

  it("passes through its own shooter (or the first step out of the barrel would hit them)", () => {
    const world = rooms();
    const shooter = put(world, 'MT_POSSESSED', 64, 64);
    const rocket = missile(world, 'MT_ROCKET', 64, 64, 32, shooter);
    expect(tryMove(world.level, rocket, toFixed(74), toFixed(64))).toBe(true);
    expect(shooter.health).toBe(20);
  });

  it("explodes on the shooter's own kind but does them no harm; the barons and hell knights count as one kind", () => {
    const world = rooms();
    const imp = put(world, 'MT_TROOP', 20, 64);
    const other = put(world, 'MT_TROOP', 64, 64);
    const before = world.rng.state.prndindex;
    expect(tryMove(world.level, missile(world, 'MT_ROCKET', 20, 64, 20, imp), toFixed(40), toFixed(64))).toBe(false);
    expect(other.health).toBe(60);

    const knight = put(world, 'MT_KNIGHT', 200, 64);
    const baron = put(world, 'MT_BRUISER', 240, 64, 24);
    expect(tryMove(world.level, missile(world, 'MT_ROCKET', 200, 64, 40, knight), toFixed(215), toFixed(64))).toBe(false);
    expect(baron.health).toBe(1000);
    // No damage rolled: only the spawns' own rolls (5 things, 2 rockets).
    expect(world.rng.state.prndindex).toBe(before + 4);
  });

  it('a player’s missile still hurts another player', () => {
    const world = rooms();
    const p1 = put(world, 'MT_PLAYER', 20, 64);
    const p2 = put(world, 'MT_PLAYER', 64, 64);
    expect(tryMove(world.level, missile(world, 'MT_ROCKET', 20, 64, 20, p1), toFixed(40), toFixed(64))).toBe(false);
    expect(p2.health).toBeLessThan(100);
  });

  it('a solid thing that can’t be hurt (a pillar) stops it; an item doesn’t, and isn’t picked up', () => {
    const world = rooms();
    const pillar = put(world, 'MT_MISC31', 64, 64); // 16 tall: the rocket at 5..13 meets it
    expect(pillar.flags & (MF_SOLID | MF_SHOOTABLE)).toBe(MF_SOLID);
    expect(tryMove(world.level, missile(world, 'MT_ROCKET', 40, 64, 5, null), toFixed(50), toFixed(64))).toBe(false);

    const world2 = rooms();
    const medikit = put(world2, 'MT_MISC11', 64, 64);
    expect(tryMove(world2.level, missile(world2, 'MT_ROCKET', 40, 64, 0, null), toFixed(50), toFixed(64))).toBe(true);
    expect(medikit.removed).toBe(false);
  });

  it('flies through an impassable two-sided line (ML_BLOCKING), which still stops a walker', () => {
    const world = rooms(ML_TWOSIDED | ML_BLOCKING);
    const rocket = missile(world, 'MT_ROCKET', 112, 64, 40, null);
    expect(tryMove(world.level, rocket, toFixed(122), toFixed(64))).toBe(true);
    const walker = thingAt(world.level, 100, 64);
    expect(tryMove(world.level, walker, toFixed(116), toFixed(64))).toBe(false);
  });

  it('spawnPlayerMissile at point-blank range bursts on the monster in front, hurting it', () => {
    const world = rooms();
    const shooter = put(world, 'MT_PLAYER', 20, 64);
    const demon = put(world, 'MT_SERGEANT', 68, 64); // its box starts 18 units ahead
    const rocket = spawnPlayerMissile(world, shooter, mobjinfo[mobjType('MT_ROCKET')]!);
    expect(rocket.flags & MF_MISSILE).toBe(0);
    expect(demon.health).toBeLessThan(150);
  });
});
