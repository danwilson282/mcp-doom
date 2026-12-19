import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { type Level, loadLevel } from '../map/Level';
import type { Sector } from '../map/types';
import { FRACUNIT, fromFixed } from '../math/fixed';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { pointInSubsector } from './bsp';

/**
 * The slow, obvious answer to "which sector is (x, y) in?", with no BSP:
 * cast a ray east and count how many of each sector's lines it crosses (the
 * even–odd rule). Odd means inside. Returns every sector that claims the
 * point, so a test can spot overlaps. Doubles are fine here: it's a test
 * oracle, not engine code.
 */
function sectorsByRayCast(level: Level, x: number, y: number): Set<Sector> {
  const crossings = new Map<Sector, number>();
  for (const line of level.lines) {
    const x1 = fromFixed(line.v1.x);
    const y1 = fromFixed(line.v1.y);
    const x2 = fromFixed(line.v2.x);
    const y2 = fromFixed(line.v2.y);
    // Half-open in y, so a ray through a vertex counts it once.
    if (y1 > y === y2 > y) continue;
    const crossX = x1 + ((y - y1) * (x2 - x1)) / (y2 - y1);
    if (crossX <= x) continue;
    // A line with the same sector on both sides (a "self-referencing
    // sector", a mapping trick) crosses that sector's edge twice: no change.
    if (line.frontsector === line.backsector) continue;
    for (const s of [line.frontsector, line.backsector]) if (s) crossings.set(s, (crossings.get(s) ?? 0) + 1);
  }
  return new Set([...crossings].filter(([, n]) => n % 2 === 1).map(([s]) => s));
}

/** Lesson 16's real-data check: the BSP walk and brute force agree on every thing in every map. */
describeIfWad('freedoom2.wad', 'pointInSubsector on every freedoom2.wad map', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it.each(listMaps(wad))('%s: every thing is in the sector ray casting finds', (name) => {
    const level = loadLevel(wad, name);
    let checked = 0;
    for (const thing of level.things) {
      // Nudge off whole units so the ray never runs exactly along a vertex
      // or a line: then "inside" has one answer.
      const x = thing.x + 0.25;
      const y = thing.y + 0.375;
      const oracle = sectorsByRayCast(level, x, y);
      if (oracle.size !== 1) continue; // outside the map, or in an overlap: no single right answer
      const sector = pointInSubsector(level, x * FRACUNIT, y * FRACUNIT).sector;
      if (!oracle.has(sector)) {
        throw new Error(`${name} thing type ${thing.type} at (${thing.x}, ${thing.y}): BSP says sector ${level.sectors.indexOf(sector)}`);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(level.things.length * 0.95);
  });
});
