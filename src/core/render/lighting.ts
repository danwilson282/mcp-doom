// Lighting: which COLORMAP each wall column is drawn through. Our light
// tables from R_ExecuteSetViewSize (r_main.c) and the `walllights` parts of
// R_StoreWallRange and R_RenderSegLoop (r_segs.c).
//
// There is no light maths per pixel. COLORMAP (Lesson 12) already holds 32
// darker copies of the palette; lighting is choosing one of them, once per
// column, from the sector's light byte and how big the wall looks.
import { NUMCOLORMAPS } from './palette';
import { SCREENWIDTH } from './Framebuffer';

/** Light bands: sector light 0..255 is cut into 16 (r_main.h). */
export const LIGHTLEVELS = 16;
/** Sector light >> this is its band (r_main.h). */
export const LIGHTSEGSHIFT = 4;
/** Scale steps per band: walls nearer than the last step all share it (r_main.h). */
export const MAXLIGHTSCALE = 48;
/** Wall scale (fixed) >> this is its step: 4096ths, so scale 1.0 is step 16 (r_main.h). */
export const LIGHTSCALESHIFT = 12;
/** Two scale steps per colormap (r_main.c). */
const DISTMAP = 2;

/** The light tables, built once per view size. */
export interface LightTables {
  /**
   * `scalelight[band][step]`: the colormap number (0 full bright .. 31
   * darkest) for a wall in light band 0..15 at scale step 0..47. Vanilla
   * stores pointers into COLORMAP; numbers keep this table WAD-independent.
   */
  scalelight: readonly Uint8Array[];
}

/**
 * Builds `scalelight` for a view `viewwidth` columns wide. Our light half of
 * `R_ExecuteSetViewSize` (r_main.c).
 *
 * Each band has a start map, its colour far away: band 15 (light 240+) is
 * map 0, each band below it 4 maps darker. Nearer walls (bigger scale) step
 * back towards map 0: one map per two scale steps at full width.
 */
export function initLightTables(viewwidth = SCREENWIDTH): LightTables {
  const scalelight = Array.from({ length: LIGHTLEVELS }, (_, i) => {
    const startmap = Math.trunc(((LIGHTLEVELS - 1 - i) * 2 * NUMCOLORMAPS) / LIGHTLEVELS);
    const band = new Uint8Array(MAXLIGHTSCALE);
    for (let j = 0; j < MAXLIGHTSCALE; j++) {
      // A narrower view has smaller scales for the same distance: SCREENWIDTH
      // / viewwidth makes up for it. (Vanilla also shifts by detailshift.)
      let level = startmap - Math.trunc(Math.trunc((j * SCREENWIDTH) / viewwidth) / DISTMAP);
      if (level < 0) level = 0;
      if (level >= NUMCOLORMAPS) level = NUMCOLORMAPS - 1;
      band[j] = level;
    }
    return band;
  });
  return { scalelight };
}

/**
 * The row of `scalelight` a wall uses: its sector's band, plus `extralight`
 * (the muzzle flash, Lesson 42), plus fake contrast. Worked out once per
 * wall: the `walllights` block of `R_StoreWallRange` (r_segs.c).
 *
 * Fake contrast: a wall along the x axis (horizontal on the automap) is one
 * band darker, one along the y axis one brighter, so the corners of an evenly
 * lit room still stand out. Diagonal walls get neither.
 */
export function wallLights(
  tables: LightTables,
  sectorLight: number,
  seg: { v1: { x: number; y: number }; v2: { x: number; y: number } },
  extralight = 0,
): Uint8Array {
  let lightnum = (sectorLight >> LIGHTSEGSHIFT) + extralight;
  if (seg.v1.y === seg.v2.y) lightnum--;
  else if (seg.v1.x === seg.v2.x) lightnum++;
  if (lightnum < 0) lightnum = 0;
  else if (lightnum >= LIGHTLEVELS) lightnum = LIGHTLEVELS - 1;
  return tables.scalelight[lightnum]!;
}

/**
 * The colormap number for one column of a wall row from `wallLights`, at
 * this column's scale. The `dc_colormap` line of `R_RenderSegLoop` (r_segs.c).
 */
export function columnColormap(walllights: Uint8Array, scale: number): number {
  let index = scale >> LIGHTSCALESHIFT;
  if (index >= MAXLIGHTSCALE) index = MAXLIGHTSCALE - 1;
  return walllights[index]!;
}

/** Both at once: the colormap number for a column of `seg` at `scale` in a sector lit `sectorLight`. */
export function wallColormap(
  tables: LightTables,
  sectorLight: number,
  scale: number,
  seg: Parameters<typeof wallLights>[2],
  extralight = 0,
): number {
  return columnColormap(wallLights(tables, sectorLight, seg, extralight), scale);
}
