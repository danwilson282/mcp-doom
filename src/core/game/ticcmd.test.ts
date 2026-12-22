import { describe, expect, it } from '@jest/globals';
import { BT_ATTACK, BT_CHANGE, BT_USE, BT_WEAPONMASK, BT_WEAPONSHIFT, emptyTicCmd } from './ticcmd';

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

  it('a weapon change is BT_CHANGE plus a weapon number 0–7 in bits 3–5', () => {
    expect([BT_CHANGE, BT_WEAPONMASK, BT_WEAPONSHIFT]).toEqual([4, 8 + 16 + 32, 3]);
    // The shotgun (2), as the 3 key asks for it:
    const buttons = BT_CHANGE | (2 << BT_WEAPONSHIFT);
    expect(buttons).toBe(0b010100);
    expect((buttons & BT_WEAPONMASK) >> BT_WEAPONSHIFT).toBe(2);
  });
});
