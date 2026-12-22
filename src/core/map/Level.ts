import { getMapLumps } from '../wad/namespaces';
import type { Wad } from '../wad/Wad';
import { loadNodes, loadSegs, loadSubsectors } from './loadBsp';
import { type Blockmap, loadBlockmap } from './loadBlockmap';
import { groupLines } from './groupLines';
import { loadGeometry } from './loadGeometry';
import { loadReject, type Reject } from './loadReject';
import { loadThings } from './loadThings';
import type { Mobj } from '../sim/Mobj';
import type { MapGeometry, MapThing, Node, Seg, Subsector } from './types';

/**
 * A whole loaded map: Lesson 08's geometry plus the BSP tree and the thing
 * list. The original keeps these as globals (`segs`, `numsegs`, `nodes`, …
 * in r_state.h); we return one object, so several levels can be loaded at
 * once (handy for tests and, later, headless agents).
 */
export interface Level extends MapGeometry {
  segs: Seg[];
  subsectors: Subsector[];
  /** The BSP tree. The root is the last node. */
  nodes: Node[];
  things: MapThing[];
  /** Which lines are near a point: a 128-unit grid of line lists. */
  blockmap: Blockmap;
  /**
   * Which map objects are near a point: for each blockmap block (same
   * order as `blockmap.blocklists`), the first mobj whose centre is in it,
   * each linking to the next through `bnext`; null for none. Our
   * `blocklinks` (p_setup.c). Kept by `setThingPosition`.
   */
  blocklinks: (Mobj | null)[];
  /** Which sector pairs can never see each other. */
  reject: Reject;
  /**
   * Bumped once per collision check; a line whose own `validcount` equals it
   * has been tested in this check already. Vanilla's `validcount` global
   * (r_main.c), here one per level. Starts at 0.
   */
  validcount: number;
}

/**
 * Loads a map by name. Our `P_SetupLevel` (p_setup.c), the parts built so
 * far: spawning things is `spawnMapThings` (sim/spawn.ts).
 *
 * Every loader runs after the ones it points into: segs need lines and
 * sides, subsectors need segs, nodes need the subsector count, the
 * blockmap the line count and reject the sector count, and grouping each
 * sector's lines needs the blockmap's grid. (Vanilla loads the
 * blockmap first, but it checks nothing, so it doesn't need to wait.)
 */
export function loadLevel(wad: Wad, mapName: string): Level {
  const geometry = loadGeometry(wad, mapName);
  const { lumps } = getMapLumps(wad, mapName);
  const segs = loadSegs(wad.lumpData(lumps.SEGS), geometry.vertexes, geometry.lines, geometry.sides);
  const subsectors = loadSubsectors(wad.lumpData(lumps.SSECTORS), segs);
  const nodes = loadNodes(wad.lumpData(lumps.NODES), subsectors.length);
  const things = loadThings(wad.lumpData(lumps.THINGS));
  const blockmap = loadBlockmap(wad.lumpData(lumps.BLOCKMAP), geometry.lines.length);
  const reject = loadReject(wad.lumpData(lumps.REJECT), geometry.sectors.length);
  groupLines(geometry, blockmap);
  const blocklinks = new Array<Mobj | null>(blockmap.bmapwidth * blockmap.bmapheight).fill(null);
  return { ...geometry, segs, subsectors, nodes, things, blockmap, blocklinks, reject, validcount: 0 };
}
