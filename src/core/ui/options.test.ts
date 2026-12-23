import { describe, expect, it } from '@jest/globals';
import { defaultOptions, MAX_SCREENBLOCKS, MAX_SENSITIVITY, MIN_SCREENBLOCKS } from './options';

describe('defaultOptions', () => {
  it('starts inside the sliders’ limits, with messages on', () => {
    const { screenblocks, mouseSensitivity, showMessages } = defaultOptions();
    expect([screenblocks, mouseSensitivity, showMessages]).toEqual([10, 5, true]);
    expect([MIN_SCREENBLOCKS, MAX_SCREENBLOCKS, MAX_SENSITIVITY]).toEqual([3, 11, 9]);
  });

  it('gives each game its own, so changing one leaves the next alone', () => {
    defaultOptions().screenblocks = 3;
    expect(defaultOptions().screenblocks).toBe(10);
  });
});
