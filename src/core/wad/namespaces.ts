import type { Wad } from './Wad';

/**
 * Doom 1 style `ExMy` (episode 1–9, map 1–9) or Doom 2 style `MAPxx`.
 *
 * The original never searched for maps: G_InitNew / P_SetupLevel built the
 * name from the episode and map numbers ("E%dM%d", "map%02d") and looked it
 * up. This is for tools that want to know which maps a WAD contains.
 */
export function isMapName(name: string): boolean {
  return /^(E[1-9]M[1-9]|MAP\d\d)$/.test(name);
}

/**
 * The names of the maps in a WAD, in directory order, each listed once.
 *
 * A map is a zero-length marker lump with a map name, immediately followed by
 * THINGS. Checking for THINGS rules out ordinary lumps that just happen to
 * have a map-shaped name.
 */
export function listMaps(wad: Wad): string[] {
  const maps = new Set<string>();
  wad.lumps.forEach(({ name }, i) => {
    if (isMapName(name) && wad.lumps[i + 1]?.name === 'THINGS') maps.add(name);
  });
  return [...maps];
}

/**
 * The lumps that follow a map marker, in order. A lump's position in this
 * list + 1 is its offset from the marker: this is the `ML_*` enum
 * (doomdata.h), where ML_LABEL = 0 is the marker itself.
 */
export const MAP_LUMP_ORDER = [
  'THINGS', // ML_THINGS = 1
  'LINEDEFS', // ML_LINEDEFS = 2
  'SIDEDEFS', // ML_SIDEDEFS = 3
  'VERTEXES', // ML_VERTEXES = 4
  'SEGS', // ML_SEGS = 5
  'SSECTORS', // ML_SSECTORS = 6
  'NODES', // ML_NODES = 7
  'SECTORS', // ML_SECTORS = 8
  'REJECT', // ML_REJECT = 9
  'BLOCKMAP', // ML_BLOCKMAP = 10
] as const;

export type MapLumpName = (typeof MAP_LUMP_ORDER)[number];

/** Where a map's lumps are in the directory. Read the bytes with `wad.lumpData`. */
export interface MapLumps {
  /** The map's name, upper-cased (e.g. `MAP01`). */
  readonly name: string;
  /** Lump number of the zero-length marker (`ML_LABEL`). */
  readonly marker: number;
  /** Lump number of each data lump: always `marker + ML_<name>`. */
  readonly lumps: Readonly<Record<MapLumpName, number>>;
}

/**
 * Finds a map's marker by name (last match wins, so a PWAD's map replaces
 * the IWAD's) and its ten data lumps by offset from it. This is the lump
 * arithmetic at the top of P_SetupLevel (p_setup.c):
 *
 *   lumpnum = W_GetNumForName(lumpname);
 *   P_LoadVertexes(lumpnum + ML_VERTEXES); ...
 */
export function getMapLumps(wad: Wad, mapName: string): MapLumps {
  const name = mapName.toUpperCase();
  const marker = wad.findLumpIndex(name);
  if (marker < 0) throw new Error(`Wad: map ${JSON.stringify(name)} not found`);

  // The original never checked: it trusted the order, and a scrambled map
  // was parsed as the wrong kind of data. We check every name instead.
  const lumps = {} as Record<MapLumpName, number>;
  MAP_LUMP_ORDER.forEach((expected, i) => {
    const offset = i + 1;
    const actual = wad.lumps[marker + offset]?.name;
    if (actual !== expected) {
      throw new Error(
        `Wad: map ${JSON.stringify(name)}: lump ${offset} after the marker ` +
          `should be ${expected} but is ${actual ?? 'missing'}`,
      );
    }
    lumps[expected] = marker + offset;
  });
  return { name, marker, lumps };
}

/**
 * The lump numbers strictly between two marker lumps, e.g. every flat between
 * F_START and F_END. This is the range R_InitFlats (r_data.c) computes:
 *
 *   firstflat = W_GetNumForName("F_START") + 1;
 *   lastflat  = W_GetNumForName("F_END") - 1;
 *
 * Both markers are found by name, so the LAST copy of each wins.
 */
export function lumpsBetween(wad: Wad, start: string, end: string): number[] {
  const first = findMarker(wad, start);
  const last = findMarker(wad, end);
  if (last < first) {
    throw new Error(
      `Wad: marker ${JSON.stringify(end.toUpperCase())} (lump ${last}) comes before ` +
        `${JSON.stringify(start.toUpperCase())} (lump ${first})`,
    );
  }
  // VANILLA QUIRK: a plain index range, not filtered. Nested sub-markers such
  // as F1_START/F1_END count as (empty) flats. And because the markers are
  // found last-match-wins, a PWAD with its own F_START/F_END replaces the
  // whole range: the IWAD's flats fall outside it and can't be used.
  return Array.from({ length: last - first - 1 }, (_, i) => first + 1 + i);
}

function findMarker(wad: Wad, name: string): number {
  const index = wad.findLumpIndex(name);
  if (index < 0) throw new Error(`Wad: marker ${JSON.stringify(name.toUpperCase())} not found`);
  return index;
}

/** A marker-delimited group of lumps. */
export interface Namespace {
  readonly label: string;
  readonly start: string;
  readonly end: string;
}

/**
 * The classic namespaces. Vanilla reads only the sprite and flat markers
 * (R_InitSpriteLumps, R_InitFlats). Wall patches are found by name through
 * PNAMES, so P_START/P_END are just tidy bookkeeping left by id's tools.
 */
export const NAMESPACES: readonly Namespace[] = [
  { label: 'sprites', start: 'S_START', end: 'S_END' },
  { label: 'patches', start: 'P_START', end: 'P_END' },
  { label: 'flats', start: 'F_START', end: 'F_END' },
];
