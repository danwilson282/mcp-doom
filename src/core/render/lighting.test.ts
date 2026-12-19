import { describe, expect, it } from '@jest/globals';
import { FRACUNIT } from '../math/fixed';
import { initLightTables, LIGHTLEVELS, MAXLIGHTSCALE, wallColormap, wallLights } from './lighting';

describe('initLightTables (R_ExecuteSetViewSize, the light part)', () => {
  const { scalelight } = initLightTables();

  it('has 16 bands of 48 scale steps, each a colormap number 0..31', () => {
    expect(scalelight).toHaveLength(LIGHTLEVELS);
    for (const band of scalelight) {
      expect(band).toHaveLength(MAXLIGHTSCALE);
      for (const level of band) expect(level).toBeGreaterThanOrEqual(0);
      for (const level of band) expect(level).toBeLessThan(32);
    }
  });

  it('the brightest band is colormap 0 at every distance', () => {
    expect([...scalelight[15]!]).toEqual(new Array(MAXLIGHTSCALE).fill(0));
  });

  it('far away (scale step 0), a band sits at its start map: (15 − band) × 4, capped at 31', () => {
    expect(scalelight[14]![0]).toBe(4);
    expect(scalelight[10]![0]).toBe(20); // light 160..175
    expect(scalelight[8]![0]).toBe(28); // light 128..143
    expect(scalelight[7]![0]).toBe(31); // 32 is past the last light map
    expect(scalelight[0]![0]).toBe(31);
  });

  it('every two scale steps nearer is one colormap brighter, down to 0', () => {
    // Band 10 starts at 20: j = 16 (scale 1.0, 160 units away) is 8 brighter.
    expect(scalelight[10]![1]).toBe(20);
    expect(scalelight[10]![2]).toBe(19);
    expect(scalelight[10]![16]).toBe(12);
    expect(scalelight[10]![40]).toBe(0);
    expect(scalelight[10]![47]).toBe(0);
    // Band 0 (pitch black) starts at 60: even at the nearest step it's
    // 60 − 23 = 37, still clamped to 31. A black room stays black.
    expect(scalelight[0]![47]).toBe(31);
  });

  it('a half-width view steps twice as fast (SCREENWIDTH / viewwidth)', () => {
    const half = initLightTables(160).scalelight;
    expect(half[10]![1]).toBe(19);
    expect(half[10]![8]).toBe(12);
  });
});

describe('wallLights / wallColormap (walllights in R_StoreWallRange and R_RenderSegLoop)', () => {
  const tables = initLightTables();
  const { scalelight } = tables;
  const v = (x: number, y: number) => ({ x: x * FRACUNIT, y: y * FRACUNIT });
  /** Diagonal: no fake contrast. */
  const diagonal = { v1: v(0, 0), v2: v(64, 64) };
  /** Along the x axis (horizontal on the automap): one band darker. */
  const horizontal = { v1: v(0, 0), v2: v(64, 0) };
  /** Along the y axis (vertical on the automap): one band brighter. */
  const vertical = { v1: v(0, 0), v2: v(0, 64) };

  it('picks the band from the top 4 bits of the sector light', () => {
    expect(wallLights(tables, 160, diagonal)).toBe(scalelight[10]);
    expect(wallLights(tables, 175, diagonal)).toBe(scalelight[10]);
    expect(wallLights(tables, 176, diagonal)).toBe(scalelight[11]);
    expect(wallLights(tables, 0, diagonal)).toBe(scalelight[0]);
  });

  it('fake contrast: horizontal walls one band darker, vertical ones one brighter', () => {
    expect(wallLights(tables, 160, horizontal)).toBe(scalelight[9]);
    expect(wallLights(tables, 160, vertical)).toBe(scalelight[11]);
  });

  it('extralight (the muzzle flash) adds bands', () => {
    expect(wallLights(tables, 160, diagonal, 2)).toBe(scalelight[12]);
    expect(wallLights(tables, 160, horizontal, 1)).toBe(scalelight[10]);
  });

  it('clamps the band to 0..15', () => {
    expect(wallLights(tables, 255, vertical)).toBe(scalelight[15]);
    expect(wallLights(tables, 255, diagonal, 2)).toBe(scalelight[15]);
    expect(wallLights(tables, 0, horizontal)).toBe(scalelight[0]);
  });

  it('wallColormap: the band, then the scale step (scale >> 12, capped at 47)', () => {
    // Light 160 (band 10) starts at map 20, and is 8 brighter at scale 1.0.
    expect(wallColormap(tables, 160, 0x100, diagonal)).toBe(20); // very far: step 0
    expect(wallColormap(tables, 160, FRACUNIT, diagonal)).toBe(12); // 160 units away: step 16
    expect(wallColormap(tables, 160, FRACUNIT, horizontal)).toBe(16); // band 9 starts at 24
    expect(wallColormap(tables, 160, 64 * FRACUNIT, diagonal)).toBe(0); // up close: step 47
    expect(wallColormap(tables, 128, FRACUNIT, diagonal)).toBe(20); // band 8: 28 − 8
  });
});
