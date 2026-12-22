import { describe, expect, it } from '@jest/globals';
import { addToBox, BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP, clearBox } from './bbox';

describe('bbox indices (m_bbox.h)', () => {
  it('match the original enum order: top, bottom, left, right', () => {
    expect([BOXTOP, BOXBOTTOM, BOXLEFT, BOXRIGHT]).toEqual([0, 1, 2, 3]);
  });
});

describe('clearBox / addToBox (M_ClearBox, M_AddToBox)', () => {
  it('grows a box to take in each point', () => {
    const box = clearBox();
    addToBox(box, 10, 20);
    addToBox(box, 30, 5);
    addToBox(box, 20, 40);
    expect(box).toEqual([40, 5, 10, 30]);
  });

  it('VANILLA QUIRK: a point that moves the left edge never moves the right one (else-if)', () => {
    const box = clearBox();
    addToBox(box, 10, 20); // the first point lowers left and bottom only
    expect(box).toEqual([-0x80000000, 20, 10, -0x80000000]);
    addToBox(box, 5, 10); // further left and down: right and top still untouched
    expect(box).toEqual([-0x80000000, 10, 5, -0x80000000]);
    addToBox(box, 10, 20); // the first point again: now it's not the leftmost, so it sets right
    expect(box).toEqual([20, 10, 5, 10]);
  });
});
