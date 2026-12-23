import { describe, expect, it } from '@jest/globals';
import { lineDefsLump, mapLumps, sectorsLump, sideDefsLump, vertexesLump } from '../../../test/helpers/mapBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { FRACUNIT } from '../math/fixed';
import { BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP } from '../math/bbox';
import { Wad } from '../wad/Wad';
import { loadGeometry, loadLineDefs, loadSectors, loadSideDefs, loadVertexes } from './loadGeometry';
import { ML_BLOCKING, ML_TWOSIDED, SlopeType } from './types';

describe('loadVertexes (P_LoadVertexes)', () => {
  it('reads 4-byte records and converts map units to fixed point', () => {
    const lump = vertexesLump([
      { x: 0, y: 0 },
      { x: 64, y: -128 },
      { x: -32768, y: 32767 },
    ]);
    expect(lump.length).toBe(3 * 4);

    expect(loadVertexes(lump)).toEqual([
      { x: 0, y: 0 },
      { x: 64 * FRACUNIT, y: -128 * FRACUNIT },
      // The extremes of a signed 16-bit coordinate still fit in 16.16.
      { x: -32768 * FRACUNIT, y: 32767 * FRACUNIT },
    ]);
  });

  it('an empty lump is an empty list', () => {
    expect(loadVertexes(new Uint8Array(0))).toEqual([]);
  });

  it('VANILLA QUIRK: ignores stray bytes after the last whole record', () => {
    const lump = new Uint8Array([...vertexesLump([{ x: 1, y: 2 }]), 0xaa, 0xbb, 0xcc]);
    expect(loadVertexes(lump)).toEqual([{ x: 1 * FRACUNIT, y: 2 * FRACUNIT }]);
  });
});

describe('loadSectors (P_LoadSectors)', () => {
  it('reads 26-byte records: heights as fixed, flat names, light, special, tag', () => {
    const lump = sectorsLump([
      { floor: -24, ceiling: 128, floorpic: 'NUKAGE1', ceilingpic: 'F_SKY1', light: 255, special: 7, tag: 3 },
      // A full 8-character flat name has no \0 terminator on disk.
      { floor: 0, ceiling: 72, floorpic: 'FLOOR0_1', ceilingpic: 'CEIL1_1', light: 96 },
    ]);
    expect(lump.length).toBe(2 * 26);

    expect(loadSectors(lump)).toEqual([
      {
        floorheight: -24 * FRACUNIT,
        ceilingheight: 128 * FRACUNIT,
        floorpic: 'NUKAGE1',
        ceilingpic: 'F_SKY1',
        lightlevel: 255,
        special: 7,
        tag: 3,
        thinglist: null,
        lines: [],
        blockbox: [-1, 0, 0, -1],
        specialdata: null,
        soundtarget: null,
        soundtraversed: 0,
        soundorg: { x: 0, y: 0 },
        validcount: 0,
      },
      {
        floorheight: 0,
        ceilingheight: 72 * FRACUNIT,
        floorpic: 'FLOOR0_1',
        ceilingpic: 'CEIL1_1',
        lightlevel: 96,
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
      },
    ]);
  });
});

describe('loadSideDefs (P_LoadSideDefs)', () => {
  const sectors = loadSectors(sectorsLump([{ floor: 0, ceiling: 128 }, { floor: 16, ceiling: 96 }]));

  it('reads 30-byte records: offsets as fixed, three texture names, sector', () => {
    const lump = sideDefsLump([
      { textureoffset: 8, rowoffset: -4, top: 'STARTAN3', bottom: 'STEP1', mid: '-', sector: 1 },
      { mid: 'BROWN1', sector: 0 },
    ]);
    expect(lump.length).toBe(2 * 30);

    const sides = loadSideDefs(lump, sectors);
    expect(sides).toEqual([
      {
        textureoffset: 8 * FRACUNIT,
        rowoffset: -4 * FRACUNIT,
        toptexture: 'STARTAN3',
        bottomtexture: 'STEP1',
        midtexture: '-',
        sector: sectors[1],
      },
      {
        textureoffset: 0,
        rowoffset: 0,
        toptexture: '-',
        bottomtexture: '-',
        midtexture: 'BROWN1',
        sector: sectors[0],
      },
    ]);
  });

  it('links each side to the sector object itself, not a copy', () => {
    const [side] = loadSideDefs(sideDefsLump([{ sector: 1 }]), sectors);
    expect(side!.sector).toBe(sectors[1]);
  });

  it('fails loudly on a sector number that does not exist', () => {
    const lump = sideDefsLump([{ sector: 0 }, { sector: 2 }]);
    expect(() => loadSideDefs(lump, sectors)).toThrow('sidedef 1: sector 2 does not exist (map has 2 sectors)');
  });
});

describe('loadLineDefs (P_LoadLineDefs)', () => {
  //  v3 (0,64) ---- v2 (64,64)
  //   |                |
  //  v0 (0,0)  ---- v1 (64,0)
  const vertexes = loadVertexes(
    vertexesLump([
      { x: 0, y: 0 },
      { x: 64, y: 0 },
      { x: 64, y: 64 },
      { x: 0, y: 64 },
    ]),
  );
  const sectors = loadSectors(sectorsLump([{ floor: 0, ceiling: 128 }, { floor: 24, ceiling: 128 }]));
  const sides = loadSideDefs(sideDefsLump([{ sector: 0 }, { sector: 1 }]), sectors);

  it('reads 14-byte records and links vertexes and sectors', () => {
    const lump = lineDefsLump([
      { v1: 0, v2: 1, flags: ML_BLOCKING, special: 1, tag: 7, right: 0 },
      { v1: 1, v2: 2, flags: ML_TWOSIDED, right: 0, left: 1 },
    ]);
    expect(lump.length).toBe(2 * 14);

    const [solid, twoSided] = loadLineDefs(lump, vertexes, sides);

    expect(solid!.v1).toBe(vertexes[0]);
    expect(solid!.v2).toBe(vertexes[1]);
    expect([solid!.flags, solid!.special, solid!.tag]).toEqual([ML_BLOCKING, 1, 7]);
    // 0xFFFF on disk is -1 as a signed short: no back side.
    expect(solid!.sidenum).toEqual([0, -1]);
    expect(solid!.frontsector).toBe(sectors[0]);
    expect(solid!.backsector).toBeNull();

    expect(twoSided!.sidenum).toEqual([0, 1]);
    expect(twoSided!.frontsector).toBe(sectors[0]);
    expect(twoSided!.backsector).toBe(sectors[1]);
  });

  it('precomputes dx, dy and slopetype', () => {
    const lines = loadLineDefs(
      lineDefsLump([
        { v1: 0, v2: 1, right: 0 }, // →  dx 64, dy 0
        { v1: 1, v2: 2, right: 0 }, // ↑  dx 0, dy 64
        { v1: 0, v2: 2, right: 0 }, // ↗  rising
        { v1: 2, v2: 0, right: 0 }, // ↙  the same diagonal backwards: still rising
        { v1: 1, v2: 3, right: 0 }, // ↖  falling
      ]),
      vertexes,
      sides,
    );
    const F = FRACUNIT;
    expect(lines.map(({ dx, dy }) => [dx / F, dy / F])).toEqual([
      [64, 0],
      [0, 64],
      [64, 64],
      [-64, -64],
      [-64, 64],
    ]);
    expect(lines.map((l) => l.slopetype)).toEqual([
      SlopeType.HORIZONTAL,
      SlopeType.VERTICAL,
      SlopeType.POSITIVE,
      SlopeType.POSITIVE,
      SlopeType.NEGATIVE,
    ]);
  });

  it('precomputes the bounding box whichever way the line runs', () => {
    const [forwards, backwards] = loadLineDefs(
      lineDefsLump([
        { v1: 1, v2: 3, right: 0 },
        { v1: 3, v2: 1, right: 0 },
      ]),
      vertexes,
      sides,
    );
    const box: number[] = [];
    box[BOXTOP] = 64 * FRACUNIT;
    box[BOXBOTTOM] = 0;
    box[BOXLEFT] = 0;
    box[BOXRIGHT] = 64 * FRACUNIT;
    expect(forwards!.bbox).toEqual(box);
    expect(backwards!.bbox).toEqual(box);
  });

  it('fails loudly on a vertex or side number that does not exist', () => {
    expect(() => loadLineDefs(lineDefsLump([{ v1: 0, v2: 4, right: 0 }]), vertexes, sides)).toThrow(
      'linedef 0: vertex 4 does not exist (map has 4 vertexes)',
    );
    expect(() => loadLineDefs(lineDefsLump([{ v1: 0, v2: 1, right: 0, left: 2 }]), vertexes, sides)).toThrow(
      'linedef 0: sidedef 2 does not exist (map has 2 sidedefs)',
    );
  });

  it('fails loudly on a line with no front side', () => {
    expect(() => loadLineDefs(lineDefsLump([{ v1: 0, v2: 1, right: -1, left: 0 }]), vertexes, sides)).toThrow(
      'linedef 0: has no front (right) side',
    );
  });
});

describe('loadGeometry (the start of P_SetupLevel)', () => {
  it('loads a one-room map exactly: 4 vertexes, 4 lines, 4 sides, 1 sector', () => {
    //  v3 ─── line 2 ──→ v2
    //   ↑                 │
    // line 3   sector 0  line 1      The lines go round clockwise, so
    //   │                 ↓          the room is on each line's right
    //  v0 ←── line 0 ─── v1          (its front side).
    const wad = Wad.fromBuffer(
      buildWad(
        mapLumps('MAP01', {
          vertexes: [
            { x: 0, y: 0 },
            { x: 256, y: 0 },
            { x: 256, y: 256 },
            { x: 0, y: 256 },
          ],
          linedefs: [
            { v1: 1, v2: 0, flags: ML_BLOCKING, right: 0 },
            { v1: 2, v2: 1, flags: ML_BLOCKING, right: 1 },
            { v1: 3, v2: 2, flags: ML_BLOCKING, right: 2 },
            { v1: 0, v2: 3, flags: ML_BLOCKING, right: 3 },
          ],
          sidedefs: [0, 1, 2, 3].map(() => ({ mid: 'STARTAN3', sector: 0 })),
          sectors: [{ floor: 0, ceiling: 128, light: 192 }],
        }),
      ),
    );

    const map = loadGeometry(wad, 'map01');
    expect([map.vertexes.length, map.lines.length, map.sides.length, map.sectors.length]).toEqual([4, 4, 4, 1]);

    const room = map.sectors[0]!;
    expect(room).toEqual({
      floorheight: 0,
      ceilingheight: 128 * FRACUNIT,
      floorpic: 'FLOOR4_8',
      ceilingpic: 'CEIL3_5',
      lightlevel: 192,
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
    for (const [i, line] of map.lines.entries()) {
      expect(line.sidenum).toEqual([i, -1]);
      expect(line.frontsector).toBe(room);
      expect(line.backsector).toBeNull();
      expect(map.sides[i]!.sector).toBe(room);
    }
    expect(map.lines.map((l) => l.slopetype)).toEqual([
      SlopeType.HORIZONTAL,
      SlopeType.VERTICAL,
      SlopeType.HORIZONTAL,
      SlopeType.VERTICAL,
    ]);
    expect(map.lines.map(({ dx, dy }) => [dx / FRACUNIT, dy / FRACUNIT])).toEqual([
      [-256, 0],
      [0, -256],
      [256, 0],
      [0, 256],
    ]);
  });

  it('links a two-sided line to the sectors on both sides', () => {
    //  v5 ──── v4 ──── v3
    //   │       ↑       │      sector 0: floor 0 (left half)
    //   │  s0   ┆  s1   │      sector 1: floor 24 (a raised platform)
    //   │       ┆       │      line 6 (dotted) runs up the middle, v1 → v4,
    //  v0 ──── v1 ──── v2      so s1 is on its right (front), s0 on its left.
    const wad = Wad.fromBuffer(
      buildWad(
        mapLumps('E1M1', {
          vertexes: [
            { x: 0, y: 0 },
            { x: 128, y: 0 },
            { x: 256, y: 0 },
            { x: 256, y: 128 },
            { x: 128, y: 128 },
            { x: 0, y: 128 },
          ],
          linedefs: [
            { v1: 1, v2: 0, right: 0, flags: ML_BLOCKING },
            { v1: 2, v2: 1, right: 1, flags: ML_BLOCKING },
            { v1: 3, v2: 2, right: 2, flags: ML_BLOCKING },
            { v1: 4, v2: 3, right: 3, flags: ML_BLOCKING },
            { v1: 5, v2: 4, right: 4, flags: ML_BLOCKING },
            { v1: 0, v2: 5, right: 5, flags: ML_BLOCKING },
            { v1: 1, v2: 4, right: 6, left: 7, flags: ML_TWOSIDED },
          ],
          sidedefs: [
            { sector: 0, mid: 'STARTAN3' },
            { sector: 1, mid: 'STARTAN3' },
            { sector: 1, mid: 'STARTAN3' },
            { sector: 1, mid: 'STARTAN3' },
            { sector: 0, mid: 'STARTAN3' },
            { sector: 0, mid: 'STARTAN3' },
            { sector: 1 }, // the divider's front faces the platform…
            { sector: 0, bottom: 'STEP1' }, // …its back faces the low half, so it shows a step
          ],
          sectors: [
            { floor: 0, ceiling: 128 },
            { floor: 24, ceiling: 128 },
          ],
        }),
      ),
    );

    const { lines, sectors } = loadGeometry(wad, 'E1M1');
    const divider = lines[6]!;
    expect(divider.flags & ML_TWOSIDED).toBe(ML_TWOSIDED);
    expect(divider.frontsector).toBe(sectors[1]);
    expect(divider.backsector).toBe(sectors[0]);
    // The step height the player sees on this line: back floor up to front floor.
    expect((divider.frontsector.floorheight - divider.backsector!.floorheight) / FRACUNIT).toBe(24);
    expect(lines.filter((l) => l.backsector !== null)).toEqual([divider]);
  });

  it('reports a missing map by name', () => {
    const wad = Wad.fromBuffer(buildWad(mapLumps('MAP01', {})));
    expect(() => loadGeometry(wad, 'MAP02')).toThrow('map "MAP02" not found');
  });
});
