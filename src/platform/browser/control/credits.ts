// The last screen of a replay, and so of its video: what this is, and where
// to find it.
import type { Framebuffer } from '../../../core/render/Framebuffer';
import type { Font } from '../../../core/ui/font';
import { drawBig } from './bigText';

const TITLE = 'MCP-Doom';
/** Without the https://, which nobody types. */
const ADDRESS = 'github.com/danwilson282/mcp-doom';
const TITLE_SIZE = 4;
const TITLE_Y = 70;
const BLACK = 0;

/** The title, in the game's font. */
export function drawCredits(fb: Framebuffer, font: Font): void {
  fb.clear(BLACK);
  drawBig(fb, font, TITLE_Y, TITLE, TITLE_SIZE);
}

/** The address, under it. Someone has to read it off a video and type it, so it's not in the game's font, which is all capitals and hard to read this small. */
export function drawAddress(ctx: CanvasRenderingContext2D): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#ddd';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(width / 24)}px "Courier New", monospace`;
  ctx.fillText(ADDRESS, width / 2, height * 0.62, width * 0.9);
}
