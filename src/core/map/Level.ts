import { getMapLumps } from '../wad/namespaces';
import type { Wad } from '../wad/Wad';
import { loadNodes, loadSegs, loadSubsectors } from './loadBsp';
import { loadGeometry } from './loadGeometry';
import { loadThings } from './loadThings';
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
}

/**
 * Loads a map by name. Our `P_SetupLevel` (p_setup.c), the parts built so
 * far: BLOCKMAP and REJECT come in Lesson 10, spawning things in Lesson 35.
 *
 * Every loader runs after the ones it points into: segs need lines and
 * sides, subsectors need segs, nodes need the subsector count.
 */
export function loadLevel(wad: Wad, mapName: string): Level {
  const geometry = loadGeometry(wad, mapName);
  const { lumps } = getMapLumps(wad, mapName);
  const segs = loadSegs(wad.lumpData(lumps.SEGS), geometry.vertexes, geometry.lines, geometry.sides);
  const subsectors = loadSubsectors(wad.lumpData(lumps.SSECTORS), segs);
  const nodes = loadNodes(wad.lumpData(lumps.NODES), subsectors.length);
  const things = loadThings(wad.lumpData(lumps.THINGS));
  return { ...geometry, segs, subsectors, nodes, things };
}
