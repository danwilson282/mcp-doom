/**
 * core/ui: everything drawn on top of (or instead of) the 3D view. Our `HU_`
 * (hu_stuff.c), `ST_` (st_stuff.c), `AM_` (am_map.c), `WI_` (wi_stuff.c),
 * `F_` (f_finale.c, f_wipe.c) and the menu half of `M_` (m_menu.c).
 *
 * Will own: the automap, status bar, HUD messages, menus, intermission,
 * finale and screen melt, all drawn into the same palette-index framebuffer.
 *
 * Built in: Lessons 13 (the automap), 40a (the pickup flash), 49 (the font and
 * the HUD's messages), 50 (the status bar), 51a (the menus and the title), 51b (the options),
 * 52a (the melt), 52b (the intermission) and 52c (the finale).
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
export type { KeyEvent, NamedKey } from './events';
export { Finale, type FinaleGraphics, loadFinale, type Story, storyAfter } from './finale';
export { drawText, type Font, loadFont, textWidth } from './font';
export { HU_MSGTIMEOUT, Hud, mapTitle } from './hud';
export { Intermission, type IntermissionGraphics, type IntermissionScreen, loadIntermission, type Tally } from './intermission';
export { loadMenuGraphics, Menu, type MenuGraphics, type MenuHost, type MenuId } from './menu';
export { defaultOptions, type Options } from './options';
export { playerPalette } from './screenFlash';
export { FACE_LUMPS, loadStatusBar, ST_HEIGHT, ST_Y, StatusBar, type StatusBarGraphics } from './statusbar';
export { loadTitlePictures, Title, type TitlePictures } from './title';
export { Melt, Wipe } from './wipe';
