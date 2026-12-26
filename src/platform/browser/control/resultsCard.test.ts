import { describe, expect, it } from '@jest/globals';
import { fontLumps } from '../../../../test/helpers/fontWad';
import { RESULTS } from '../../../../test/helpers/runFixtures';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { Framebuffer } from '../../../core/render/Framebuffer';
import { loadFont } from '../../../core/ui/font';
import { Wad } from '../../../core/wad';
import { cardLines, drawResultsCard } from './resultsCard';

const font = loadFont(Wad.fromBuffer(buildWad(fontLumps())));
/** Shades that turn every colour into 1. */
const SHADES = new Uint8Array(34 * 256).fill(1);

const ENDING = { results: RESULTS, agent: { model: 'Opus 5.6', effort: 'high' } };

describe('the results, in the picture', () => {
  it('say what the page does: the score, how it was reached, and every figure', () => {
    const { title, score, mark, rows } = cardLines(ENDING);
    expect(title).toBe(`${RESULTS.map} finished by Opus 5.6, high effort`);
    expect(score).toBe(`Score: ${RESULTS.score.total}`);
    expect(mark).toMatch(/^\d+ out of 100, x \d\.\d\d for how hard it was$/);
    expect(rows.map(([what]) => what)).toEqual(['kills', 'time', 'health', 'restarts', 'difficulty', 'level', 'items', 'secrets', 'attempts', 'played', 'tool calls']);
  });

  it('no name if nobody said', () => {
    expect(cardLines({ results: RESULTS, agent: { model: null, effort: null } }).title).toBe(`${RESULTS.map} finished`);
  });

  it('darken the last picture, and fit on it', () => {
    const fb = new Framebuffer();
    fb.clear(200);
    drawResultsCard(fb, font, SHADES, { results: RESULTS, agent: { model: 'W'.repeat(40), effort: 'W'.repeat(40) } });
    expect(fb.pixels).not.toContain(200);
    const inked = [...fb.pixels].flatMap((p, i) => (p === 1 ? [] : [i]));
    const rows = inked.map((i) => Math.floor(i / fb.width));
    const columns = inked.map((i) => i % fb.width);
    expect(Math.min(...rows)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...rows)).toBeLessThan(fb.height - 8);
    expect(Math.min(...columns)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...columns)).toBeLessThan(fb.width - 8);
  });
});
