import { describe, expect, it } from '@jest/globals';
import { corridor } from '../../../test/helpers/rowMap';
import { sk_medium } from '../game/skill';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { A_BossDeath, A_KeenDie } from './bosses';
import { mobjinfo, mobjType, stateNum } from './info';
import { damageMobj } from './interaction';
import { Mobj } from './Mobj';
import { MF_SOLID } from './mobjFlags';
import { newPlayer } from './player';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';
import { VerticalDoor } from './specials/doors';
import { FloorMove } from './specials/floors';

const BOSSES = ['MT_FATSO', 'MT_BABY', 'MT_BRUISER', 'MT_CYBORG', 'MT_SPIDER'] as const;

/**
 * A row of six rooms called `map`: a wall 64 high tagged 666 (room 1), one
 * tagged 667 (room 3), and a live player in room 0. Every wall texture is 24
 * high.
 */
function arena(map: string): World {
  const level = corridor([{}, { floor: 64, tag: 666 }, {}, { floor: 0, tag: 667 }, {}, {}]);
  level.name = map;
  const world = newWorld(level, sk_medium, new Random());
  world.textureheight = () => toFixed(24);
  const mo = spawnMobj(world, toFixed(32), toFixed(64), ONFLOORZ, mobjinfo[mobjType('MT_PLAYER')]!);
  world.players[0] = newPlayer(mo);
  return world;
}
/** A monster in room 5; a dead one has no health left, as on its death frames. */
function monster(world: World, type: string, health = 0): Mobj {
  const mo = spawnMobj(world, toFixed(352), toFixed(64), ONFLOORZ, mobjinfo[mobjType(type)]!);
  mo.health = health;
  return mo;
}
/** What has started in the world: "666 lowerFloorToLowest", "exit", … or "-". */
function effect(world: World): string {
  if (world.exit) return `${world.exit} exit`;
  const moving = world.level.sectors.flatMap(({ tag, specialdata: s }) => (s instanceof FloorMove || s instanceof VerticalDoor ? [`${tag} ${s.type}`] : []));
  return moving.join(', ') || '-';
}

describe('A_BossDeath: what the last boss’s death does', () => {
  it('depends on the map and the monster (printed)', () => {
    const maps = ['MAP06', 'MAP07', 'MAP08', 'E1M7', 'E1M8', 'E2M8', 'E3M8', 'E4M6', 'E4M8', 'E5M8'];
    const rows = maps.flatMap((map) =>
      BOSSES.flatMap((type) => {
        const world = arena(map);
        A_BossDeath(monster(world, type));
        const what = effect(world);
        return what === '-' ? [] : [`${map.padEnd(5)}  ${type.padEnd(10)}  ${what}`];
      }),
    );
    console.log(['map    last of      what happens', ...rows].join('\n'));
    expect(rows).toEqual([
      'MAP07  MT_FATSO    666 lowerFloorToLowest',
      'MAP07  MT_BABY     667 raiseToTexture',
      'E1M8   MT_BRUISER  666 lowerFloorToLowest',
      'E2M8   MT_CYBORG   normal exit',
      'E3M8   MT_SPIDER   normal exit',
      'E4M6   MT_CYBORG   666 blazeOpen',
      'E4M8   MT_SPIDER   666 lowerFloorToLowest',
      // VANILLA QUIRK: an episode it doesn't know takes any of them.
      ...BOSSES.map((type) => `E5M8   ${type.padEnd(10)}  normal exit`),
    ]);
  });

  it('waits for the last one: a living brother stops it, a dead one or another type doesn’t', () => {
    const world = arena('MAP07');
    const first = monster(world, 'MT_FATSO');
    const second = monster(world, 'MT_FATSO', 600);
    monster(world, 'MT_BABY', 500);
    A_BossDeath(first);
    expect(effect(world)).toBe('-');
    second.health = -20;
    A_BossDeath(second);
    expect(effect(world)).toBe('666 lowerFloorToLowest');
  });

  it('does nothing if every player is dead', () => {
    const world = arena('E2M8');
    world.players[0]!.health = 0;
    A_BossDeath(monster(world, 'MT_CYBORG'));
    expect(effect(world)).toBe('-');
  });

  it('a mancubus shot dead gets there on its last frame, and the wall sinks to its neighbours’ floor', () => {
    const world = arena('MAP07');
    const mo = monster(world, 'MT_FATSO', 600);
    damageMobj(world, mo, 600);
    let tics = 0;
    while (mo.state !== stateNum('S_FATT_DIE10') && tics < 200) {
      expect(effect(world)).toBe('-');
      world.thinkers.run();
      tics++;
    }
    expect(effect(world)).toBe('666 lowerFloorToLowest');
    for (let i = 0; i < 70; i++) world.thinkers.run();
    expect(world.level.sectors[1]!.floorheight / FRACUNIT).toBe(0);
  });
});

describe('A_KeenDie', () => {
  it('opens the doors tagged 666 when the last one dies, on any map, and stops blocking the way', () => {
    const world = arena('MAP32');
    const first = monster(world, 'MT_KEEN');
    const second = monster(world, 'MT_KEEN', 100);
    first.flags |= MF_SOLID;
    A_KeenDie(first);
    expect([first.flags & MF_SOLID, effect(world)]).toEqual([0, '-']);
    second.health = 0;
    A_KeenDie(second);
    expect(effect(world)).toBe('666 open');
  });

  it('VANILLA QUIRK: doesn’t ask whether a player is alive', () => {
    const world = arena('MAP11');
    world.players[0]!.health = 0;
    A_KeenDie(monster(world, 'MT_KEEN'));
    expect(effect(world)).toBe('666 open');
  });
});
