import { describe, expect, it } from '@jest/globals';
import { Wad } from '../src/core/wad';
import { mapLumps as realMapLumps } from '../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../test/helpers/twoRoomMap';
import { buildWad, type LumpSpec } from '../test/helpers/wadBuilder';
import { hexdump, wadInfo } from './wad-info';

const MAP_LUMP_NAMES = [
  'THINGS', 'LINEDEFS', 'SIDEDEFS', 'VERTEXES', 'SEGS',
  'SSECTORS', 'NODES', 'SECTORS', 'REJECT', 'BLOCKMAP',
];

const mapLumps = (marker: string): LumpSpec[] => [
  { name: marker },
  ...MAP_LUMP_NAMES.map((name, i) => ({ name, data: new Array<number>(i + 1).fill(0) })),
];

// 0 PLAYPAL · 1–11 MAP01 · 12–22 MAP02 · 23 S_START · 24 TROOA1 · 25 S_END ·
// 26 F_START · 27 F1_START · 28 FLOOR1 · 29 F1_END · 30 F_END
const wad = Wad.fromBuffer(
  buildWad(
    [
      { name: 'PLAYPAL', data: Array.from({ length: 20 }, (_, i) => i) },
      ...mapLumps('MAP01'),
      ...mapLumps('MAP02'),
      { name: 'S_START' },
      { name: 'TROOA1', data: [0x41, 0x42] },
      { name: 'S_END' },
      { name: 'F_START' },
      { name: 'F1_START' },
      { name: 'FLOOR1', data: new Array<number>(4096).fill(7) },
      { name: 'F1_END' },
      { name: 'F_END' },
    ],
    { type: 'IWAD' },
  ),
);

describe('hexdump', () => {
  it('prints offset, 16 hex bytes and printable ASCII per row', () => {
    const bytes = Uint8Array.from([...'Hello, WAD!', '\0', '\n'].map((c) => c.charCodeAt(0)));
    expect(hexdump(bytes)).toBe(
      '00000000  48 65 6c 6c 6f 2c 20 57  41 44 21 00 0a           |Hello, WAD!..|',
    );
  });

  it('wraps every 16 bytes and stops at the limit', () => {
    const bytes = Uint8Array.from({ length: 40 }, (_, i) => i + 0x30);
    expect(hexdump(bytes, 32).split('\n')).toEqual([
      '00000000  30 31 32 33 34 35 36 37  38 39 3a 3b 3c 3d 3e 3f  |0123456789:;<=>?|',
      '00000010  40 41 42 43 44 45 46 47  48 49 4a 4b 4c 4d 4e 4f  |@ABCDEFGHIJKLMNO|',
      '… 8 more bytes',
    ]);
  });

  it('says so for an empty lump', () => {
    expect(hexdump(new Uint8Array(0))).toBe('(0 bytes: a marker lump)');
  });
});

describe('wadInfo: summary', () => {
  const out = wadInfo(wad, 'test.wad');

  it('shows the header', () => {
    expect(out).toContain('test.wad');
    expect(out).toMatch(/type\s+IWAD/);
    expect(out).toMatch(/lumps\s+31/);
  });

  it('lists the maps', () => {
    expect(out).toContain('maps (2)');
    expect(out).toContain('MAP01 MAP02');
  });

  it('counts each namespace, noting sub-markers and missing ones', () => {
    expect(out).toMatch(/sprites\s+S_START…S_END\s+1 lumps/);
    expect(out).toMatch(/flats\s+F_START…F_END\s+3 lumps \(2 sub-markers\)/);
    expect(out).toMatch(/patches\s+P_START…P_END\s+not present/);
  });
});

describe('wadInfo: map', () => {
  it("lists a map's lumps with their ML_ offset, lump number and size", () => {
    const out = wadInfo(wad, 'test.wad', 'map02');
    expect(out).toContain('MAP02: marker at lump 12');
    expect(out).toMatch(/ 1\s+13\s+THINGS\s+1 bytes/);
    expect(out).toMatch(/10\s+22\s+BLOCKMAP\s+10 bytes/);
  });
});

describe('wadInfo: level summary', () => {
  const out = wadInfo(Wad.fromBuffer(buildWad(realMapLumps('MAP01', TWO_ROOM_MAP))), 'test.wad', 'MAP01');

  it('counts every structure', () => {
    expect(out).toContain('vertexes 6 · lines 7 · sides 8 · sectors 2');
    expect(out).toContain('segs 8 · subsectors 2 · nodes 1 · things 2');
  });

  it('describes the root node: partition, then each child with its box', () => {
    expect(out).toContain('root node 0 (the last of 1)');
    expect(out).toContain('partition (128,0) heading (0,128)');
    expect(out).toContain('right: subsector 0  box x 128..256, y 0..128');
    expect(out).toContain('left:  subsector 1  box x 0..128, y 0..128');
  });

  it('shows the player 1 start', () => {
    expect(out).toContain('player 1 start: (64,64) facing 90° (north)');
  });

  it("prints the loader's error for a map that won't load", () => {
    // The junk lumps of the shared test WAD: SSECTORS has a subsector with 0 segs.
    expect(wadInfo(wad, 'test.wad', 'MAP01')).toContain('level: could not load (Map: subsector 0: has no segs)');
  });
});

describe('wadInfo: lump', () => {
  it('shows where the lump is, its namespace and a hexdump', () => {
    const out = wadInfo(wad, 'test.wad', 'trooa1');
    expect(out).toContain('TROOA1: lump 24 of 31 · 2 bytes at offset');
    expect(out).toContain('namespace: sprites');
    expect(out).toContain('00000000  41 42');
  });

  it('says when a lump is in no namespace', () => {
    expect(wadInfo(wad, 'test.wad', 'PLAYPAL')).toContain('namespace: none');
  });

  it('throws for an unknown lump', () => {
    expect(() => wadInfo(wad, 'test.wad', 'NOPE')).toThrow('Wad: lump "NOPE" not found');
  });
});
