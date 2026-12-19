import { describe, expect, it } from '@jest/globals';
import {
  COLORMAP_BYTES,
  INVERSECOLORMAP,
  loadColormap,
  loadPlaypal,
  NUMCOLORMAPS,
  NUMBONUSPALS,
  NUMPALETTES,
  NUMREDPALS,
  PALETTE_BYTES,
  RADIATIONPAL,
  STARTBONUSPALS,
  STARTREDPALS,
} from './palette';

/** A synthetic PLAYPAL: palette p, colour i is (p, i, 255 - i). */
function syntheticPlaypal(palettes = NUMPALETTES): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(palettes * PALETTE_BYTES);
  for (let p = 0; p < palettes; p++) {
    for (let i = 0; i < 256; i++) bytes.set([p, i, 255 - i], p * PALETTE_BYTES + i * 3);
  }
  return bytes;
}

describe('loadPlaypal', () => {
  it('splits the lump into 14 palettes of 256 RGB triplets', () => {
    const palettes = loadPlaypal(syntheticPlaypal());
    expect(palettes).toHaveLength(14);
    for (const palette of palettes) expect(palette).toHaveLength(768);
    expect([...palettes[0]!.subarray(0, 6)]).toEqual([0, 0, 255, 0, 1, 254]); // colours 0 and 1
    expect([...palettes[13]!.subarray(3 * 200, 3 * 200 + 3)]).toEqual([13, 200, 55]); // palette 13, colour 200
  });

  it('views the lump bytes instead of copying them', () => {
    const lump = syntheticPlaypal();
    const palettes = loadPlaypal(lump);
    expect(palettes[5]!.buffer).toBe(lump.buffer);
    expect(palettes[5]!.byteOffset).toBe(lump.byteOffset + 5 * 768);
  });

  it('rejects a lump too short for 14 palettes', () => {
    expect(() => loadPlaypal(syntheticPlaypal(13))).toThrow(/PLAYPAL.*10752.*9984/);
    expect(() => loadPlaypal(new Uint8Array(0))).toThrow(/PLAYPAL/);
  });

  it('ignores trailing bytes past the 14th palette, as vanilla does', () => {
    const lump = new Uint8Array(NUMPALETTES * PALETTE_BYTES + 100);
    expect(loadPlaypal(lump)).toHaveLength(14);
  });

  it("names the palette ranges the status bar's effects pick from (st_stuff.c)", () => {
    // 0 normal, 1–8 damage reds, 9–12 pickup golds, 13 radiation-suit green.
    expect([STARTREDPALS, NUMREDPALS, STARTBONUSPALS, NUMBONUSPALS, RADIATIONPAL]).toEqual([1, 8, 9, 4, 13]);
    expect(STARTREDPALS + NUMREDPALS).toBe(STARTBONUSPALS);
    expect(STARTBONUSPALS + NUMBONUSPALS).toBe(RADIATIONPAL);
    expect(RADIATIONPAL + 1).toBe(NUMPALETTES);
  });
});

describe('loadColormap', () => {
  /** Synthetic COLORMAP: map m sends colour i to (i + m) & 0xff. */
  function syntheticColormap(maps = 34): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(maps * COLORMAP_BYTES);
    for (let m = 0; m < maps; m++) for (let i = 0; i < 256; i++) bytes[m * 256 + i] = (i + m) & 0xff;
    return bytes;
  }

  it('splits the lump into 32 light levels plus the invulnerability and black maps', () => {
    expect([NUMCOLORMAPS, INVERSECOLORMAP, COLORMAP_BYTES]).toEqual([32, 32, 256]);
    const colormaps = loadColormap(syntheticColormap());
    expect(colormaps).toHaveLength(34);
    for (const map of colormaps) expect(map).toHaveLength(256);
    expect(colormaps[0]![10]).toBe(10);
    expect(colormaps[31]![10]).toBe(41);
    expect(colormaps[INVERSECOLORMAP]![255]).toBe(31); // (255 + 32) & 0xff
  });

  it('views the lump bytes instead of copying them', () => {
    const lump = syntheticColormap();
    expect(loadColormap(lump)[33]!.buffer).toBe(lump.buffer);
  });

  it('rejects a lump too short for 34 maps', () => {
    expect(() => loadColormap(syntheticColormap(33))).toThrow(/COLORMAP.*8704.*8448/);
  });
});
