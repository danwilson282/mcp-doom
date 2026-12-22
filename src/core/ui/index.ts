/**
 * core/ui: everything drawn on top of (or instead of) the 3D view. Our `HU_`
 * (hu_stuff.c), `ST_` (st_stuff.c), `AM_` (am_map.c), `WI_` (wi_stuff.c),
 * `F_` (f_finale.c, f_wipe.c) and the menu half of `M_` (m_menu.c).
 *
 * Will own: the automap, status bar, HUD messages, menus, intermission,
 * finale and screen melt, all drawn into the same palette-index framebuffer.
 *
 * Built in: Lessons 13 (the automap), 40a (the pickup flash) and 49–52.
 */

export {
  type AutomapControls,
  automapTicker,
  type AutomapView,
  BACKGROUND,
  CDWALLCOLORS,
  createAutomapView,
  cxmtof,
  cymtof,
  drawAutomap,
  F_PANINC,
  FDWALLCOLORS,
  followPlayer,
  ftom,
  INITSCALEMTOF,
  M_ZOOMIN,
  M_ZOOMOUT,
  type MLine,
  type MPoint,
  mtof,
  NO_CONTROLS,
  panAutomap,
  PLAYER_ARROW,
  rotate,
  SECRETWALLCOLORS,
  toggleFollow,
  TSWALLCOLORS,
  WALLCOLORS,
  WALLRANGE,
  wallColor,
  WHITE,
  XHAIRCOLORS,
  zoomAutomap,
  zoomOutFull,
} from './automap';
export { playerPalette } from './screenFlash';
