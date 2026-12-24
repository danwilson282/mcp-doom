import type { LevelSource } from '../../src/core/game';
import { loadLevel } from '../../src/core/map';
import { Wad } from '../../src/core/wad';
import { type MapSpec, mapLumps } from './mapBuilder';
import { buildWad } from './wadBuilder';

/** Where a `Game` gets its levels from, with made-up maps instead of a WAD file's. */
export function specLevels(maps: Readonly<Record<string, MapSpec>>): LevelSource {
  const wad = Wad.fromBuffer(buildWad(Object.entries(maps).flatMap(([name, spec]) => mapLumps(name, spec))));
  return { maps: Object.keys(maps), load: (name) => loadLevel(wad, name) };
}
