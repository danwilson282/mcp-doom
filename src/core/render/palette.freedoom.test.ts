import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { Wad } from '../wad/Wad';
import { INVERSECOLORMAP, loadColormap, loadPlaypal, RADIATIONPAL, STARTREDPALS } from './palette';

/** freedoom2's real PLAYPAL and COLORMAP, checked against what they're for. */
describeIfWad('freedoom2.wad', 'PLAYPAL & COLORMAP (freedoom2.wad)', (wadPath) => {
  const bytes = readFileSync(wadPath);
  const wad = Wad.fromBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const playpal = wad.getLump('PLAYPAL');
  const colormap = wad.getLump('COLORMAP');
  const rgb = (palette: Uint8Array, i: number): number[] => [...palette.subarray(i * 3, i * 3 + 3)];

  it('has exactly 14 palettes and 34 colormaps', () => {
    expect(playpal.length).toBe(14 * 768);
    expect(colormap.length).toBe(34 * 256);
  });

  it('tints palette 1 red and palette 13 green', () => {
    const palettes = loadPlaypal(playpal);
    expect(rgb(palettes[0]!, 0)).toEqual([0, 0, 0]); // index 0 is black
    expect(rgb(palettes[0]!, 4)).toEqual([255, 255, 255]); // index 4 is white
    const [r, g, b] = rgb(palettes[STARTREDPALS]!, 0);
    expect(r).toBeGreaterThan(g!); // black, pushed toward red
    expect(rgb(palettes[RADIATIONPAL]!, 4)).toEqual([223, 255, 223]); // white, pushed toward green
  });

  it('colormap 0 (full bright) is identity-ish: almost every index maps to itself', () => {
    const full = loadColormap(colormap)[0]!;
    const changed = [...full.keys()].filter((i) => full[i] !== i);
    // The few exceptions are duplicate colours: the table points them at a twin with the same RGB.
    const palette0 = loadPlaypal(playpal)[0]!;
    for (const i of changed) expect(rgb(palette0, full[i]!)).toEqual(rgb(palette0, i));
    expect(changed.length).toBeLessThanOrEqual(8);
  });

  it('gets darker down the light levels, ending in all black', () => {
    const maps = loadColormap(colormap);
    const palette0 = loadPlaypal(playpal)[0]!;
    // Total brightness of the whole palette seen through each map: never increases.
    const brightness = maps.slice(0, 32).map((map) => map.reduce((sum, c) => sum + rgb(palette0, c).reduce((a, v) => a + v, 0), 0));
    for (let m = 1; m < 32; m++) expect(brightness[m]).toBeLessThanOrEqual(brightness[m - 1]!);
    expect(new Set(maps[33])).toEqual(new Set([0])); // map 33: every colour → index 0 (black)
    expect(new Set(maps[INVERSECOLORMAP]).size).toBeGreaterThan(16); // map 32: a ramp of greys
  });
});
