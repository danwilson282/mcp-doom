import { describe, expect, it } from '@jest/globals';
import { buildWad, type LumpSpec } from '../../../test/helpers/wadBuilder';
import { getMapLumps, isMapName, listMaps, lumpsBetween } from './namespaces';
import { Wad } from './Wad';

/** The ten lumps that follow a map marker, in the order P_SetupLevel expects. */
const MAP_LUMP_NAMES = [
  'THINGS', 'LINEDEFS', 'SIDEDEFS', 'VERTEXES', 'SEGS',
  'SSECTORS', 'NODES', 'SECTORS', 'REJECT', 'BLOCKMAP',
];

/** A map marker plus its ten lumps. Each lump's single byte is its ML_ number. */
function mapLumps(marker: string): LumpSpec[] {
  return [{ name: marker }, ...MAP_LUMP_NAMES.map((name, i) => ({ name, data: [i + 1] }))];
}

const wadOf = (lumps: LumpSpec[]) => Wad.fromBuffer(buildWad(lumps));

describe('isMapName', () => {
  it.each(['E1M1', 'E4M9', 'MAP01', 'MAP32', 'MAP99'])('accepts %s', (name) => {
    expect(isMapName(name)).toBe(true);
  });

  it.each(['E0M1', 'E1M0', 'MAP1', 'MAP001', 'MAPXX', 'map01', 'THINGS', 'E1M10'])(
    'rejects %s',
    (name) => {
      expect(isMapName(name)).toBe(false);
    },
  );
});

describe('listMaps', () => {
  it('lists map markers in directory order', () => {
    const wad = wadOf([
      { name: 'PLAYPAL', data: [0] },
      ...mapLumps('MAP02'),
      ...mapLumps('E1M1'),
      { name: 'F_START' },
      { name: 'F_END' },
    ]);
    expect(listMaps(wad)).toEqual(['MAP02', 'E1M1']);
  });

  it('ignores a map-shaped name that is not followed by THINGS', () => {
    // e.g. a music or graphic lump that happens to be called MAP05.
    const wad = wadOf([{ name: 'MAP05', data: [1, 2, 3] }, { name: 'PLAYPAL', data: [0] }]);
    expect(listMaps(wad)).toEqual([]);
  });

  it('lists a map once even if a PWAD-style duplicate overrides it', () => {
    const wad = wadOf([...mapLumps('MAP01'), ...mapLumps('MAP01')]);
    expect(listMaps(wad)).toEqual(['MAP01']);
  });
});

describe('getMapLumps', () => {
  it('finds the ten lumps after the marker by offset, in ML_ order', () => {
    const wad = wadOf([{ name: 'PLAYPAL', data: [0] }, ...mapLumps('MAP01'), ...mapLumps('MAP02')]);
    const map = getMapLumps(wad, 'map02'); // case-insensitive, like any lookup

    expect(map.name).toBe('MAP02');
    expect(map.marker).toBe(12); // PLAYPAL + MAP01's 11 lumps
    expect(Object.keys(map.lumps)).toEqual(MAP_LUMP_NAMES);
    expect(map.lumps.THINGS).toBe(13);
    expect(map.lumps.BLOCKMAP).toBe(22);
    // Each synthetic lump's byte is its ML_ number, so this proves the offsets.
    expect([...wad.lumpData(map.lumps.VERTEXES)]).toEqual([4]);
  });

  it('uses the last copy of a map when a PWAD-style duplicate overrides it', () => {
    const wad = wadOf([...mapLumps('MAP01'), ...mapLumps('MAP01')]);
    expect(getMapLumps(wad, 'MAP01').marker).toBe(11);
  });

  it('throws if the map is not in the WAD', () => {
    expect(() => getMapLumps(wadOf(mapLumps('MAP01')), 'MAP07')).toThrow(
      'Wad: map "MAP07" not found',
    );
  });

  it('throws if the lumps after the marker are not in ML_ order', () => {
    const lumps = mapLumps('E1M1');
    [lumps[3], lumps[4]] = [lumps[4]!, lumps[3]!]; // swap SIDEDEFS and VERTEXES
    expect(() => getMapLumps(wadOf(lumps), 'E1M1')).toThrow(
      'Wad: map "E1M1": lump 3 after the marker should be SIDEDEFS but is VERTEXES',
    );
  });

  it('throws if the WAD ends before the map is complete', () => {
    const lumps = mapLumps('E1M1').slice(0, 9); // no REJECT or BLOCKMAP
    expect(() => getMapLumps(wadOf(lumps), 'E1M1')).toThrow(
      'lump 9 after the marker should be REJECT but is missing',
    );
  });
});

describe('lumpsBetween', () => {
  const names = (wad: Wad, indices: number[]) => indices.map((i) => wad.lumps[i]!.name);

  it('returns the lump numbers strictly between the two markers', () => {
    const wad = wadOf([
      { name: 'PLAYPAL', data: [0] },
      { name: 'F_START' },
      { name: 'FLOOR1', data: [1] },
      { name: 'FLOOR2', data: [2] },
      { name: 'F_END' },
      { name: 'ENDOOM', data: [0] },
    ]);
    expect(lumpsBetween(wad, 'F_START', 'F_END')).toEqual([2, 3]);
  });

  it('keeps nested sub-markers, as R_InitFlats does', () => {
    const wad = wadOf([
      { name: 'F_START' },
      { name: 'F1_START' },
      { name: 'FLOOR1', data: [1] },
      { name: 'F1_END' },
      { name: 'F_END' },
    ]);
    expect(names(wad, lumpsBetween(wad, 'f_start', 'f_end'))).toEqual(['F1_START', 'FLOOR1', 'F1_END']);
  });

  it('is empty for markers with nothing between them', () => {
    const wad = wadOf([{ name: 'S_START' }, { name: 'S_END' }]);
    expect(lumpsBetween(wad, 'S_START', 'S_END')).toEqual([]);
  });

  it("uses the last copy of each marker, so a PWAD's range hides the IWAD's", () => {
    const wad = wadOf([
      { name: 'F_START' }, // the "IWAD" flats
      { name: 'FLOOR1', data: [1] },
      { name: 'F_END' },
      { name: 'F_START' }, // a "PWAD" loaded on top, with one new flat
      { name: 'MYFLAT', data: [9] },
      { name: 'F_END' },
    ]);
    expect(names(wad, lumpsBetween(wad, 'F_START', 'F_END'))).toEqual(['MYFLAT']);
  });

  it('throws if either marker is missing', () => {
    const wad = wadOf([{ name: 'F_START' }]);
    expect(() => lumpsBetween(wad, 'F_START', 'F_END')).toThrow('Wad: marker "F_END" not found');
    expect(() => lumpsBetween(wad, 'S_START', 'F_START')).toThrow('Wad: marker "S_START" not found');
  });

  it('throws if the end marker comes before the start marker', () => {
    const wad = wadOf([{ name: 'F_END' }, { name: 'F_START' }]);
    expect(() => lumpsBetween(wad, 'F_START', 'F_END')).toThrow(
      'Wad: marker "F_END" (lump 0) comes before "F_START" (lump 1)',
    );
  });
});
