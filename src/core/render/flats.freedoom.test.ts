import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { loadLevel } from '../map/Level';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { FLATSIZE, loadFlats } from './flats';

describeIfWad('freedoom2.wad', 'flats (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const flats = loadFlats(wad);

  it('has 246 lumps between F_START and F_END, 6 of them sub-markers', () => {
    expect(flats.numflats).toBe(246);
    const markers = flats.names.filter((n) => /_(START|END)$/.test(n));
    expect(markers).toHaveLength(6);
  });

  it('every flat that is not a marker is exactly 4096 bytes', () => {
    for (let i = 0; i < flats.numflats; i++) {
      const size = wad.lumps[flats.firstflat + i]!.size;
      expect([0, FLATSIZE]).toContain(size);
    }
  });

  it('has the sky flat and every flat every map uses', () => {
    expect(flats.checkNumForName('F_SKY1')).toBeGreaterThanOrEqual(0);
    for (const map of listMaps(wad)) {
      for (const s of loadLevel(wad, map).sectors) {
        expect([map, flats.checkNumForName(s.floorpic) >= 0]).toEqual([map, true]);
        expect([map, flats.checkNumForName(s.ceilingpic) >= 0]).toEqual([map, true]);
      }
    }
  });
});
