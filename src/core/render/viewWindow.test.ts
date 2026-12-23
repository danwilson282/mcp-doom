import { describe, expect, it } from '@jest/globals';
import { solidPatchLump } from '../../../test/helpers/patchBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { Wad } from '../wad/Wad';
import { FLATSIZE } from './flats';
import { Framebuffer } from './Framebuffer';
import { drawViewBorder, loadViewBorder, viewWindow } from './viewWindow';

describe('viewWindow (R_ExecuteSetViewSize, R_InitBuffer)', () => {
  it('32 columns a block, rows to match in eights, centred above the status bar', () => {
    const table = [3, 4, 5, 6, 7, 8, 9, 10, 11].map((blocks) => {
      const { x, y, width, height } = viewWindow(blocks);
      return `${blocks}: ${width}x${height} at ${x},${y}`;
    });
    expect(table).toEqual([
      '3: 96x48 at 112,60',
      '4: 128x64 at 96,52',
      '5: 160x80 at 80,44',
      '6: 192x96 at 64,36',
      '7: 224x112 at 48,28',
      '8: 256x128 at 32,20',
      '9: 288x144 at 16,12',
      '10: 320x168 at 0,0',
      '11: 320x200 at 0,0', // the whole screen, no status bar
    ]);
  });
});

describe('Framebuffer#subview', () => {
  it('is the same pixels, counted from another corner', () => {
    const fb = new Framebuffer();
    const view = fb.subview(32, 20);
    view.setPixel(0, 0, 7);
    view.fillRect(2, 1, 3, 1, 8);
    expect([fb.getPixel(32, 20), fb.getPixel(34, 21), fb.getPixel(36, 21), fb.getPixel(37, 21)]).toEqual([7, 8, 8, 0]);
    expect([view.width, view.height]).toEqual([320, 180]);
  });
});

describe('drawViewBorder (R_FillBackScreen)', () => {
  /** A flat whose every pixel is `color`, but for its corner. */
  const flat = (color: number): Uint8Array => new Uint8Array(FLATSIZE).fill(color).fill(99, 0, 1);
  const NAMES = ['BRDR_T', 'BRDR_B', 'BRDR_L', 'BRDR_R', 'BRDR_TL', 'BRDR_TR', 'BRDR_BL', 'BRDR_BR'];
  const wad = Wad.fromBuffer(
    buildWad([
      { name: 'F_START' },
      { name: 'GRNROCK', data: flat(50) },
      { name: 'FLOOR7_2', data: flat(60) },
      { name: 'F_END' },
      ...NAMES.map((name, i) => ({ name, data: solidPatchLump(8, 8, i + 1) })),
    ]),
  );

  it('tiles a flat above the status bar, with a frame round the view', () => {
    const fb = new Framebuffer();
    drawViewBorder(fb, loadViewBorder(wad, true), viewWindow(8)); // 256×128 at 32,20
    expect([fb.getPixel(0, 0), fb.getPixel(1, 1), fb.getPixel(64, 64), fb.getPixel(1, 167), fb.getPixel(1, 168)]).toEqual([99, 50, 99, 50, 0]);
    const around = [[100, 12], [100, 148], [24, 60], [288, 60], [24, 12], [288, 12], [24, 148], [288, 148]];
    expect(around.map(([x, y]) => fb.getPixel(x!, y!))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('ExMy WADs use another flat', () => {
    const fb = new Framebuffer();
    drawViewBorder(fb, loadViewBorder(wad, false), viewWindow(3));
    expect(fb.getPixel(1, 1)).toBe(60);
  });

  it('a full-width view has none', () => {
    const fb = new Framebuffer();
    drawViewBorder(fb, loadViewBorder(wad, true), viewWindow(10));
    expect(fb.hash()).toBe(new Framebuffer().hash());
  });
});
