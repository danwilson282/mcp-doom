// The results, drawn into the picture for the end of a replay, so that the
// video ends on them. The original's end-of-level screen (`WI_Drawer`,
// wi_stuff.c) has the WAD's own pictures for its few words; ours has more to
// say, so it's all in the small font.
import { agentText } from '../../../agent/agentName';
import { resultRows, type Score } from '../../../agent/score';
import { Framebuffer } from '../../../core/render/Framebuffer';
import { drawText, type Font, textWidth } from '../../../core/ui/font';
import { plain, wrap } from './captions';
import type { Ending } from './replay';

/** "Score: 83". */
export const scoreText = ({ total }: Score): string => `Score: ${total}`;
/** "55 out of 100, x 1.50 for how hard it was". */
export const markText = ({ mark, difficulty, level }: Score): string => `${mark} out of 100, x ${(difficulty * level).toFixed(2)} for how hard it was`;

/** What the card says. */
export const cardLines = ({ results, agent }: Ending) => ({
  title: `${results.map} finished${agent.model ? ` by ${agentText(agent)}` : ''}`,
  score: scoreText(results.score),
  mark: markText(results.score),
  rows: resultRows(results),
});

/** Which of the WAD's shades (COLORMAP: 0 is full light, 31 black) to darken the picture to. */
const SHADE = 28;
/** No letter is drawn in it: a colour to tell the gaps by. */
const GAP = 251;
const TITLE_Y = 10;
const SCORE_Y = 24;
const MARK_Y = 46;
const ROWS_Y = 64;
const PITCH = 11;
/** Where each column starts, and where the last one ends. */
const WHAT_X = 40;
const HOW_X = 125;
const POINTS_END = 280;

/** `text` twice the size, in the middle. */
function drawBig(fb: Framebuffer, font: Font, y: number, text: string): void {
  const small = new Framebuffer(textWidth(font, text) + 1, font.height + 1);
  small.clear(GAP);
  drawText(small, font, 0, 0, text);
  const left = Math.floor((fb.width - 2 * small.width) / 2);
  small.pixels.forEach((color, i) => {
    if (color !== GAP) fb.fillRect(left + 2 * (i % small.width), y + 2 * Math.floor(i / small.width), 2, 2, color);
  });
}

/** Darkens the picture and draws `ending`'s results over it. `shades` is the WAD's COLORMAP. */
export function drawResultsCard(fb: Framebuffer, font: Font, shades: Uint8Array, ending: Ending): void {
  const { title, score, mark, rows } = cardLines(ending);
  fb.pixels.forEach((color, i) => {
    fb.pixels[i] = shades[SHADE * 256 + color]!;
  });
  const centre = (y: number, text: string): void => void drawText(fb, font, Math.floor((fb.width - textWidth(font, text)) / 2), y, text);
  centre(TITLE_Y, wrap(font, plain(title), fb.width - 40)[0]!); // a name can be anything: it gets one line
  drawBig(fb, font, SCORE_Y, score);
  centre(MARK_Y, mark);
  rows.forEach(([what, how, points], i) => {
    const y = ROWS_Y + i * PITCH;
    drawText(fb, font, WHAT_X, y, what);
    drawText(fb, font, HOW_X, y, how);
    drawText(fb, font, POINTS_END - textWidth(font, points), y, points);
  });
}
