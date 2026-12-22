import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { Wad } from '../wad/Wad';
import { loadPnames, loadTextures, parseTextureLump } from './textures';

function readWad(path: string): Wad {
  return Wad.fromBuffer(new Uint8Array(readFileSync(path)).buffer);
}

/** freedoom2's wall textures: a Doom II-style IWAD, everything in TEXTURE1. */
describeIfWad('freedoom2.wad', 'wall textures (freedoom2.wad)', (wadPath) => {
  const wad = readWad(wadPath);
  const textures = loadTextures(wad);
  const byName = (name: string) => textures.textures[textures.numForName(name)]!;

  it('has 963 textures from TEXTURE1 alone, built from 1054 patch names', () => {
    expect(wad.findLumpIndex('TEXTURE2')).toBe(-1);
    expect(textures.textures).toHaveLength(963);
    expect(loadPnames(wad.getLump('PNAMES'))).toHaveLength(1054);
  });

  it('starts with AASHITTY, the texture "-" shadows', () => {
    expect(textures.textures[0]!.name).toBe('AASHITTY');
    expect(textures.checkNumForName('-')).toBe(0);
  });

  it('measures "-" as AASHITTY: 64 tall (what raise-to-texture sees on a side with no lower texture)', () => {
    expect(textures.heightOf('-') / 0x10000).toBe(64);
  });

  it('knows the dimensions and patch counts of well-known textures', () => {
    const dims = (name: string) => {
      const { width, height, patches } = byName(name);
      return { width, height, patches: patches.length };
    };
    expect(dims('STARTAN3')).toEqual({ width: 128, height: 128, patches: 2 });
    expect(dims('BIGDOOR1')).toEqual({ width: 128, height: 96, patches: 5 });
    expect(dims('DOOR3')).toEqual({ width: 64, height: 72, patches: 1 });
    expect(dims('SKY1')).toEqual({ width: 256, height: 128, patches: 1 });
    expect(dims('CRATWIDE')).toEqual({ width: 128, height: 128, patches: 21 });
  });

  it('SAW2 is 72 wide: it wraps at 64, so its last 8 columns never reach a wall', () => {
    expect(byName('SAW2').width).toBe(72);
    expect(byName('SAW2').widthmask).toBe(63);
  });

  it('composites every texture: each column is exactly `height` bytes', () => {
    textures.textures.forEach(({ width, height }, tex) => {
      expect(textures.composite(tex)).toHaveLength(width * height);
      expect(textures.getTextureColumn(tex, width - 1)).toHaveLength(height);
    });
  });

  it('a multi-patch composite is mostly covered: patches fill CRATWIDE', () => {
    const block = textures.composite(textures.numForName('CRATWIDE'));
    // Index 0 is black: a few dark pixels are fine, a hole the size of a patch is not.
    const zeros = block.filter((p) => p === 0).length;
    expect(zeros / block.length).toBeLessThan(0.05);
  });
});

/** freedoom1: a Doom-style IWAD, with the registered episodes' textures in TEXTURE2. */
describeIfWad('freedoom1.wad', 'wall textures (freedoom1.wad)', (wadPath) => {
  const wad = readWad(wadPath);
  const textures = loadTextures(wad);

  it('numbers TEXTURE1 first, then TEXTURE2', () => {
    expect(wad.findLumpIndex('TEXTURE2')).toBeGreaterThan(0);
    expect(textures.textures).toHaveLength(963);
    const texture1 = parseTextureLump(wad.getLump('TEXTURE1'), 'TEXTURE1');
    const texture2 = parseTextureLump(wad.getLump('TEXTURE2'), 'TEXTURE2');
    expect(texture1.length + texture2.length).toBe(963);
    // TEXTURE2's first texture comes right after TEXTURE1's last.
    expect(textures.textures[texture1.length - 1]!.name).toBe(texture1.at(-1)!.name);
    expect(textures.textures[texture1.length]!.name).toBe(texture2[0]!.name);
  });
});
