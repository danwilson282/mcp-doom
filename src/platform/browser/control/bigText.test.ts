import { expect, it } from '@jest/globals';
import { fontLumps, glyphWidth } from '../../../../test/helpers/fontWad';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { Framebuffer } from '../../../core/render/Framebuffer';
import { loadFont } from '../../../core/ui/font';
import { Wad } from '../../../core/wad';
import { drawBig } from './bigText';

it('drawBig: each pixel of a letter becomes a square', () => {
  const fb = new Framebuffer();
  fb.clear(200);
  drawBig(fb, loadFont(Wad.fromBuffer(buildWad(fontLumps()))), 50, 'B', 3);
  const inked = [...fb.pixels].flatMap((p, i) => (p === 66 ? [i] : []));
  expect(inked).toHaveLength(glyphWidth(66) * 7 * 9);
  expect(Math.floor(inked[0]! / fb.width)).toBe(50);
  expect(fb.pixels.every((p) => p === 66 || p === 200)).toBe(true); // the gaps are left alone
});
