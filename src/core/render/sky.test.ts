import { describe, expect, it } from '@jest/globals';
import { ANG45, ANG90, ANG180, ANG270 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { ANGLETOSKYSHIFT, SKYFLATNAME, skyColumn, SKYTEXTUREMID, skyTextureName, skyTextureNum } from './sky';
import type { Textures } from './textures';

describe('the sky constants (R_InitSkyMap)', () => {
  it('F_SKY1 marks a sky ceiling; the sky\'s row 100 sits at eye level; 10 angle bits pick its column', () => {
    expect(SKYFLATNAME).toBe('F_SKY1');
    expect(SKYTEXTUREMID).toBe(100 * FRACUNIT);
    expect(ANGLETOSKYSHIFT).toBe(22);
  });
});

describe('skyColumn: the sky texture column a view angle looks at', () => {
  it('a full turn is 1024 columns: east 0, north 256, west 512, south 768', () => {
    expect([0, ANG90, ANG180, ANG270].map((a) => skyColumn(a))).toEqual([0, 256, 512, 768]);
    expect(skyColumn(ANG45)).toBe(128);
    expect(skyColumn(0xffffffff)).toBe(1023);
  });

  it('adds the column\'s offset to the facing, wrapping round 360°', () => {
    expect(skyColumn(ANG90, ANG45)).toBe(384);
    // Facing south-east (315°), a column looking 90° to its left sees 405°,
    // which is 45° once round: past 1023, back to 128.
    expect(skyColumn(ANG270 + ANG45, ANG90)).toBe(128);
  });

  it('turning by a quarter shifts every column by 256: a 256-wide sky repeats exactly 4 times', () => {
    for (const a of [0, 12345678, ANG45 + 99, 0xfedcba98]) {
      expect((skyColumn(a, ANG90) - skyColumn(a)) & 1023).toBe(256);
      expect(skyColumn(a, ANG90) & 255).toBe(skyColumn(a) & 255);
    }
  });
});

describe('skyTextureName: which sky a map has (G_DoLoadLevel)', () => {
  it('MAPxx: SKY1 up to MAP11, SKY2 up to MAP20, SKY3 after', () => {
    const names = ['MAP01', 'MAP11', 'MAP12', 'MAP20', 'MAP21', 'MAP32'].map(skyTextureName);
    expect(names).toEqual(['SKY1', 'SKY1', 'SKY2', 'SKY2', 'SKY3', 'SKY3']);
  });

  it('ExMy: the episode\'s sky, SKY1 to SKY4, whatever the map', () => {
    expect(['E1M1', 'E2M9', 'E3M3', 'E4M8'].map(skyTextureName)).toEqual(['SKY1', 'SKY2', 'SKY3', 'SKY4']);
  });

  it('any case; a name that\'s neither gets SKY1', () => {
    expect(skyTextureName('map15')).toBe('SKY2');
    expect(skyTextureName('START')).toBe('SKY1');
  });
});

describe('skyTextureNum: the map\'s sky as a texture number', () => {
  const textures = {
    checkNumForName: (name: string) => ['AASHITTY', 'SKY1', 'SKY2'].indexOf(name),
  } satisfies Pick<Textures, 'checkNumForName'>;

  it('looks the map\'s sky up in the textures', () => {
    expect([skyTextureNum(textures, 'MAP01'), skyTextureNum(textures, 'MAP12')]).toEqual([1, 2]);
  });

  it('−1 when the WAD has no such texture (vanilla quits: "R_TextureNumForName: SKY3 not found")', () => {
    expect(skyTextureNum(textures, 'MAP21')).toBe(-1);
  });
});
