import { describe, expect, it } from '@jest/globals';
import { ACTIONS } from '../slip';
import { briefing } from './briefing';
import { NOTE_CHARS, MAX_TICS, MAX_TICS_IN_DANGER } from './limits';

const text = briefing();

describe('the briefing', () => {
  it('says what it is, the goal, how it’s judged, and how to keep a small context', () => {
    for (const word of ['up to 45', '30 for', '25 for', '15% off', 'first-person', 'exit', 'tic', 'judged', 'history', 'clear your context', 'abandon', '"model"', '"effort"', 'left 35-9', 'user']) expect(text).toContain(word);
  });

  it('every action, and the real limits', () => {
    for (const { help } of Object.values(ACTIONS)) expect(text).toContain(help);
    expect(text).toContain(`${MAX_TICS} tics`);
    expect(text).toContain(`${MAX_TICS_IN_DANGER} tics`);
  });

  // R6: what a player finds out by playing.
  it.each([
    ['floors that hurt', /liquid|slime|acid|lava|floor[^.]*(hurt|damag|burn)/i],
    ['doors that need keys', /key/i],
    ['barrels', /barrel|explo/i],
    ['secrets', /secret|hidden/i],
    ['which monsters are which', /imp\b|demon|zombie|sergeant|baron|fireball/i],
    ['which game it is', /doom/i],
  ])('says nothing of %s', (_, pattern) => {
    expect(text).not.toMatch(pattern);
  });

  it('gives it a voice, and says how often and how long', () => {
    for (const word of ['1993', 'young man', 'camp', 'every few turns', `${NOTE_CHARS} characters`, '"say"', '"learned"']) expect(text).toContain(word);
  });

  it('is short: every agent pays for it, every time', () => {
    expect(text.length).toBeLessThan(4000);
  });
});
