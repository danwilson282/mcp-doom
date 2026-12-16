/**
 * core/ui: everything drawn on top of (or instead of) the 3D view. Our `HU_`
 * (hu_stuff.c), `ST_` (st_stuff.c), `AM_` (am_map.c), `WI_` (wi_stuff.c),
 * `F_` (f_finale.c, f_wipe.c) and the menu half of `M_` (m_menu.c).
 *
 * Will own: the automap, status bar, HUD messages, menus, intermission,
 * finale and screen melt, all drawn into the same palette-index framebuffer.
 *
 * Built in: Lessons 13 and 49–52.
 */

export {};
