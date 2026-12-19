import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { fromFixed } from '../math/fixed';
import { getMapLumps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { loadGeometry } from './loadGeometry';
import { type Line, type MapGeometry, ML_TWOSIDED, SlopeType } from './types';

/**
 * Lesson 08's observable outcome: freedoom2 MAP01's geometry counts and its
 * first few linedefs with their resolved sectors, plus a full walk of every
 * line → side → sector reference.
 */

function lineRow(map: MapGeometry, line: Line, i: number): string {
  const sector = (s: Line['frontsector'] | null): string =>
    (s === null ? '-' : String(map.sectors.indexOf(s))).padStart(5);
  const v = (vx: Line['v1']): string => `(${fromFixed(vx.x)},${fromFixed(vx.y)})`.padEnd(13);
  return [
    String(i).padStart(4),
    v(line.v1),
    v(line.v2),
    `[${line.sidenum.join(',')}]`.padEnd(11),
    SlopeType[line.slopetype].padEnd(10),
    sector(line.frontsector),
    sector(line.backsector),
  ].join('  ');
}

describeIfWad('freedoom2.wad', 'loadGeometry on freedoom2.wad MAP01', (wadPath) => {
  // Copy into a fresh ArrayBuffer: a Node Buffer may be a window on a pooled one.
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const map = loadGeometry(wad, 'MAP01');

  it('prints the counts and the first linedefs (observable outcome)', () => {
    const header = [
      '#'.padStart(4),
      'v1'.padEnd(13),
      'v2'.padEnd(13),
      'sidenum'.padEnd(11),
      'slope'.padEnd(10),
      'front',
      ' back',
    ].join('  ');
    console.log(
      [
        'Lesson 08: freedoom2.wad MAP01 geometry',
        `vertexes ${map.vertexes.length}, linedefs ${map.lines.length}, ` +
          `sidedefs ${map.sides.length}, sectors ${map.sectors.length}`,
        `two-sided lines ${map.lines.filter((l) => l.backsector !== null).length}`,
        '',
        header,
        ...map.lines.slice(0, 8).map((line, i) => lineRow(map, line, i)),
      ].join('\n'),
    );
  });

  it('loads one structure per whole on-disk record', () => {
    const { lumps } = getMapLumps(wad, 'MAP01');
    const records = (index: number, size: number): number => Math.floor(wad.lumps[index]!.size / size);
    expect(map.vertexes.length).toBe(records(lumps.VERTEXES, 4));
    expect(map.lines.length).toBe(records(lumps.LINEDEFS, 14));
    expect(map.sides.length).toBe(records(lumps.SIDEDEFS, 30));
    expect(map.sectors.length).toBe(records(lumps.SECTORS, 26));
  });

  it('has every line → side → sector reference valid', () => {
    const vertexes = new Set(map.vertexes);
    const sectors = new Set(map.sectors);

    for (const side of map.sides) expect(sectors.has(side.sector)).toBe(true);

    for (const line of map.lines) {
      expect(vertexes.has(line.v1) && vertexes.has(line.v2)).toBe(true);
      const [front, back] = line.sidenum;
      expect(line.frontsector).toBe(map.sides[front]!.sector);
      expect(line.backsector).toBe(back === -1 ? null : map.sides[back]!.sector);
    }
  });

  it('marks exactly the lines with a back side as ML_TWOSIDED', () => {
    const mismatched = map.lines.filter((l) => (l.backsector !== null) !== ((l.flags & ML_TWOSIDED) !== 0));
    expect(mismatched).toEqual([]);
  });
});
