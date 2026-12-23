/**
 * core/render: the software renderer. Our `R_` modules (r_main.c, r_bsp.c,
 * r_segs.c, r_plane.c, r_things.c, r_draw.c, r_data.c, r_sky.c) plus the
 * patch-drawing helpers from v_video.c.
 *
 * Will own: walking the BSP front to back, projecting and clipping walls,
 * visplanes for floors and ceilings, sprites, and composing textures. Writes
 * a Uint8Array(320 * 200) of palette indices.
 *
 * Reads level and sim state; never modifies it (the frame never changes the world).
 *
 * Built in: Lessons 11 (the framebuffer), 12 (PLAYPAL, COLORMAP and their
 * debug views), 13 (line drawing and clipping, for the automap), 16 (point in
 * subsector), 17 (the front-to-back walk and bbox culling), 18 (the
 * projection tables and the per-frame view), 19 (segs to screen columns, and
 * the frame loop), 20 (occlusion: the solid-seg clip list, and its debug
 * overlay), 21 (wall heights in perspective), 22 (two-sided lines), 23
 * (patches and composite textures, and the texture browser), 24 (textured
 * walls), 25 (lighting), 26 (visplanes, and their debug fill), 27 (flats
 * drawn as spans), 28 (the sky), 29 (sprite frames and rotations, and the
 * sprite browser), 30 (things projected into vissprites and drawn far to
 * near) and 31.
 */

export {
  BACK,
  CHECKCOORD,
  checkBBox,
  CLIPANGLE,
  FRONT,
  type Occlusion,
  pointInSubsector,
  pointOnSide,
  renderBspNode,
  type Viewer,
} from './bsp';
export {
  CLIP_OVERLAY,
  COLORMAP_GRID,
  describeSprite,
  describeTexture,
  drawClipOverlay,
  drawColormapGrid,
  drawPaletteSwatch,
  drawMobjOverlay,
  drawPlaneOverlay,
  drawProjection,
  drawSpriteBrowser,
  drawVisplanes,
  drawTextureBrowser,
  PALETTE_SWATCH,
  PALETTE_SWATCH_HASH,
  MOBJ_OVERLAY,
  PLANE_OVERLAY,
  planeColor,
  PROJECTION_RAMP,
  SPRITE_BROWSER,
  spriteBox,
  STATUS_BAR_COLOR,
  TEXTURE_BROWSER,
} from './debugViews';
export { BOTTOM, clipFline, drawFline, type FLine, type FPoint, LEFT, outcode, RIGHT, TOP } from './drawLine';
export { Framebuffer, fnv1a, SCREENHEIGHT, SCREENWIDTH } from './Framebuffer';
export {
  COLORMAP_BYTES,
  COLORMAP_COUNT,
  INVERSECOLORMAP,
  loadColormap,
  loadPlaypal,
  NUMBONUSPALS,
  NUMCOLORMAPS,
  NUMPALETTES,
  NUMREDPALS,
  PALETTE_BYTES,
  RADIATIONPAL,
  STARTBONUSPALS,
  STARTREDPALS,
} from './palette';
export type { Colormaps, Playpal } from './palette';
export { type FrameOptions, type FrameStats, Renderer, wallColor } from './Renderer';
export { type ClipRange, ClipRanges, type DrawColumns } from './clipRanges';
export { type ColumnDraw, drawColumn, IDENTITY_COLORMAP } from './drawColumn';
export { drawSpan, type SpanDraw } from './drawSpan';
export { FLATSIZE, FLATWIDTH, Flats, loadFlats } from './flats';
export {
  columnColormap,
  initLightTables,
  LIGHTLEVELS,
  LIGHTSCALESHIFT,
  LIGHTSEGSHIFT,
  LIGHTZSHIFT,
  type LightTables,
  MAXLIGHTSCALE,
  MAXLIGHTZ,
  planeLights,
  spanColormap,
  wallColormap,
  wallLights,
} from './lighting';
export {
  drawPlanes,
  drawSky,
  makeSpans,
  type MapSpan,
  MAXVISPLANES,
  PLANE_EMPTY,
  PlaneMapper,
  planeSpans,
  type SegPlanes,
  type Sky,
  type Visplane,
  Visplanes,
} from './planes';
export {
  addSprites,
  drawMaskedColumn,
  drawVisSprite,
  FF_FRAMEMASK,
  FF_FULLBRIGHT,
  frameLetter,
  getSpriteFrame,
  initSprites,
  MAXSPRITEFRAMES,
  MAXVISSPRITES,
  MINZ,
  parseSpriteLumpName,
  pickRotation,
  projectSprite,
  sortVisSprites,
  type SpriteDef,
  type SpriteFrame,
  type SpriteFrameContext,
  type SpriteInstall,
  type SpriteLumpName,
  Sprites,
  type SpriteThing,
  sectorThings,
  type VisSprite,
  VisSprites,
} from './sprites';
export { ANGLETOSKYSHIFT, SKYFLATNAME, skyColumn, SKYTEXTUREMID, skyTextureName, skyTextureNum } from './sky';
export { addLine, classifyLine, type ColumnSpan, type LineKind } from './segs';
export { drawDebugText, GLYPHS, textWidth } from './debugText';
export { decodePatch, drawPatch, type Patch, type Post } from './patch';
export { drawTestPattern, TEST_PATTERN_HASH } from './testPattern';
export {
  beginDrawSeg,
  type DrawSeg,
  DrawSegs,
  finishDrawSeg,
  MAXDRAWSEGS,
  MAXOPENINGS,
  MAXSHORT,
  SIL_BOTH,
  SIL_BOTTOM,
  SIL_NONE,
  SIL_TOP,
} from './drawsegs';
export { type MaskedFrame, MaskedPass, pointOnSegSide } from './masked';
export { BASEYCENTER, drawPlayerSprites, type PlayerSprite, type PlayerSpritesFrame, type PlayerSpritesView } from './playerSprites';
export {
  loadPnames,
  loadTextures,
  type MapPatch,
  type MapTexture,
  parseTextureLump,
  type Texture,
  Textures,
  widthMaskOf,
} from './textures';
export {
  ColumnClips,
  type DrawWallColumn,
  HEIGHTBITS,
  HEIGHTUNIT,
  pointToDist,
  renderSegLoop,
  scaleFromGlobalAngle,
  type SegDistance,
  segDistance,
  storeWallRange,
  UNTEXTURED,
  type WallColumnTexture,
  type WallPart,
  type WallRange,
  type WallSeg,
  type WallTextures,
} from './walls';
export {
  FIELDOFVIEW,
  initViewTables,
  pointToX,
  setupFrame,
  ST_HEIGHT,
  type ViewSetup,
  type ViewTables,
} from './view';
export { drawViewBorder, loadViewBorder, type ViewBorder, type ViewWindow, viewWindow } from './viewWindow';
