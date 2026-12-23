import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { fontLumps, glyphWidth } from '../../../test/helpers/fontWad';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { Framebuffer } from '../render/Framebuffer';
import { Wad } from '../wad/Wad';
import { drawText, loadFont, textWidth } from './font';

const font = loadFont(Wad.fromBuffer(buildWad(fontLumps())));
const w = (s: string): number => [...s].reduce((sum, c) => sum + glyphWidth(c.charCodeAt(0)), 0);

/** The characters drawn along the row 3 below `y`, each with its first x: the fake font's colours are its codes. */
function readBack(fb: Framebuffer, y: number): string {
  const row = [...fb.pixels.subarray((y + 3) * 320, (y + 4) * 320)];
  return row.flatMap((c, x) => (c && c !== row[x - 1] ? [`${String.fromCharCode(c)}@${x}`] : [])).join(' ');
}

describe('loadFont (HU_Init)', () => {
  it('has a picture for each character from ! (33) to _ (95)', () => {
    expect(font.glyphs).toHaveLength(63);
    expect(font.glyphs[0]!.width).toBe(glyphWidth(33));
    expect(font.height).toBe(7);
  });

  it('names the missing lump if a WAD has no font', () => {
    expect(() => loadFont(Wad.fromBuffer(buildWad([])))).toThrow(/STCFN033/);
  });
});

describe('textWidth (M_StringWidth)', () => {
  it('adds up the letters’ widths, 4 for a space or anything the font doesn’t have', () => {
    expect(textWidth(font, '')).toBe(0);
    expect(textWidth(font, 'HI')).toBe(w('HI'));
    expect(textWidth(font, 'HI !')).toBe(w('HI') + 4 + w('!'));
    expect(textWidth(font, 'é~')).toBe(8);
  });

  it('measures small letters as the capitals they’re drawn as', () => {
    expect(textWidth(font, 'Door')).toBe(textWidth(font, 'DOOR'));
  });
});

describe('drawText (HUlib_drawTextLine)', () => {
  it('stamps each letter where the last one ended, in capitals, and returns where it stopped', () => {
    const fb = new Framebuffer();
    const end = drawText(fb, font, 10, 20, 'Hi !');
    expect(readBack(fb, 20)).toBe(`H@10 I@${10 + w('H')} !@${10 + w('HI') + 4}`);
    expect(end).toBe(10 + textWidth(font, 'HI !'));
  });

  it('leaves what’s behind the letters showing through their gaps', () => {
    const fb = new Framebuffer();
    fb.clear(9);
    drawText(fb, font, 0, 0, 'A'); // only its left column has pixels
    expect([...fb.pixels.subarray(0, 3)]).toEqual([65, 9, 9]);
  });

  it('stops at the first letter that would stick out of the right edge', () => {
    const fb = new Framebuffer();
    const x = 320 - w('B') - w('C') + 1; // room for the B, one short for the C
    expect(drawText(fb, font, x, 0, 'BC!')).toBe(x + w('B'));
    expect(readBack(fb, 0)).toBe(`B@${x}`);
  });

  it('centres with textWidth: the same gap on both sides', () => {
    const fb = new Framebuffer();
    const text = 'BCD';
    const x = (320 - textWidth(font, text)) >> 1;
    expect(Math.abs(320 - drawText(fb, font, x, 0, text) - x)).toBeLessThanOrEqual(1);
  });
});

describeIfWad('freedoom2.wad', 'the real font', (wadPath) => {
  it('draws a message, 7 pixels high, the same pixels every time', () => {
    const real = loadFont(Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer));
    const fb = new Framebuffer();
    const text = 'Picked up a health bonus.';
    expect(drawText(fb, real, 0, 0, text)).toBe(textWidth(real, text));
    const rows = Array.from({ length: 200 }, (_, y) => y).filter((y) => fb.pixels.subarray(y * 320, (y + 1) * 320).some(Boolean));
    expect([rows[0], rows.at(-1)]).toEqual([0, 6]);
    expect([textWidth(real, text), fb.hash()]).toMatchInlineSnapshot(`
[
  175,
  802256708,
]
`);
  });
});
