import { describe, expect, it } from '@jest/globals';
import { BT_ATTACK, BT_USE, emptyTicCmd } from './ticcmd';

describe('TicCmd', () => {
  it('an empty cmd means "do nothing": no movement, no turn, no buttons', () => {
    expect(emptyTicCmd()).toEqual({ forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 });
  });

  it('each empty cmd is a fresh object', () => {
    expect(emptyTicCmd()).not.toBe(emptyTicCmd());
  });

  it('button bits have the d_event.h values', () => {
    expect([BT_ATTACK, BT_USE]).toEqual([1, 2]);
  });
});
