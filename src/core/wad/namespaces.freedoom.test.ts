import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { getMapLumps, listMaps, lumpsBetween, MAP_LUMP_ORDER } from './namespaces';
import { Wad } from './Wad';

describeIfWad('freedoom2.wad', 'namespaces on freedoom2.wad', (wadPath) => {
  // Copy into a fresh ArrayBuffer: a Node Buffer may be a window on a pooled one.
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it('has the 32 Doom 2 style maps, MAP01 to MAP32', () => {
    const expected = Array.from({ length: 32 }, (_, i) => `MAP${String(i + 1).padStart(2, '0')}`);
    expect(listMaps(wad)).toEqual(expected);
  });

  it('every map has its ten lumps in ML_ order', () => {
    for (const name of listMaps(wad)) {
      const map = getMapLumps(wad, name);
      MAP_LUMP_ORDER.forEach((lump, i) => expect(map.lumps[lump]).toBe(map.marker + i + 1));
    }
  });

  it('has sprite, patch and flat namespaces', () => {
    const sprites = lumpsBetween(wad, 'S_START', 'S_END');
    const flats = lumpsBetween(wad, 'F_START', 'F_END');
    expect(sprites.length).toBeGreaterThan(1000);
    expect(lumpsBetween(wad, 'P_START', 'P_END').length).toBeGreaterThan(1000);
    // Every flat is a raw 64×64 block of palette indices, except the sub-markers.
    const sizes = new Set(flats.map((i) => wad.lumps[i]!.size));
    expect([...sizes].sort((a, b) => a - b)).toEqual([0, 64 * 64]);
  });
});
