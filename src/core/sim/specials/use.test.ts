import { describe, expect, it } from '@jest/globals';
import { DONUT, donutMap } from '../../../../test/helpers/donutMap';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps, type MapSpec } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { BT_USE, emptyTicCmd } from '../../game/ticcmd';
import { loadLevel } from '../../map/Level';
import { ML_SECRET } from '../../map/types';
import { ANG180 } from '../../math/angle';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { mobjinfo, mobjType } from '../info';
import { it_bluecard, it_blueskull, it_redcard, it_redskull, it_yellowcard, it_yellowskull } from '../items';
import { placePlayer, type Player, playerThink } from '../player';
import { newWorld, spawnMapThings, spawnMobj, type World } from '../spawn';
import { Ceiling } from './ceilings';
import { VerticalDoor } from './doors';
import { FloorMove } from './floors';
import { Plat } from './plats';
import { useLines, useSpecialLine } from './use';

function doorWorld(spec: MapSpec = doorMap()): { world: World; player: Player } {
  const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01'), sk_medium, new Random());
  spawnMapThings(world);
  return { world, player: world.players[0]! };
}

const doors = (world: World): VerticalDoor[] => [...world.thinkers].filter((t): t is VerticalDoor => t instanceof VerticalDoor);
const doorSector = (world: World) => world.level.sectors[DOOR_SECTOR.door]!;

describe('useLines (P_UseLines, PTR_UseTraverse)', () => {
  it('opens the door 32 units in front of the player', () => {
    const { world, player } = doorWorld(); // at (96, 64) facing east; the door's face is at x = 128
    useLines(world, player);
    expect(doors(world)).toHaveLength(1);
    expect(doorSector(world).specialdata).toBe(doors(world)[0]);
  });

  it('reaches no further than 64 units', () => {
    const { world, player } = doorWorld();
    placePlayer(world.level, player, toFixed(60), toFixed(64), 0); // 68 from the door
    useLines(world, player);
    expect(doors(world)).toEqual([]);
    placePlayer(world.level, player, toFixed(66), toFixed(64), 0); // 62 from it
    useLines(world, player);
    expect(doors(world)).toHaveLength(1);
  });

  it('a line with no special and no gap stops the reach: the door behind a shut, plain door isn’t used', () => {
    // The west face does nothing; the east face (x = 144, 48 away) would open the door.
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special: 0 } }));
    useLines(world, player);
    expect(doors(world)).toEqual([]);
  });

  it('a line with a gap is passed through, but the back of a special line does nothing (and still stops it)', () => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special: 0 } }));
    doorSector(world).ceilingheight = toFixed(108); // the doorway is open
    useLines(world, player); // reaches the east face, from its back
    expect(doors(world)).toEqual([]);
  });

  it('uses a switch on a wall: a remote door by tag. S1 is used up, SR can be used again', () => {
    const s1 = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special: 103, tag: 5 } }));
    placePlayer(s1.world.level, s1.player, toFixed(40), toFixed(64), ANG180); // facing the west wall
    useLines(s1.world, s1.player);
    expect(doors(s1.world)[0]).toMatchObject({ sector: doorSector(s1.world), type: 'open' });
    expect(s1.world.level.lines[DOOR_LINE.westWall]!.special).toBe(0);

    const sr = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special: 63, tag: 5 } }));
    placePlayer(sr.world.level, sr.player, toFixed(40), toFixed(64), ANG180);
    useLines(sr.world, sr.player);
    expect(doors(sr.world)[0]).toMatchObject({ type: 'normal' });
    expect(sr.world.level.lines[DOOR_LINE.westWall]!.special).toBe(63);
  });
});

describe('useSpecialLine (P_UseSpecialLine): lift switches', () => {
  const plats = (world: World): Plat[] => [...world.thinkers].filter((t): t is Plat => t instanceof Plat);

  it.each([
    [21, 'downWaitUpStay', 0],
    [122, 'blazeDWUS', 0],
    [62, 'downWaitUpStay', 62],
    [123, 'blazeDWUS', 123],
  ] as const)('special %i starts a %s lift on the tagged sector; afterwards the special is %i', (special, type, after) => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special, tag: 5 } }));
    doorSector(world).floorheight = toFixed(64); // a lift, up
    const wall = world.level.lines[DOOR_LINE.westWall]!;
    expect(useSpecialLine(world, player.mo, wall, 0)).toBe(true);
    expect(plats(world)).toMatchObject([{ sector: doorSector(world), type, status: 'down' }]);
    expect(wall.special).toBe(after);
  });

  it('a switch whose lift is already moving does nothing, and keeps its special', () => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special: 21, tag: 5 } }));
    const wall = world.level.lines[DOOR_LINE.westWall]!;
    useSpecialLine(world, player.mo, wall, 0); // starts the lift, uses the switch up…
    wall.special = 21; // …so put it back, and press again while the lift runs
    useSpecialLine(world, player.mo, wall, 0);
    expect(plats(world)).toHaveLength(1);
    expect(wall.special).toBe(21);
  });
});

describe('useSpecialLine (P_UseSpecialLine): raise-and-change lift switches', () => {
  const plats = (world: World): Plat[] => [...world.thinkers].filter((t): t is Plat => t instanceof Plat);

  it.each([
    // S1: once.
    [15, 'raiseAndChange', 24, 0],
    [14, 'raiseAndChange', 32, 0],
    [20, 'raiseToNearestAndChange', 40, 0],
    // SR: buttons.
    [66, 'raiseAndChange', 24, 66],
    [67, 'raiseAndChange', 32, 67],
    [68, 'raiseToNearestAndChange', 40, 68],
  ] as const)('special %i starts a %s lift up to %i; afterwards the special is %i', (special, type, high, after) => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special, tag: 5 } }));
    world.level.sectors[DOOR_SECTOR.east]!.floorheight = toFixed(40); // the next floor up
    const wall = world.level.lines[DOOR_LINE.westWall]!;
    expect(useSpecialLine(world, player.mo, wall, 0)).toBe(true);
    expect(plats(world)).toMatchObject([{ sector: doorSector(world), type, status: 'up', high: toFixed(high) }]);
    expect(wall.special).toBe(after);
  });
});

describe('useSpecialLine (P_UseSpecialLine): the donut switch', () => {
  it('special 9 (S1) starts a donut on the tagged hole and is used up', () => {
    const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', donutMap()))), 'MAP01'), sk_medium, new Random());
    // The donut map has no BSP to spawn a player in, so the one pressing is
    // the door map's player: all useSpecialLine reads of it is that it is one.
    const { player } = doorWorld();
    const wall = Object.assign(world.level.lines[8]!, { special: 9, tag: 1 });
    expect(useSpecialLine(world, player.mo, wall, 0)).toBe(true);
    expect(world.level.sectors[DONUT.hole]!.specialdata).toBeInstanceOf(FloorMove);
    expect(world.level.sectors[DONUT.ring]!.specialdata).toMatchObject({ type: 'donutRaise' });
    expect(wall.special).toBe(0);
  });
});

describe('useSpecialLine (P_UseSpecialLine): floor and stairs switches', () => {
  /** What's moving the door sector: a floor's type, stairs and their speed, or nothing. */
  function mover(world: World): string {
    const t = doorSector(world).specialdata;
    if (t instanceof FloorMove) return t.type === 'stairs' ? `stairs ${t.speed / FRACUNIT}` : t.type;
    return 'nothing';
  }

  it.each([
    // S1: once.
    [18, 'raiseFloorToNearest', 0],
    [23, 'lowerFloorToLowest', 0],
    [71, 'turboLower', 0],
    [101, 'raiseFloor', 0],
    [102, 'lowerFloor', 0],
    [131, 'raiseFloorTurbo', 0],
    [140, 'raiseFloor512', 0],
    [7, 'stairs 0.25', 0],
    [127, 'stairs 4', 0],
    // SR: buttons.
    [45, 'lowerFloor', 45],
    [60, 'lowerFloorToLowest', 60],
    [64, 'raiseFloor', 64],
    [69, 'raiseFloorToNearest', 69],
    [70, 'turboLower', 70],
    [132, 'raiseFloorTurbo', 132],
  ] as const)('special %i starts %s on the tagged sector; afterwards the special is %i', (special, what, after) => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special, tag: 5 } }));
    const wall = world.level.lines[DOOR_LINE.westWall]!;
    expect(useSpecialLine(world, player.mo, wall, 0)).toBe(true);
    expect(mover(world)).toBe(what);
    expect(wall.special).toBe(after);
  });

  it('flips the switch texture, and a button flips back', () => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special: 45, tag: 5 } }));
    const wall = world.level.lines[DOOR_LINE.westWall]!;
    const side = world.level.sides[wall.sidenum[0]]!;
    side.midtexture = 'SW1STON1';
    useSpecialLine(world, player.mo, wall, 0);
    expect(side.midtexture).toBe('SW2STON1');
    expect(world.buttonlist.filter((b) => b.btimer)).toHaveLength(1);
  });
});

describe('useSpecialLine (P_UseSpecialLine): ceiling and crusher switches', () => {
  /** What's moving the door sector: a ceiling's or a floor's type, or nothing. */
  function mover(world: World): string {
    const t = doorSector(world).specialdata;
    if (t instanceof Ceiling) return `ceiling ${t.type}`;
    if (t instanceof FloorMove) return `floor ${t.type}`;
    return 'nothing';
  }

  it.each([
    // S1: once.
    [41, 'ceiling lowerToFloor', 0],
    [49, 'ceiling crushAndRaise', 0],
    [55, 'floor raiseFloorCrush', 0],
    // SR: buttons.
    [43, 'ceiling lowerToFloor', 43],
    [65, 'floor raiseFloorCrush', 65],
  ] as const)('special %i starts a %s on the tagged sector; afterwards the special is %i', (special, what, after) => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special, tag: 5 } }));
    const wall = world.level.lines[DOOR_LINE.westWall]!;
    expect(useSpecialLine(world, player.mo, wall, 0)).toBe(true);
    expect(mover(world)).toBe(what);
    expect(wall.special).toBe(after);
  });
});

describe('useSpecialLine (P_UseSpecialLine): light switches', () => {
  it.each([
    [138, 255],
    [139, 35],
  ] as const)('special %i (SR) sets the tagged sector’s light to %i, and can be used again', (special, light) => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special, tag: 5 } }));
    const wall = world.level.lines[DOOR_LINE.westWall]!;
    doorSector(world).lightlevel = 128;
    expect(useSpecialLine(world, player.mo, wall, 0)).toBe(true);
    expect(doorSector(world).lightlevel).toBe(light);
    expect(wall.special).toBe(special);
  });
});

describe('useSpecialLine (P_UseSpecialLine): who can use what', () => {
  /** An imp in the west room. */
  function monster(world: World) {
    return spawnMobj(world, toFixed(96), toFixed(32), 0, mobjinfo[mobjType('MT_TROOP')]!);
  }

  it('monsters open plain doors, but not secret ones, and never press switches', () => {
    const { world } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special: 103, tag: 5 } }));
    const imp = monster(world);
    expect(useSpecialLine(world, imp, world.level.lines[DOOR_LINE.westWall]!, 0)).toBe(false);
    expect(doors(world)).toEqual([]);
    const face = world.level.lines[DOOR_LINE.westFace]!;
    face.flags |= ML_SECRET;
    expect(useSpecialLine(world, imp, face, 0)).toBe(false);
    face.flags &= ~ML_SECRET;
    expect(useSpecialLine(world, imp, face, 0)).toBe(true);
    expect(doors(world)).toHaveLength(1);
  });

  it('monsters may try the stay-open locked doors (32–34) but the lock stops them; 26–28 they can’t even try', () => {
    for (const special of [32, 33, 34]) {
      const { world } = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special } }));
      expect(useSpecialLine(world, monster(world), world.level.lines[DOOR_LINE.westFace]!, 0)).toBe(true);
      expect(doors(world)).toEqual([]);
    }
    for (const special of [26, 27, 28]) {
      const { world } = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special } }));
      expect(useSpecialLine(world, monster(world), world.level.lines[DOOR_LINE.westFace]!, 0)).toBe(false);
    }
  });

  it('nothing is used from the back', () => {
    const { world, player } = doorWorld();
    expect(useSpecialLine(world, player.mo, world.level.lines[DOOR_LINE.westFace]!, 1)).toBe(false);
    expect(doors(world)).toEqual([]);
  });
});

describe('use in playerThink (P_PlayerThink): only when the key goes down', () => {
  it('holding use does nothing more; letting go and pressing again turns the door round', () => {
    const { world, player } = doorWorld();
    const tic = (buttons: number): void => {
      player.cmd = { ...emptyTicCmd(), buttons };
      playerThink(world, player, 0);
      world.thinkers.run();
    };
    tic(BT_USE);
    expect(doors(world)).toEqual([]); // a new player's use counts as already held (Lesson 47)
    tic(0);
    tic(BT_USE);
    const door = doors(world)[0]!;
    expect(door.direction).toBe(1);
    for (let i = 0; i < 5; i++) tic(BT_USE); // held
    expect(door.direction).toBe(1);
    tic(0);
    tic(BT_USE); // pressed again, while opening: close
    expect(door.direction).toBe(-1);
  });
});

describe('useSpecialLine (P_UseSpecialLine): locked switches', () => {
  /** The west-wall switch with `special`, the player facing it and holding `card`s. */
  function lockedSwitch(special: number, ...cards: number[]) {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special, tag: 5 } }));
    placePlayer(world.level, player, toFixed(40), toFixed(64), ANG180);
    for (const c of cards) player.cards[c] = true;
    return { world, player, line: world.level.lines[DOOR_LINE.westWall]! };
  }

  it('133, 135, 137 (S1, blue, red, yellow): with the key, a blazing open door, and the switch is used up', () => {
    for (const [special, card] of [[133, it_bluecard], [135, it_redcard], [137, it_yellowcard]] as const) {
      const { world, player, line } = lockedSwitch(special, card);
      useLines(world, player);
      expect(doors(world)).toMatchObject([{ sector: doorSector(world), type: 'blazeOpen' }]);
      expect(line.special).toBe(0);
    }
  });

  it('99, 134, 136 (SR, blue, red, yellow): with the skull, the same, and the switch can be used again', () => {
    for (const [special, card] of [[99, it_blueskull], [134, it_redskull], [136, it_yellowskull]] as const) {
      const { world, player, line } = lockedSwitch(special, card);
      useLines(world, player);
      expect(doors(world)).toMatchObject([{ type: 'blazeOpen' }]);
      expect(line.special).toBe(special);
    }
  });

  it('without the key nothing happens: the switch keeps its special, and the player is told', () => {
    const { world, player, line } = lockedSwitch(133);
    useLines(world, player);
    expect(doors(world)).toEqual([]);
    expect(line.special).toBe(133);
    expect(player.message).toBe('You need a blue key to activate this object');
  });
});

describe('exit switches (P_UseSpecialLine)', () => {
  it.each([
    [11, 'normal'],
    [51, 'secret'],
  ] as const)('%i asks for the %s exit, and is spent (S1)', (special, exit) => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special } }));
    expect(world.exit).toBeNull();
    useLines(world, player);
    expect(world.exit).toBe(exit);
    expect(world.level.lines[DOOR_LINE.westFace]!.special).toBe(0);
  });

  it('monsters can’t use them', () => {
    const { world } = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special: 11 } }));
    const imp = spawnMobj(world, toFixed(96), toFixed(32), 0, mobjinfo[mobjType('MT_TROOP')]!);
    expect(useSpecialLine(world, imp, world.level.lines[DOOR_LINE.westFace]!, 0)).toBe(false);
    expect(world.exit).toBeNull();
  });
});

describe('using a wall', () => {
  it('grunts at a wall within reach, and says nothing at thin air', () => {
    const { world, player } = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special: 0 } }));
    world.sounds.length = 0;
    const { lines } = world.level;
    const face = lines[DOOR_LINE.westFace]!;
    placePlayer(world.level, player, face.v1.x - 32 * FRACUNIT, (face.v1.y + face.v2.y) >> 1, 0);
    useLines(world, player);
    expect(world.sounds).toEqual([{ sfx: 'noway', origin: player.mo }]);
    placePlayer(world.level, player, face.v1.x - 70 * FRACUNIT, (face.v1.y + face.v2.y) >> 1, 0);
    useLines(world, player);
    expect(world.sounds).toHaveLength(1);
  });
});
