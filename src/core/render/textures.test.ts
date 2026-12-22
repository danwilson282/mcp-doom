import { describe, expect, it } from '@jest/globals';
import {
  type MapTextureSpec,
  patchLump,
  pnamesLump,
  solidPatchLump,
  textureLump,
} from '../../../test/helpers/patchBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { FRACUNIT } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { loadPnames, loadTextures, parseTextureLump, widthMaskOf } from './textures';

describe('loadPnames: the patch name list', () => {
  it('reads the count, then one 8-byte name per patch, in order', () => {
    expect(loadPnames(pnamesLump(['WALL00_1', 'SW1', 'LITE5']))).toEqual(['WALL00_1', 'SW1', 'LITE5']);
  });

  it('upper-cases names, as R_InitTextures does before looking them up', () => {
    expect(loadPnames(pnamesLump(['wall1', 'Brick']))).toEqual(['WALL1', 'BRICK']);
  });

  it('rejects a lump shorter than its count says', () => {
    expect(() => loadPnames(pnamesLump(['A', 'B']).subarray(0, 4 + 8))).toThrow(/PNAMES/);
  });
});

describe('parseTextureLump: TEXTURE1/TEXTURE2 recipes (maptexture_t, mappatch_t)', () => {
  const lump = textureLump([
    { name: 'AASHITTY', width: 64, height: 64, patches: [{ originx: 0, originy: 0, patch: 0 }] },
    {
      name: 'BIGDOOR1',
      width: 128,
      height: 96,
      masked: true,
      patches: [
        { originx: 0, originy: 0, patch: 1 },
        { originx: 64, originy: -8, patch: 2 },
      ],
    },
  ]);

  it('reads every texture: name, size and each patch placement (origin + PNAMES number)', () => {
    expect(parseTextureLump(lump, 'TEXTURE1')).toEqual([
      { name: 'AASHITTY', masked: false, width: 64, height: 64, patches: [{ originx: 0, originy: 0, patch: 0 }] },
      {
        name: 'BIGDOOR1',
        masked: true,
        width: 128,
        height: 96,
        patches: [
          { originx: 0, originy: 0, patch: 1 },
          { originx: 64, originy: -8, patch: 2 },
        ],
      },
    ]);
  });

  it('follows the offset table: textures may be stored in any order', () => {
    // Swap the two offsets: the directory order wins, not the byte order.
    const swapped = lump.slice();
    const view = new DataView(swapped.buffer);
    const first = view.getInt32(4, true);
    view.setInt32(4, view.getInt32(8, true), true);
    view.setInt32(8, first, true);
    expect(parseTextureLump(swapped, 'TEXTURE1').map((t) => t.name)).toEqual(['BIGDOOR1', 'AASHITTY']);
  });

  it('rejects an offset past the end of the lump, naming the lump', () => {
    const bad = lump.slice();
    new DataView(bad.buffer).setInt32(8, bad.length, true);
    expect(() => parseTextureLump(bad, 'TEXTURE2')).toThrow(/TEXTURE2/);
  });
});

describe('widthMaskOf: how far a texture repeats sideways', () => {
  it('is width − 1 for a power-of-2 width', () => {
    expect(widthMaskOf(64)).toBe(63);
    expect(widthMaskOf(128)).toBe(127);
    expect(widthMaskOf(256)).toBe(255);
  });

  it('rounds DOWN to a power of 2 for other widths: the rest of the texture never repeats', () => {
    expect(widthMaskOf(96)).toBe(63);
    expect(widthMaskOf(200)).toBe(127);
    expect(widthMaskOf(8)).toBe(7);
    expect(widthMaskOf(1)).toBe(0);
  });
});

/**
 * A tiny IWAD with three patches and three textures across TEXTURE1 and
 * TEXTURE2 (plus any extras). Patch WALL is 4×4 solid 1s. Patch GRATE is
 * 2×6: column 0 has rows 0–1 and 4–5 (a gap at 2–3), column 1 is solid 3s.
 * Patch RAMP is 1×4: 5, 6, 7, 8 from the top.
 */
function texturesWad(extraTexture1: MapTextureSpec[] = []): Wad {
  return Wad.fromBuffer(
    buildWad([
      { name: 'PNAMES', data: pnamesLump(['WALL', 'grate', 'RAMP']) },
      {
        name: 'TEXTURE1',
        data: textureLump([
          { name: 'AASHITTY', width: 4, height: 4, patches: [{ originx: 0, originy: 0, patch: 0 }] },
          {
            // WALL fills columns 0–3; GRATE goes on top at (3, 1): its column 0
            // over WALL's column 3 (the gap lets WALL show through), its column 1
            // in column 4, and its last row hangs off the bottom. Columns 5–7: nothing.
            name: 'COMBO',
            width: 8,
            height: 6,
            patches: [
              { originx: 0, originy: 0, patch: 0 },
              { originx: 3, originy: 1, patch: 1 },
            ],
          },
          ...extraTexture1,
        ]),
      },
      { name: 'TEXTURE2', data: textureLump([{ name: 'Lower', width: 4, height: 4, patches: [{ originx: 0, originy: 0, patch: 0 }] }]) },
      { name: 'P_START' },
      { name: 'WALL', data: solidPatchLump(4, 4, 1) },
      {
        name: 'GRATE',
        data: patchLump({
          width: 2,
          height: 6,
          columns: [
            [
              { topdelta: 0, pixels: [2, 2] },
              { topdelta: 4, pixels: [2, 2] },
            ],
            [{ topdelta: 0, pixels: [3, 3, 3, 3, 3, 3] }],
          ],
        }),
      },
      { name: 'RAMP', data: patchLump({ width: 1, height: 4, columns: [[{ topdelta: 0, pixels: [5, 6, 7, 8] }]] }) },
      { name: 'P_END' },
    ]),
  );
}

describe('loadTextures: every texture, by number and by name (R_InitTextures)', () => {
  const textures = loadTextures(texturesWad());

  it('numbers TEXTURE1 first, then TEXTURE2, in lump order', () => {
    expect(textures.textures.map((t) => t.name)).toEqual(['AASHITTY', 'COMBO', 'Lower']);
    expect(textures.textures.map((t) => t.widthmask)).toEqual([3, 7, 3]);
  });

  it('keeps each placed patch\'s PNAMES name, for display', () => {
    expect(textures.textures[1]!.patchNames).toEqual(['WALL', 'GRATE']);
  });

  it('looks names up case-insensitively, like strncasecmp', () => {
    expect(textures.checkNumForName('COMBO')).toBe(1);
    expect(textures.checkNumForName('combo')).toBe(1);
    expect(textures.checkNumForName('LOWER')).toBe(2);
  });

  it('maps "-" (no texture) to 0, so texture 0 can never be put on a wall', () => {
    expect(textures.checkNumForName('-')).toBe(0);
    expect(textures.textures[0]!.name).toBe('AASHITTY');
  });

  it('heightOf: a texture\'s height by name, in fixed point (textureheight[], for the sim)', () => {
    expect(textures.heightOf('COMBO')).toBe(6 * FRACUNIT);
    expect(textures.heightOf('lower')).toBe(textures.textures[2]!.height * FRACUNIT);
    expect(() => textures.heightOf('NOPE')).toThrow(/NOPE/);
  });

  it('VANILLA QUIRK: heightOf("-") is texture 0\'s height, since "-" is texture 0', () => {
    expect(textures.heightOf('-')).toBe(4 * FRACUNIT);
  });

  it('returns -1 for an unknown name; numForName throws instead (R_TextureNumForName)', () => {
    expect(textures.checkNumForName('NOPE')).toBe(-1);
    expect(() => textures.numForName('NOPE')).toThrow(/NOPE/);
    expect(textures.numForName('COMBO')).toBe(1);
  });

  it('a name used twice finds the first, as R_CheckTextureNumForName\'s loop from 0 does', () => {
    const dup = { name: 'COMBO', width: 4, height: 4, patches: [{ originx: 0, originy: 0, patch: 0 }] };
    expect(loadTextures(texturesWad([dup])).checkNumForName('COMBO')).toBe(1);
  });

  it('textureHeight is the height in map units, fixed (textureheight[])', () => {
    expect(textures.textureHeight(1)).toBe(textures.textures[1]!.height * FRACUNIT);
  });

  it('refuses a texture whose patch is not in the WAD, naming both', () => {
    const wad = Wad.fromBuffer(
      buildWad([
        { name: 'PNAMES', data: pnamesLump(['GONE']) },
        { name: 'TEXTURE1', data: textureLump([{ name: 'BROKEN', width: 4, height: 4, patches: [{ originx: 0, originy: 0, patch: 0 }] }]) },
      ]),
    );
    expect(() => loadTextures(wad)).toThrow(/BROKEN.*GONE/);
  });

  it('refuses a patch number outside PNAMES', () => {
    const bad = { name: 'BADNUM', width: 4, height: 4, patches: [{ originx: 0, originy: 0, patch: 7 }] };
    expect(() => loadTextures(texturesWad([bad]))).toThrow(/BADNUM.*7/);
  });
});

describe('getTextureColumn: a column of a composited texture (R_GenerateComposite, R_GetColumn)', () => {
  const textures = loadTextures(texturesWad());
  const column = (tex: number, col: number): number[] => [...textures.getTextureColumn(tex, col)];

  it('a single-patch texture: each column is the patch column, `height` bytes long', () => {
    for (let col = 0; col < 4; col++) expect(column(0, col)).toEqual([1, 1, 1, 1]);
  });

  it('a multi-patch texture: later patches draw over earlier ones, and gaps let them show through', () => {
    // Rows top to bottom. Uncovered pixels are 0.
    expect(column(1, 0)).toEqual([1, 1, 1, 1, 0, 0]); // WALL only
    expect(column(1, 3)).toEqual([1, 2, 2, 1, 0, 2]); // WALL, then GRATE col 0 from row 1: rows 3–4 are its gap
    expect(column(1, 4)).toEqual([0, 3, 3, 3, 3, 3]); // GRATE col 1 from row 1; its 6th pixel is clipped off the bottom
    expect(column(1, 5)).toEqual([0, 0, 0, 0, 0, 0]); // no patch covers columns 5–7
  });

  it('wraps the column with widthmask: walls repeat the texture sideways', () => {
    expect(column(1, 8 + 4)).toEqual(column(1, 4)); // 8 wide, mask 7: 12 & 7 = 4
    expect(column(1, 8 * 5 + 3)).toEqual(column(1, 3));
    expect(column(1, -1)).toEqual(column(1, 7)); // negative offsets wrap too (two's complement)
  });

  it('VANILLA QUIRK: a texture whose width is not a power of 2 never shows its right-hand columns', () => {
    // A 6-wide texture wraps at 4 (mask 3): asking for column 4 gives column 0.
    const t = loadTextures(texturesWad([{ name: 'SIX', width: 6, height: 4, patches: [{ originx: 4, originy: 0, patch: 1 }] }]));
    const six = t.numForName('SIX');
    expect(t.textures[six]!.widthmask).toBe(3);
    expect([...t.getTextureColumn(six, 4)]).toEqual([...t.getTextureColumn(six, 0)]);
    expect([...t.getTextureColumn(six, 4)]).toEqual([0, 0, 0, 0]); // GRATE, at columns 4–5, is never seen
  });

  it('composites a texture once, on first use, then serves the cache', () => {
    const a = textures.getTextureColumn(1, 2);
    const b = textures.getTextureColumn(1, 2);
    expect(b.buffer).toBe(a.buffer);
    expect(b.byteOffset).toBe(a.byteOffset);
  });

  it('VANILLA QUIRK: a post that starts above the top keeps its top pixels, not its bottom ones', () => {
    // RAMP (5, 6, 7, 8) at originy −2 over WALL. Correct clipping would drop
    // the 2 rows above the top and show 7, 8. R_DrawColumnInCache shortens
    // the copy by 2 but still copies from the post's start: 5, 6.
    const t = loadTextures(
      texturesWad([
        {
          name: 'HIGH',
          width: 1,
          height: 4,
          patches: [
            { originx: 0, originy: 0, patch: 0 },
            { originx: 0, originy: -2, patch: 2 },
          ],
        },
      ]),
    );
    expect([...t.getTextureColumn(t.numForName('HIGH'), 0)]).toEqual([5, 6, 1, 1]);
  });
});

describe('getMaskedColumn: a see-through column, as posts (R_GenerateLookup, R_GetColumn for masked walls)', () => {
  // MIDGRATE is GRATE alone, placed 2 rows down: a one-patch texture, as
  // every railing and grate in the IWADs is.
  const t = loadTextures(
    texturesWad([{ name: 'MIDGRATE', width: 2, height: 8, patches: [{ originx: 0, originy: 2, patch: 1 }] }]),
  );
  const grate = t.numForName('MIDGRATE');
  const posts = (tex: number, col: number) => t.getMaskedColumn(tex, col).map((p) => [p.topdelta, [...p.pixels]]);

  it("a column one patch covers is that patch's own column: its posts, gaps and all", () => {
    expect(posts(grate, 0)).toEqual([
      [0, [2, 2]],
      [4, [2, 2]],
    ]);
    expect(posts(grate, 1)).toEqual([[0, [3, 3, 3, 3, 3, 3]]]);
  });

  it("VANILLA QUIRK: the patch's originy is ignored: the posts start at row 0, not 2", () => {
    // The composite has GRATE 2 rows down; the masked column is the raw patch.
    expect([...t.getTextureColumn(grate, 0)]).toEqual([0, 0, 2, 2, 0, 0, 2, 2]);
    expect(t.getMaskedColumn(grate, 0)[0]!.topdelta).toBe(0);
  });

  it('wraps with widthmask, like getTextureColumn', () => {
    expect(posts(grate, 2 + 1)).toEqual(posts(grate, 1));
    expect(posts(grate, -2)).toEqual(posts(grate, 0));
  });

  it("a column two patches overlap: the composite as one solid post (vanilla's medusa garbage, our stand-in)", () => {
    // COMBO column 3: WALL and GRATE. Vanilla would read the composite's
    // bytes as post headers; we draw the composite column, unbroken.
    const combo = t.numForName('COMBO');
    expect(posts(combo, 3)).toEqual([[0, [1, 2, 2, 1, 0, 2]]]);
    expect(posts(combo, 0)).toEqual([[0, [1, 1, 1, 1]]]); // WALL alone: its own post
  });

  it('a column no patch covers has no posts: nothing is drawn there', () => {
    expect(t.getMaskedColumn(t.numForName('COMBO'), 5)).toEqual([]);
  });
});
