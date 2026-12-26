// The game's font, enlarged: it only comes in one size.
import { Framebuffer } from '../../../core/render/Framebuffer';
import { drawText, type Font, textWidth } from '../../../core/ui/font';

/** No letter is drawn in it: a colour to tell the gaps by. */
const GAP = 251;

/** `text`, `size` times as big, in the middle. */
export function drawBig(fb: Framebuffer, font: Font, y: number, text: string, size: number): void {
  const small = new Framebuffer(textWidth(font, text) + 1, font.height + 1);
  small.clear(GAP);
  drawText(small, font, 0, 0, text);
  const left = Math.floor((fb.width - size * small.width) / 2);
  small.pixels.forEach((color, i) => {
    if (color !== GAP) fb.fillRect(left + size * (i % small.width), y + size * Math.floor(i / small.width), size, size, color);
  });
}
