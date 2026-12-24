import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { type MapLineDefSpec, mapLumps, type MapSectorSpec, type MapSideDefSpec } from '../../../test/helpers/mapBuilder';
import { rowBoundary, rowBsp, rowMap } from '../../../test/helpers/rowMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { ML_BLOCKING, ML_TWOSIDED } from '../../core/map/types';
import { loadLevel } from '../../core/map/Level';
import { FRACUNIT } from '../../core/math';
import { Wad } from '../../core/wad';
import { Mobj } from '../../core/sim';
import { setThingPosition, tryMove, unsetThingPosition } from '../../core/sim/map';
import { MF_SOLID, MF_SPECIAL } from '../../core/sim/mobjFlags';
import { emptyTicCmd } from '../../core/game';
import { HeadlessGame } from '../HeadlessGame';
import { castRay, type Ray, roomInView } from './room';

/** What a room is, where it isn't a plain lit one 256 high. */
type Room = Partial<MapSectorSpec>;
interface Setup {
  /** Pictures on the wall between room i and i + 1, seen from the west. */
  faces?: Record<number, Partial<MapSideDefSpec>>;
  lines?: Record<number, Partial<MapLineDefSpec>>;
  bearing?: number;
  extralight?: number;
}

/** A ray east down a row of 64-wide rooms, from 32 into the first, eyes 41 up. */
function ray(rooms: Room[], { faces = {}, lines = {}, bearing = 0, extralight = 0 }: Setup = {}): Ray {
  const spec = rowMap(
    rooms.map((room) => ({ floor: 0, ceiling: 256, light: 255, ...room })),
    Object.fromEntries(Object.entries(lines).map(([i, line]) => [rowBoundary(rooms.length, Number(i)), line])),
  );
  const faceOf = new Map(Object.entries(faces).map(([i, face]) => [spec.linedefs![rowBoundary(rooms.length, Number(i))]!.right, face]));
  const sidedefs = spec.sidedefs!.map((side, i) => ({ ...side, ...faceOf.get(i) }));
  const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', rowBsp({ ...spec, sidedefs }, rooms.length)))), 'MAP01');
  const sector = level.sectors[0]!;
  const mo = { x: 32 * FRACUNIT, y: 64 * FRACUNIT, angle: 0, subsector: { sector } };
  return castRay(level, { mo, viewz: sector.floorheight + 41 * FRACUNIT, extralight, fixedcolormap: 0 }, bearing);
}
/** Its story, distances to the nearest unit. */
const story = (r: Ray) => ({
  passed: r.passed.map(({ at, up, drop, floor }) => ({ at: Math.round(at), up, ...(drop && { drop }), ...(floor !== undefined && { floor }) })),
  end: { kind: r.end.kind, at: Math.round(r.end.at), ...(r.end.height !== null && { height: r.end.height }) },
});

describe('castRay: what each line means', () => {
  it('a wall, and how far', () => {
    expect(story(ray([{}, {}, {}]))).toEqual({ passed: [], end: { kind: 'wall', at: 160 } });
    // 30 degrees round, the north wall (64 away) is 128 along the ray.
    expect(story(ray([{}, {}, {}], { bearing: 30 })).end).toEqual({ kind: 'wall', at: 128 });
  });

  it('a step of 24 can be climbed; 25 is a ledge, and stops you', () => {
    expect(story(ray([{}, {}, { floor: 24 }]))).toEqual({ passed: [{ at: 96, up: 24 }], end: { kind: 'wall', at: 160 } });
    expect(story(ray([{}, {}, { floor: 25 }]))).toEqual({ passed: [], end: { kind: 'ledge', at: 96, height: 25 } });
  });

  it('a drop: you can go down it, and more than 24 is one way', () => {
    expect(story(ray([{}, {}, { floor: -16 }, { floor: -16 }])).passed).toEqual([{ at: 96, up: -16 }]);
    expect(story(ray([{}, {}, ...Array<Room>(6).fill({ floor: -64 })])).passed).toEqual([{ at: 96, up: -64, drop: true }]);
  });

  it('a gap has to be 56 high', () => {
    expect(story(ray([{}, {}, { ceiling: 56 }])).end.kind).toBe('wall');
    expect(story(ray([{}, {}, { ceiling: 55 }]))).toEqual({ passed: [], end: { kind: 'low', at: 96, height: 55 } });
  });

  it('a shut door is a door only if it looks like one', () => {
    const shut = [{}, {}, { ceiling: 0 }, {}];
    expect(story(ray(shut, { faces: { 1: { top: 'BIGDOOR1' } }, lines: { 1: { special: 1 } } })).end).toEqual({ kind: 'door', at: 96 });
    expect(story(ray(shut, { faces: { 1: { top: 'STONE2' } }, lines: { 1: { special: 1 } } })).end).toEqual({ kind: 'wall', at: 96 });
  });

  it('bars let you see, but not through', () => {
    const lines = { 1: { flags: ML_BLOCKING | ML_TWOSIDED } };
    expect(story(ray([{}, {}, {}], { faces: { 1: { mid: 'MIDGRATE' } }, lines })).end).toEqual({ kind: 'bars', at: 96 });
    // With nothing drawn there, a player couldn't tell.
    expect(story(ray([{}, {}, {}], { lines })).end).toEqual({ kind: 'wall', at: 160 });
  });

  it('floors by looks, when they change', () => {
    expect(story(ray([{}, {}, { floorpic: 'NUKAGE1', floor: -8 }, {}])).passed).toEqual([
      { at: 96, up: -8, floor: 'green liquid' },
      { at: 160, up: 8, floor: null },
    ]);
  });
});

describe('castRay: only what can be seen', () => {
  it('a wall too tall to see over is a wall, not a ledge with a height', () => {
    expect(story(ray([{}, {}, { floor: 200 }])).end).toEqual({ kind: 'wall', at: 96 });
  });

  it('a pit you can’t see the bottom of has no depth', () => {
    expect(story(ray([{}, {}, { floor: -500 }]))).toEqual({ passed: [{ at: 96, up: null, drop: true }], end: { kind: 'wall', at: 160 } });
  });

  it('the far side of such a pit doesn’t give its depth away', () => {
    const { passed, end } = story(ray([{}, {}, { floor: -500 }, {}]));
    expect(passed).toEqual([{ at: 96, up: null, drop: true }]);
    expect(end).toEqual({ kind: 'ledge', at: 160 });
  });

  it('nothing in the dark, and not how big the dark is', () => {
    const dark = (n: number) => story(ray([{}, {}, ...Array<Room>(n).fill({ light: 0 })])).end;
    expect(dark(1)).toEqual({ kind: 'dark', at: 96 });
    expect(dark(3)).toEqual(dark(1));
    expect(story(ray([{}, { light: 0 }, {}])).end).toEqual({ kind: 'wall', at: 160 }); // light at the far end
  });

  it('a muzzle flash shows a little more', () => {
    const rooms = [{ light: 96 }, ...Array<Room>(7).fill({ light: 96 })];
    expect(ray(rooms).end.kind).toBe('dark');
    expect(ray(rooms, { extralight: 2 }).end.kind).toBe('wall');
  });

  it('gives up at the end of its range', () => {
    expect(story(ray(Array<Room>(40).fill({}))).end).toEqual({ kind: 'far', at: 2048 });
  });
});

describeIfWad('freedoom2.wad', 'what it says against the game’s own movement', (wadPath) => {
  const wad = new Uint8Array(readFileSync(wadPath)).buffer;
  /** A wall at a glancing angle is touched this much before the ray meets it. */
  const GRAZE = 12;

  it.each(['MAP01', 'MAP02', 'MAP07', 'MAP14', 'MAP20'])('%s: a player gets as far as each ray says, and no further', (map) => {
    const headless = new HeadlessGame({ wad, map, nomonsters: true });
    const { game } = headless;
    const { level, player, world } = game;
    const { mo } = player!;
    // Only the room: nothing to bump into or pick up, no lines that do things, and a player as thin as a ray.
    for (const thing of world!.thinkers) if (thing instanceof Mobj && thing !== mo) thing.flags &= ~(MF_SOLID | MF_SPECIAL);
    for (const line of level!.lines) line.special = 0;

    let short = 0;
    let checked = 0;
    for (let look = 0; look < 8; look++) {
      const { x, y, z, floorz, ceilingz, radius } = mo;
      for (const { bearing, end } of roomInView(game)!.rays) {
        const angle = (mo.angle / 2 ** 32) * 2 * Math.PI + (bearing * Math.PI) / 180;
        /** How far a player this many units across gets. Strides are half that, or they could hop over a line without touching it. */
        const walk = (width: number): number => {
          mo.radius = (width / 2) * FRACUNIT;
          const at = (from: number, d: number): number => (from + d * FRACUNIT) | 0;
          let walked = 0;
          while (walked < end.at + 50 && tryMove(level!, mo, at(x, Math.cos(angle) * (walked + width / 2)), at(y, Math.sin(angle) * (walked + width / 2)))) {
            walked += width / 2;
            mo.z = mo.floorz;
          }
          unsetThingPosition(level!, mo);
          Object.assign(mo, { x, y, z, floorz, ceilingz, radius });
          setThingPosition(level!, mo);
          return walked;
        };
        let walked = walk(2);
        if (walked < end.at - GRAZE) walked = walk(0.25); // it may only have clipped a corner
        checked++;
        const says = `${map} look ${look} bearing ${bearing.toFixed(0)}: ${end.kind} at ${end.at.toFixed(0)}, walked ${walked}`;
        const solid = ['wall', 'door', 'switch', 'bars', 'ledge', 'low'].includes(end.kind);
        if (solid && walked > end.at + 2) throw new Error(`further: ${says}`);
        if (walked < end.at - GRAZE) short++;
      }
      for (let i = 0; i < 12; i++) headless.tick({ ...emptyTicCmd(), forwardmove: 50, angleturn: 800 });
    }
    // What's left skims a corner by less than the thin player's width.
    expect(short / checked).toBeLessThan(0.01);
  });
});

describeIfWad('freedoom2.wad', 'a ray exactly through the corner where two walls meet', (wadPath) => {
  it('isn’t let out through it, to meet some other wall from behind', () => {
    const { game } = new HeadlessGame({ wad: new Uint8Array(readFileSync(wadPath)).buffer, map: 'MAP24' });
    const { level, player } = game;
    // Where an agent once stood, and got an error for a view.
    unsetThingPosition(level!, player!.mo);
    Object.assign(player!.mo, { x: 8928477, y: 4767589, z: 0, angle: 4176609280 });
    setThingPosition(level!, player!.mo);
    player!.viewz = 41 * FRACUNIT;
    // They had opened the door in front of it.
    for (const sector of level!.sectors) if (sector.ceilingheight === sector.floorheight) sector.ceilingheight += 128 * FRACUNIT;
    const { rays } = roomInView(game)!;
    // The wall on its left ends at the corner, 88 away. Just past it, you see the far side of the room.
    expect(story(rays[10]!).end).toEqual({ kind: 'wall', at: 658 });
    expect(rays[10]!.bearing).toBeCloseTo(14.67);
  });
});
