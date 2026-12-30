// The last screen of a replay, and so of its video: what this is, and where
// to find it.
import type { Framebuffer } from '../../../core/render/Framebuffer';
import type { Font } from '../../../core/ui/font';
import { drawBig } from './bigText';

const TITLE = 'MCP-Doom';
/** Where to play it, and where the code is, and how far down each goes. Without the https://, which nobody types. */
const ADDRESSES = [
  ['mcp-doom.dms-corporate.co.uk', 0.62],
  ['github.com/danwilson282/mcp-doom', 0.71],
] as const;
const TITLE_SIZE = 4;
const TITLE_Y = 70;
const BLACK = 0;

/** The title, in the game's font. */
export function drawCredits(fb: Framebuffer, font: Font): void {
  fb.clear(BLACK);
  drawBig(fb, font, TITLE_Y, TITLE, TITLE_SIZE);
}

/** The addresses, under it. Someone has to read them off a video and type them, so they're not in the game's font, which is all capitals and hard to read this small. */
export function drawAddresses(ctx: CanvasRenderingContext2D): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#ddd';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(width / 24)}px "Courier New", monospace`;
  for (const [address, down] of ADDRESSES) ctx.fillText(address, width / 2, height * down, width * 0.9);
}
