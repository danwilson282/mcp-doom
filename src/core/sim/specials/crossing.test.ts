import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps, type MapSpec } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { mobjinfo, mobjType } from '../info';
import { tryMove } from '../map';
import type { Mobj } from '../Mobj';
import { placePlayer } from '../player';
import { newWorld, spawnMapThings, spawnMobj, type World } from '../spawn';
import { Ceiling } from './ceilings';
import { crossSpecialLine } from './crossing';
import { VerticalDoor } from './doors';
import { FloorMove } from './floors';
import { SLOWDARK, Strobe } from './lights';
import { Plat } from './plats';

/** The door map, things spawned: the player in the west room. */
function world(spec: MapSpec = doorMap()): World {
  const w = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01'), sk_medium, new Random());
  w.textureheight = () => toFixed(24); // every wall texture 24 tall, for raise to texture
  spawnMapThings(w);
  return w;
}

/** What's moving the door sector (tag 5): a door's type or a lift's, or nothing. */
function mover(w: World): string {
  const t = w.level.sectors[DOOR_SECTOR.door]!.specialdata;
  if (t instanceof VerticalDoor) return `door ${t.type}`;
  if (t instanceof Plat) return `lift ${t.type}`;
  if (t instanceof Ceiling) return `ceiling ${t.type}`;
  if (t instanceof FloorMove) return t.type === 'stairs' ? `stairs ${t.speed / FRACUNIT}` : `floor ${t.type}`;
  return 'nothing';
}

/** The west room's west wall, given `special` and tag 5: a stand-in walk-over line. */
function trigger(w: World, special: number) {
  const line = w.level.lines[DOOR_LINE.westWall]!;
  line.special = special;
  line.tag = 5;
  return line;
}

const spawn = (w: World, type: string): Mobj => spawnMobj(w, toFixed(96), toFixed(32), 0, mobjinfo[mobjType(type)]!);

describe('crossSpecialLine (P_CrossSpecialLine): what each line does', () => {
  it.each([
    // W1: once, then the line's special is cleared.
    [2, 'door open', 0],
    [3, 'door close', 0],
    [4, 'door normal', 0],
    [16, 'door close30ThenOpen', 0],
    [108, 'door blazeRaise', 0],
    [109, 'door blazeOpen', 0],
    [110, 'door blazeClose', 0],
    [10, 'lift downWaitUpStay', 0],
    [121, 'lift blazeDWUS', 0],
    [5, 'floor raiseFloor', 0],
    [19, 'floor lowerFloor', 0],
    [36, 'floor turboLower', 0],
    [37, 'floor lowerAndChange', 0],
    [38, 'floor lowerFloorToLowest', 0],
    [58, 'floor raiseFloor24', 0],
    [59, 'floor raiseFloor24AndChange', 0],
    [119, 'floor raiseFloorToNearest', 0],
    [130, 'floor raiseFloorTurbo', 0],
    [8, 'stairs 0.25', 0],
    [100, 'stairs 4', 0],
    [6, 'ceiling fastCrushAndRaise', 0],
    [25, 'ceiling crushAndRaise', 0],
    [44, 'ceiling lowerAndCrush', 0],
    [141, 'ceiling silentCrushAndRaise', 0],
    [40, 'ceiling raiseToHighest', 0],
    [56, 'floor raiseFloorCrush', 0],
    [22, 'lift raiseToNearestAndChange', 0],
    [53, 'lift perpetualRaise', 0],
    [30, 'floor raiseToTexture', 0],
    // WR: every time; the special stays.
    [75, 'door close', 75],
    [86, 'door open', 86],
    [90, 'door normal', 90],
    [76, 'door close30ThenOpen', 76],
    [105, 'door blazeRaise', 105],
    [106, 'door blazeOpen', 106],
    [107, 'door blazeClose', 107],
    [88, 'lift downWaitUpStay', 88],
    [120, 'lift blazeDWUS', 120],
    [82, 'floor lowerFloorToLowest', 82],
    [83, 'floor lowerFloor', 83],
    [84, 'floor lowerAndChange', 84],
    [91, 'floor raiseFloor', 91],
    [92, 'floor raiseFloor24', 92],
    [93, 'floor raiseFloor24AndChange', 93],
    [98, 'floor turboLower', 98],
    [128, 'floor raiseFloorToNearest', 128],
    [129, 'floor raiseFloorTurbo', 129],
    [72, 'ceiling lowerAndCrush', 72],
    [73, 'ceiling crushAndRaise', 73],
    [77, 'ceiling fastCrushAndRaise', 77],
    [94, 'floor raiseFloorCrush', 94],
    [87, 'lift perpetualRaise', 87],
    [95, 'lift raiseToNearestAndChange', 95],
    [96, 'floor raiseToTexture', 96],
  ] as const)('special %i starts a %s on the tagged sector; afterwards the special is %i', (special, what, after) => {
    const w = world();
    const line = trigger(w, special);
    crossSpecialLine(w, line, 0, w.players[0]!.mo);
    expect(mover(w)).toBe(what);
    expect(line.special).toBe(after);
  });

  it.each([
    // W1: once.
    [12, 200, 0], // the brightest neighbour's light
    [13, 255, 0],
    [35, 35, 0],
    [104, 96, 0], // off: the darkest neighbour's
    // WR: every time.
    [79, 35, 79],
    [80, 200, 80],
    [81, 255, 81],
  ] as const)('light line %i sets the tagged sector’s light to %i; afterwards the special is %i', (special, light, after) => {
    const w = world();
    const [west, door, east] = [DOOR_SECTOR.west, DOOR_SECTOR.door, DOOR_SECTOR.east].map((i) => w.level.sectors[i]!);
    [west!.lightlevel, door!.lightlevel, east!.lightlevel] = [96, 128, 200];
    const line = trigger(w, special);
    crossSpecialLine(w, line, 0, w.players[0]!.mo);
    expect(door!.lightlevel).toBe(light);
    expect(line.special).toBe(after);
  });

  it('light line 17 (W1) starts the tagged sector strobing, slow and out of step', () => {
    const w = world();
    const line = trigger(w, 17);
    crossSpecialLine(w, line, 0, w.players[0]!.mo);
    const strobes = [...w.thinkers].filter((t): t is Strobe => t instanceof Strobe);
    expect(strobes.map((s) => [s.sector, s.darktime])).toEqual([[w.level.sectors[DOOR_SECTOR.door], SLOWDARK]]);
    expect(line.special).toBe(0);
  });

  it('monsters don’t work light lines', () => {
    const w = world();
    const imp = spawn(w, 'MT_TROOP');
    const line = trigger(w, 13);
    crossSpecialLine(w, line, 0, imp);
    expect(w.level.sectors[DOOR_SECTOR.door]!.lightlevel).not.toBe(255);
    expect(line.special).toBe(13);
  });

  it('works crossed from either side', () => {
    const w = world();
    crossSpecialLine(w, trigger(w, 90), 1, w.players[0]!.mo);
    expect(mover(w)).toBe('door normal');
  });

  it('VANILLA QUIRK: a W1 line is used up even when its sector was busy and nothing started', () => {
    const w = world();
    const line = trigger(w, 88);
    crossSpecialLine(w, line, 0, w.players[0]!.mo); // a lift starts
    line.special = 10; // now a W1 lift line, crossed while that lift runs
    crossSpecialLine(w, line, 0, w.players[0]!.mo);
    expect([...w.thinkers].filter((t) => t instanceof Plat)).toHaveLength(1);
    expect(line.special).toBe(0);
  });
});

describe('crossSpecialLine: stopping lifts', () => {
  it.each([
    [54, 0],
    [89, 89],
  ] as const)('special %i stops the tagged lift; afterwards the special is %i', (special, after) => {
    const w = world();
    crossSpecialLine(w, trigger(w, 87), 0, w.players[0]!.mo);
    const lift = w.level.sectors[DOOR_SECTOR.door]!.specialdata;
    const status = lift instanceof Plat ? lift.status : null;
    const line = trigger(w, special);
    crossSpecialLine(w, line, 0, w.players[0]!.mo);
    expect(lift).toMatchObject({ status: 'inStasis' });
    expect(line.special).toBe(after);
    crossSpecialLine(w, trigger(w, 87), 0, w.players[0]!.mo); // and the perpetual line again starts it
    expect(lift).toMatchObject({ status });
  });
});

describe('crossSpecialLine: stopping crushers', () => {
  it.each([
    [57, 0],
    [74, 74],
  ] as const)('special %i stops the tagged crusher; afterwards the special is %i', (special, after) => {
    const w = world();
    crossSpecialLine(w, trigger(w, 73), 0, w.players[0]!.mo);
    const crusher = w.level.sectors[DOOR_SECTOR.door]!.specialdata;
    const line = trigger(w, special);
    crossSpecialLine(w, line, 0, w.players[0]!.mo);
    expect(crusher).toMatchObject({ direction: 0 });
    expect(line.special).toBe(after);
    crossSpecialLine(w, trigger(w, 73), 0, w.players[0]!.mo); // and the crush line again starts it
    expect(crusher).toMatchObject({ direction: -1 });
  });

  it('VANILLA QUIRK: line 40 (raise ceiling, lower floor) only raises the ceiling: the floor finds the sector busy', () => {
    const w = world();
    crossSpecialLine(w, trigger(w, 40), 0, w.players[0]!.mo);
    expect([...w.thinkers].filter((t) => t instanceof Ceiling)).toHaveLength(1);
    expect([...w.thinkers].filter((t) => t instanceof FloorMove)).toEqual([]);
  });
});

describe('crossSpecialLine: who may trigger', () => {
  it('monsters trigger only raise-door 4 and the lifts 10 and 88 (and teleports, not built yet)', () => {
    // [special, does an imp trigger it, the special afterwards]
    const rows = [
      [4, true, 0],
      [10, true, 0],
      [88, true, 88],
      [2, false, 2],
      [90, false, 90],
      [120, false, 120],
      [121, false, 121],
    ] as const;
    for (const [special, triggers, after] of rows) {
      const w = world();
      const line = trigger(w, special);
      crossSpecialLine(w, line, 0, spawn(w, 'MT_TROOP'));
      expect([special, mover(w) !== 'nothing', line.special]).toEqual([special, triggers, after]);
    }
  });

  it('the player’s rockets and plasma, and imp, cacodemon and baron fireballs, trigger nothing', () => {
    for (const type of ['MT_ROCKET', 'MT_PLASMA', 'MT_BFG', 'MT_TROOPSHOT', 'MT_HEADSHOT', 'MT_BRUISERSHOT']) {
      const w = world();
      crossSpecialLine(w, trigger(w, 88), 0, spawn(w, type));
      expect([type, mover(w)]).toEqual([type, 'nothing']);
    }
  });

  it('VANILLA QUIRK: other projectiles aren’t on the list, so they trigger what a monster may', () => {
    const w = world();
    crossSpecialLine(w, trigger(w, 88), 0, spawn(w, 'MT_FATSHOT')); // a mancubus fireball
    expect(mover(w)).toBe('lift downWaitUpStay');
  });
});

describe('walking over a line (tryMove → level.crossSpecialLine → crossSpecialLine)', () => {
  it('newWorld wires the level to crossSpecialLine: the player walking into the doorway over a WR line starts the lift', () => {
    // The door open, and its west face (x = 128) a WR lift line for the east room (tag 7, floor 32).
    const w = world(doorMap({ [DOOR_LINE.westFace]: { special: 88, tag: 7 } }));
    w.level.sectors[DOOR_SECTOR.door]!.ceilingheight = toFixed(108);
    const east = w.level.sectors[DOOR_SECTOR.east]!;
    east.tag = 7;
    east.floorheight = toFixed(16);
    const player = w.players[0]!;
    placePlayer(w.level, player, toFixed(120), toFixed(64), 0);

    expect(tryMove(w.level, player.mo, toFixed(124), toFixed(64))).toBe(true); // still west of x = 128
    expect(east.specialdata).toBeNull();
    expect(tryMove(w.level, player.mo, toFixed(132), toFixed(64))).toBe(true); // over it
    expect(east.specialdata).toBeInstanceOf(Plat);
    expect(east.specialdata).toMatchObject({ low: 0 }); // down to the doorway's floor
  });
});

describe('exit lines (P_CrossSpecialLine)', () => {
  it.each([
    [52, 'normal'],
    [124, 'secret'],
  ] as const)('%i asks for the %s exit when the player crosses it, from either side; monsters can’t', (special, exit) => {
    for (const side of [0, 1] as const) {
      const w = world();
      const line = trigger(w, special);
      crossSpecialLine(w, line, side, spawn(w, 'MT_TROOP'));
      expect(w.exit).toBeNull();
      crossSpecialLine(w, line, side, w.players[0]!.mo);
      expect(w.exit).toBe(exit);
    }
  });
});
