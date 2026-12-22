import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps, type MapSpec } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import { toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { mobjinfo, mobjType } from '../info';
import { newWorld, ONFLOORZ, spawnMapThings, spawnMobj, type World } from '../spawn';
import { VerticalDoor } from './doors';
import { FloorMove } from './floors';
import { Plat } from './plats';
import { shootSpecialLine } from './shoot';

/** The door map with its west wall wired to `special`, tagged to the door sector, wearing a switch texture. */
function gunSwitch(special: number, tag = 5): World {
  const spec: MapSpec = doorMap({ [DOOR_LINE.westWall]: { special, tag } });
  const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01'), sk_medium, new Random());
  spawnMapThings(world);
  world.level.sides[world.level.lines[DOOR_LINE.westWall]!.sidenum[0]]!.midtexture = 'SW1BRN1';
  return world;
}

const player = (world: World) => world.players[0]!.mo;
const zombie = (world: World) => spawnMobj(world, toFixed(64), toFixed(32), ONFLOORZ, mobjinfo[mobjType('MT_POSSESSED')]!);
const wall = (world: World) => world.level.lines[DOOR_LINE.westWall]!;
const wallTexture = (world: World) => world.level.sides[wall(world).sidenum[0]]!.midtexture;
const doorSector = (world: World) => world.level.sectors[DOOR_SECTOR.door]!;
const movers = (world: World) => [...world.thinkers].filter((t) => t instanceof VerticalDoor || t instanceof FloorMove || t instanceof Plat);

describe('shootSpecialLine (P_ShootSpecialLine)', () => {
  it('46 (GR): opens the tagged door and stays open; the switch lights and the line can be shot again', () => {
    const world = gunSwitch(46);
    shootSpecialLine(world, player(world), wall(world));
    expect(movers(world)).toEqual([expect.objectContaining({ sector: doorSector(world), type: 'open' })]);
    expect(wall(world).special).toBe(46);
    expect(wallTexture(world)).toBe('SW2BRN1');
    expect(world.buttonlist.filter((b) => b.btimer)).toEqual([expect.objectContaining({ line: wall(world), btexture: 'SW1BRN1' })]);
  });

  it('24 (G1): raises the tagged floor (`raiseFloor`); the switch flips for good and the special is spent', () => {
    const world = gunSwitch(24);
    shootSpecialLine(world, player(world), wall(world));
    expect(movers(world)).toEqual([expect.objectContaining({ sector: doorSector(world), type: 'raiseFloor' })]);
    expect(wall(world).special).toBe(0);
    expect(wallTexture(world)).toBe('SW2BRN1');
    expect(world.buttonlist.filter((b) => b.btimer)).toEqual([]);
  });

  it('47 (G1): raises the tagged floor to the next one up, taking the flat (`raiseToNearestAndChange`)', () => {
    const world = gunSwitch(47);
    world.level.sectors[DOOR_SECTOR.east]!.floorheight = toFixed(16); // a floor up to go to
    shootSpecialLine(world, player(world), wall(world));
    expect(movers(world)).toEqual([expect.objectContaining({ sector: doorSector(world), type: 'raiseToNearestAndChange' })]);
    expect(wall(world).special).toBe(0);
  });

  it('flips the switch even when nothing moves (vanilla checks no result): a G1 line with no tagged sector is spent', () => {
    const world = gunSwitch(24, 99);
    shootSpecialLine(world, player(world), wall(world));
    expect(movers(world)).toEqual([]);
    expect(wall(world).special).toBe(0);
    expect(wallTexture(world)).toBe('SW2BRN1');
  });

  it('a monster’s shot opens 46 only', () => {
    const opened = gunSwitch(46);
    shootSpecialLine(opened, zombie(opened), wall(opened));
    expect(movers(opened)).toHaveLength(1);

    for (const special of [24, 47]) {
      const world = gunSwitch(special);
      shootSpecialLine(world, zombie(world), wall(world));
      expect(movers(world)).toEqual([]);
      expect(wall(world).special).toBe(special);
      expect(wallTexture(world)).toBe('SW1BRN1');
    }
  });

  it('other specials ignore a shot: a use switch (103) or a door (1) does nothing', () => {
    for (const special of [103, 1]) {
      const world = gunSwitch(special);
      shootSpecialLine(world, player(world), wall(world));
      expect(movers(world)).toEqual([]);
      expect(wall(world).special).toBe(special);
      expect(wallTexture(world)).toBe('SW1BRN1');
    }
  });
});
