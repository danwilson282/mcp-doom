import { getMapLumps } from '../wad/namespaces';
import type { Wad } from '../wad/Wad';
import { loadNodes, loadSegs, loadSubsectors } from './loadBsp';
import { type Blockmap, loadBlockmap } from './loadBlockmap';
import { groupLines } from './groupLines';
import { loadGeometry } from './loadGeometry';
import { loadReject, type Reject } from './loadReject';
import { loadThings } from './loadThings';
import type { Mobj } from '../sim/Mobj';
import type { Line, MapGeometry, MapThing, Node, Seg, Subsector } from './types';

/**
 * A whole loaded map: Lesson 08's geometry plus the BSP tree and the thing
 * list. The original keeps these as globals (`segs`, `numsegs`, `nodes`, …
 * in r_state.h); we return one object, so several levels can be loaded at
 * once (handy for tests and, later, headless agents).
 */
export interface Level extends MapGeometry {
  /** The map's name, in capitals: MAP01, E1M1. */
  name: string;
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
  /**
   * What happens when `thing`'s move takes its centre across `line`, a line
   * with a special, from `side` (0 front, 1 back): vanilla's call from
   * `P_TryMove` to `P_CrossSpecialLine` (p_spec.c). The sim's `newWorld`
   * fills it in (map code can't reach the thinker list a lift joins); null
   * until then, so a bare level's moves trigger nothing.
   */
  crossSpecialLine: ((line: Line, side: 0 | 1, thing: Mobj) => void) | null;
  /**
   * What happens when `toucher` (a thing that picks things up: the player)
   * bumps into `special` (an item) during a move: vanilla's call from
   * `PIT_CheckThing` to `P_TouchSpecialThing` (p_inter.c). Filled in by
   * `newWorld`, like `crossSpecialLine`; null until then.
   */
  touchSpecialThing: ((special: Mobj, toucher: Mobj) => void) | null;
  /**
   * `thing` (a monster whose step was blocked) tries to open `line`, a line
   * with a special it ran into, from `side`: vanilla's call from `P_Move`
   * (p_enemy.c) to `P_UseSpecialLine` (p_switch.c). True if that started
   * something (a door). Filled in by `newWorld`; null until then, so a
   * bare level's monsters open nothing.
   */
  useSpecialLine: ((thing: Mobj, line: Line, side: 0 | 1) => boolean) | null;
  /**
   * A hitscan shot from `thing` reached `line`, a line with a special:
   * vanilla's call from `PTR_ShootTraverse` (p_map.c) to
   * `P_ShootSpecialLine` (p_spec.c), which opens doors and raises floors.
   * Filled in by `newWorld`; null until then, so a bare level's shots work
   * no gun lines.
   */
  shootSpecialLine: ((thing: Mobj, line: Line) => void) | null;
  /**
   * The reach of the last hitscan aim or shot (`attackrange`, p_map.c's
   * global), fixed: a puff spawned at MELEERANGE doesn't spark. Scratch
   * space for the sim, like `validcount`; 0 until something shoots.
   */
  attackrange: number;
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
  return { name: mapName.toUpperCase(), ...geometry, segs, subsectors, nodes, things, blockmap, blocklinks, reject, validcount: 0, crossSpecialLine: null, touchSpecialThing: null, useSpecialLine: null, shootSpecialLine: null, attackrange: 0 };
}
