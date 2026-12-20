/**
 * core/map: level loading. Our `P_SetupLevel` and its loaders (p_setup.c).
 *
 * Will own: turning a map's lumps (THINGS, LINEDEFS, SIDEDEFS, VERTEXES,
 * SEGS, SSECTORS, NODES, SECTORS, REJECT, BLOCKMAP) into typed, linked level
 * structures that render and sim both read.
 *
 * Built in: Lessons 08–10.
 */

export { type Level, loadLevel } from './Level';
export {
  blockAt,
  type Blockmap,
  type BlockmapOrigin,
  linesInBlock,
  loadBlockmap,
  MAPBLOCKSHIFT,
  MAPBLOCKSIZE,
  MAPBLOCKUNITS,
} from './loadBlockmap';
export { canPossiblySee, loadReject, type Reject } from './loadReject';
export { isSubsector, loadNodes, loadSegs, loadSubsectors, NF_SUBSECTOR, subsectorNum } from './loadBsp';
export { loadThings, MTF_AMBUSH, MTF_EASY, MTF_HARD, MTF_NORMAL, MTF_NOTSINGLE } from './loadThings';
export { lineBox, loadGeometry, loadLineDefs, loadSectors, loadSideDefs, loadVertexes, slopeType } from './loadGeometry';
export {
  ML_BLOCKING,
  ML_BLOCKMONSTERS,
  ML_DONTDRAW,
  ML_DONTPEGBOTTOM,
  ML_DONTPEGTOP,
  ML_MAPPED,
  ML_SECRET,
  ML_SOUNDBLOCK,
  ML_TWOSIDED,
  SlopeType,
} from './types';
export type { Line, MapGeometry, MapThing, Node, Sector, Seg, Side, Subsector, Vertex } from './types';
