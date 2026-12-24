// Captions: the agent's comments, drawn into the picture itself, in the
// game's own font. In the picture, not over it, so that whatever captures the
// canvas captures them too. The original's messages work much the same
// (hu_stuff.c): a line at the top, and a counter until it goes.
import { CAPTION_SHORTEST, CAPTION_TICS } from '../../../agent/config/limits';
import type { Framebuffer } from '../../../core/render/Framebuffer';
import { drawText, type Font, textWidth } from '../../../core/ui/font';

/**
 * Which comment is showing. It counts tics of real time, not the game's: the
 * game stands still while the agent thinks, and a caption shouldn't.
 */
export class Captions {
  shown: string | null = null;
  private age = 0;
  private waiting: string[] = [];

  /** Shows `text` now, or once the one that's up has had time to be read. */
  add(text: string): void {
    this.waiting.push(text);
    this.next();
  }

  /** Call 35 times a second. */
  tick(): void {
    this.age++;
    if (this.age >= CAPTION_TICS) this.shown = null;
    this.next();
  }

  clear(): void {
    this.shown = null;
    this.waiting = [];
  }

  private next(): void {
    if (this.waiting.length === 0 || (this.shown !== null && this.age < CAPTION_SHORTEST)) return;
    this.shown = this.waiting.shift()!;
    this.age = 0;
  }
}

/** The same words in letters the font has: it stops at `_`, so there are no accents, curly quotes or emoji. */
export const plain = (text: string): string =>
  text
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .normalize('NFD') // é becomes e and an accent, and the accent goes with the rest
    .replace(/[^ -_a-z]/g, '')
    .replace(/ +/g, ' ')
    .trim();

/** `text` in lines no wider than `width` pixels, broken between words where it can be. */
export function wrap(font: Font, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (textWidth(font, longer) <= width) {
      line = longer;
      continue;
    }
    if (line) lines.push(line);
    // A word that's too long by itself: as many letters as fit, line by line.
    while (textWidth(font, word) > width) {
      let n = word.length - 1;
      while (n > 1 && textWidth(font, word.slice(0, n)) > width) n--;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Below the game's own messages, which are on the top line. */
const TOP = 12;
const PADDING = 3;
const LINE_GAP = 2;
const BLACK = 0;

/** Draws `text` across the top of the picture, on black, so that it can be read over anything. */
export function drawCaption(fb: Framebuffer, font: Font, text: string): void {
  const lines = wrap(font, plain(text), fb.width - 40);
  if (lines.length === 0) return;
  const pitch = font.height + LINE_GAP;
  const widest = Math.max(...lines.map((line) => textWidth(font, line)));
  fb.fillRect(Math.floor((fb.width - widest) / 2) - PADDING, TOP, widest + 2 * PADDING, lines.length * pitch - LINE_GAP + 2 * PADDING, BLACK);
  lines.forEach((line, i) => drawText(fb, font, Math.floor((fb.width - textWidth(font, line)) / 2), TOP + PADDING + i * pitch, line));
}
