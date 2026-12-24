// Captions: the agent's comments, drawn into the picture itself, in the
// game's own font. In the picture, not over it, so that whatever captures the
// canvas captures them too. The original's messages work much the same
// (hu_stuff.c): a line at the top, and a counter until it goes.
import { CAPTION_LATEST, CAPTION_SHORTEST, CAPTION_TICS } from '../../../agent/config/limits';
import type { Framebuffer } from '../../../core/render/Framebuffer';
import { drawText, type Font, textWidth } from '../../../core/ui/font';
import { ST_Y } from '../../../core/ui/statusbar';

/** What the two boxes say: the one at the top, and the one at the bottom. Null is empty. */
type Shown = readonly [top: string | null, bottom: string | null];

/** `age` is in tics: since it was shown, or while it waits, since its moment. */
interface Aged {
  readonly text: string;
  readonly age: number;
}

/**
 * Which comments are showing. Each goes up at its moment, in whichever box is
 * free, and stays there long enough to read. An agent can say more than anyone
 * could read. Then some are left out, so that the rest still go with what's
 * happening. (They're all in the journal.)
 *
 * It counts tics of real time, not the game's: the game stands still while
 * the agent thinks, and a caption shouldn't.
 */
export class Captions {
  private boxes: readonly (Aged | null)[] = [null, null];
  /** The latest comment, if both boxes were taken when it came. */
  private waiting: Aged | null = null;

  get shown(): Shown {
    const [top, bottom] = this.boxes;
    return [top?.text ?? null, bottom?.text ?? null];
  }

  /** Nothing is showing. */
  get quiet(): boolean {
    return this.boxes.every((box) => box === null);
  }

  /** Shows `text` as soon as there's a box for it, in place of any other still waiting. */
  add(text: string): void {
    this.waiting = { text, age: 0 };
    this.place();
  }

  /** Call 35 times a second. */
  tick(): void {
    const older = (aged: Aged | null, most: number): Aged | null => (aged && aged.age < most ? { ...aged, age: aged.age + 1 } : null);
    this.boxes = this.boxes.map((box) => older(box, CAPTION_TICS - 1));
    this.waiting = older(this.waiting, CAPTION_LATEST);
    this.place();
  }

  clear(): void {
    this.boxes = [null, null];
    this.waiting = null;
  }

  /** Puts the waiting comment in an empty box, or else in place of the older one, if that's been up long enough. */
  private place(): void {
    const { waiting } = this;
    if (!waiting) return;
    const ages = this.boxes.map((box) => box?.age ?? Infinity);
    const oldest = Math.max(...ages);
    if (oldest < CAPTION_SHORTEST) return;
    const free = ages.indexOf(oldest);
    this.boxes = this.boxes.map((box, i) => (i === free ? { ...waiting, age: 0 } : box));
    this.waiting = null;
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
/** Just above the status bar. */
const BOTTOM = ST_Y - 4;
const PADDING = 3;
const LINE_GAP = 2;
const BLACK = 0;

/** Draws the two captions on black, so that they can be read over anything: one at the top of the picture and one at the bottom, with the middle, where the action is, left clear. */
export function drawCaptions(fb: Framebuffer, font: Font, [top, bottom]: Shown): void {
  const pitch = font.height + LINE_GAP;
  /** `place` says where a box this high starts. */
  const draw = (text: string | null, place: (height: number) => number): void => {
    const lines = wrap(font, plain(text ?? ''), fb.width - 40);
    if (lines.length === 0) return;
    const widest = Math.max(...lines.map((line) => textWidth(font, line)));
    const height = lines.length * pitch - LINE_GAP + 2 * PADDING;
    const y = place(height);
    fb.fillRect(Math.floor((fb.width - widest) / 2) - PADDING, y, widest + 2 * PADDING, height, BLACK);
    lines.forEach((line, i) => drawText(fb, font, Math.floor((fb.width - textWidth(font, line)) / 2), y + PADDING + i * pitch, line));
  };
  draw(top, () => TOP);
  draw(bottom, (height) => BOTTOM - height);
}
