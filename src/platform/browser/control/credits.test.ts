import { expect, it } from '@jest/globals';
import { fontLumps } from '../../../../test/helpers/fontWad';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { Framebuffer } from '../../../core/render/Framebuffer';
import { loadFont } from '../../../core/ui/font';
import { Wad } from '../../../core/wad';
import { drawAddress, drawCredits } from './credits';

it('the last screen: a big title on black, clear of the edges', () => {
  const fb = new Framebuffer();
  fb.clear(200);
  drawCredits(fb, loadFont(Wad.fromBuffer(buildWad(fontLumps()))));
  expect(fb.pixels).not.toContain(200);
  const columns = [...fb.pixels].flatMap((p, i) => (p === 0 ? [] : [i % fb.width]));
  expect(Math.min(...columns)).toBeGreaterThanOrEqual(8);
  expect(Math.max(...columns)).toBeLessThan(fb.width - 8);
});

it('the address: in the middle, below the title, and never wider than the picture', () => {
  const written: unknown[][] = [];
  const ctx = { canvas: { width: 960, height: 720 }, fillText: (...args: unknown[]) => void written.push(args) };
  drawAddress(ctx as unknown as CanvasRenderingContext2D); // only what we use of it
  expect(written).toEqual([['github.com/danwilson282/mcp-doom', 480, expect.any(Number), 864]]);
  expect(written[0]![2]).toBeGreaterThan(((70 + 4 * 8) * 720) / 200);
});
