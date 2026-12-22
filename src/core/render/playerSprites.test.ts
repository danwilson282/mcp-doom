import { describe, expect, it } from '@jest/globals';
import { patchLump } from '../../../test/helpers/patchBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { FRACUNIT } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { Framebuffer } from './Framebuffer';
import { initLightTables, LIGHTSEGSHIFT, MAXLIGHTSCALE } from './lighting';
import type { Colormaps } from './palette';
import { BASEYCENTER, drawPlayerSprites, type PlayerSprite, type PlayerSpritesFrame, type PlayerSpritesView } from './playerSprites';
import { FF_FULLBRIGHT, initSprites } from './sprites';
import { initViewTables } from './view';

/**
 * Two sprites, each one 10×20 picture: GUNS (colour 7) and FLSH (colour 9,
 * only its top 5 rows). Both with leftoffset −150, so at sx = 1.0 they land
 * on columns 151–160, and topoffset 0.
 */
const sprites = initSprites(
  Wad.fromBuffer(
    buildWad([
      { name: 'S_START' },
      { name: 'GUNSA0', data: patchLump({ width: 10, height: 20, leftoffset: -150, columns: Array.from({ length: 10 }, () => [{ topdelta: 0, pixels: Array<number>(20).fill(7) }]) }) },
      { name: 'FLSHA0', data: patchLump({ width: 10, height: 20, leftoffset: -150, columns: Array.from({ length: 10 }, () => [{ topdelta: 0, pixels: Array<number>(5).fill(9) }]) }) },
      { name: 'S_END' },
    ]),
  ),
  ['GUNS', 'FLSH'],
);
const GUNS = 0;
const FLSH = 1;

/** Colormap k turns every colour into 100 + k, so a pixel says which colormap drew it. */
const colormaps: Colormaps = Array.from({ length: 34 }, (_, k) => new Uint8Array(256).fill(100 + k));
const tables = initViewTables(); // 320 × 168: centery 84
const lights = initLightTables(tables.viewwidth);

const gun = (fields: Partial<PlayerSprite> = {}): PlayerSprite => ({ state: 1, sprite: GUNS, frame: 0, sx: FRACUNIT, sy: 32 * FRACUNIT, ...fields });
const OFF: PlayerSprite = { state: 0, sprite: 0, frame: 0, sx: 0, sy: 0 };

/** Draws `view` into a fresh framebuffer (filled with 5) and returns it. */
function draw(view: Partial<PlayerSpritesView>, frame: Partial<PlayerSpritesFrame> = {}): Framebuffer {
  const fb = new Framebuffer();
  fb.clear(5);
  drawPlayerSprites(
    { fb, tables, sprites, lights, colormaps, extralight: 0, fixedcolormap: null, fuzz: { pos: 0 }, ...frame },
    { psprites: [gun(), OFF], lightlevel: 112, invisibility: 0, ...view },
  );
  return fb;
}
const at = (fb: Framebuffer, x: number, y: number): number => fb.pixels[y * fb.width + x]!;
/** The colormap number the drawer used, read back from a pixel. */
const mapAt = (fb: Framebuffer, x: number, y: number): number => at(fb, x, y) - 100;

describe('drawPlayerSprites (R_DrawPlayerSprites, R_DrawPSprite)', () => {
  it('puts the picture’s hot spot sx − 160 from the centre, and its top BASEYCENTER + ½ − (sy − topoffset) above eye level', () => {
    expect(BASEYCENTER).toBe(100);
    const fb = draw({});
    // Across: 160 + (1 − 160 + 150) = 151, ten columns wide.
    expect([at(fb, 150, 20), at(fb, 151, 20), at(fb, 160, 20), at(fb, 161, 20)].map((c) => c !== 5)).toEqual([false, true, true, false]);
    // Down: texturemid = 100.5 − 32 = 68.5; top = centery 84 − 68.5 = 15.5, so rows 16–35.
    expect([at(fb, 155, 15), at(fb, 155, 16), at(fb, 155, 35), at(fb, 155, 36)].map((c) => c !== 5)).toEqual([false, true, true, false]);
  });

  it('a lower sy draws it lower: the bob and the raise move it in whole screen pixels', () => {
    const fb = draw({ psprites: [gun({ sy: 40 * FRACUNIT }), OFF] });
    expect([at(fb, 155, 23), at(fb, 155, 24)].map((c) => c !== 5)).toEqual([false, true]);
  });

  it('is lit by the player’s sector, as near as anything can be (the last scale step), plus the muzzle flash', () => {
    const band = 112 >> LIGHTSEGSHIFT; // 7
    expect(mapAt(draw({}), 155, 20)).toBe(lights.scalelight[band]![MAXLIGHTSCALE - 1]);
    expect(mapAt(draw({}), 155, 20)).toBe(9);
    expect(mapAt(draw({}, { extralight: 2 }), 155, 20)).toBe(lights.scalelight[band + 2]![MAXLIGHTSCALE - 1]);
    // From band 10 up, the nearest step is already colormap 0: a gun in a bright room looks full bright.
    expect(mapAt(draw({ lightlevel: 160 }), 155, 20)).toBe(0);
    // Past the brightest band it stays at the brightest.
    expect(mapAt(draw({ lightlevel: 255 }, { extralight: 2 }), 155, 20)).toBe(lights.scalelight[15]![MAXLIGHTSCALE - 1]);
  });

  it('a full-bright frame uses colormap 0; a fixed colormap (light amplification, invulnerability) beats the light', () => {
    expect(mapAt(draw({ psprites: [gun({ frame: FF_FULLBRIGHT }), OFF] }), 155, 20)).toBe(0);
    expect(mapAt(draw({}, { fixedcolormap: colormaps[32]! }), 155, 20)).toBe(32);
  });

  it('invisibility draws it as fuzz, until the last 128 tics, when it flickers by bit 3 of the count', () => {
    // Fuzz reads the pixel above or below and darkens it through colormap 6: the 5s become 106.
    expect(at(draw({ invisibility: 1000 }), 155, 20)).toBe(106);
    expect(at(draw({ invisibility: 104 }), 155, 20)).toBe(106); // 104 & 8
    expect(at(draw({ invisibility: 100 }), 155, 20)).not.toBe(106); // 100: bit 3 clear, drawn as usual
  });

  it('draws the weapon, then the flash over it; a layer that’s off (state 0) draws nothing', () => {
    const fb = draw({ psprites: [gun(), gun({ sprite: FLSH, frame: FF_FULLBRIGHT })] });
    expect(mapAt(fb, 155, 16)).toBe(0); // the flash's full-bright rows, on top
    expect(mapAt(fb, 155, 30)).not.toBe(0); // the gun below them
    expect(at(draw({ psprites: [OFF, OFF] }), 155, 20)).toBe(5);
  });

  it('nothing is drawn wholly off the left or right of the view', () => {
    expect(draw({ psprites: [gun({ sx: -200 * FRACUNIT }), OFF] }).pixels.every((c) => c === 5)).toBe(true);
    expect(draw({ psprites: [gun({ sx: 200 * FRACUNIT }), OFF] }).pixels.every((c) => c === 5)).toBe(true);
  });
});
