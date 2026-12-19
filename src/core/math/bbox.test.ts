import { describe, expect, it } from '@jest/globals';
import { BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP } from './bbox';

describe('bbox indices (m_bbox.h)', () => {
  it('match the original enum order: top, bottom, left, right', () => {
    expect([BOXTOP, BOXBOTTOM, BOXLEFT, BOXRIGHT]).toEqual([0, 1, 2, 3]);
  });
});
