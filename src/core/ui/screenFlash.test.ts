import { describe, expect, it } from '@jest/globals';
import { STARTBONUSPALS } from '../render/palette';
import { playerPalette } from './screenFlash';

describe('playerPalette (ST_doPaletteStuff): which of PLAYPAL’s palettes the screen shows', () => {
  it('is palette 0 with no flash', () => {
    expect(playerPalette({ bonuscount: 0 })).toBe(0);
  });

  it.each([
    // [bonuscount, palette]: (bonuscount + 7) >> 3 steps into the four bonus palettes
    [1, 10],
    [6, 10], // one pickup
    [8, 10],
    [9, 11],
    [12, 11], // two at once
    [16, 11],
    [17, 12],
    [24, 12],
    [25, 12], // 4 steps in, capped at 3: palette 12 is the brightest gold
    [100, 12],
  ])('bonuscount %i shows palette %i', (bonuscount, palette) => {
    expect(playerPalette({ bonuscount })).toBe(palette);
  });

  it('never shows the first bonus palette (9): any flash at all rounds up to the second', () => {
    const shown = new Set(Array.from({ length: 200 }, (_, n) => playerPalette({ bonuscount: n })));
    expect(shown.has(STARTBONUSPALS)).toBe(false);
  });
});
