import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps, type MapSpec } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { BT_USE, emptyTicCmd } from '../../game/ticcmd';
import { loadLevel } from '../../map/Level';
import { ML_SECRET } from '../../map/types';
import { ANG180 } from '../../math/angle';
import { toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { mobjinfo, mobjType } from '../info';
import { placePlayer, type Player, playerThink } from '../player';
import { newWorld, spawnMapThings, spawnMobj, type World } from '../spawn';
import { VerticalDoor } from './doors';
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
    const door = doors(world)[0]!;
    expect(door.direction).toBe(1);
    for (let i = 0; i < 5; i++) tic(BT_USE); // held
    expect(door.direction).toBe(1);
    tic(0);
    tic(BT_USE); // pressed again, while opening: close
    expect(door.direction).toBe(-1);
  });
});
