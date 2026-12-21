import { describe, expect, it } from '@jest/globals';
import { sk_baby, sk_easy, sk_hard, sk_medium, sk_nightmare, SKILLS } from './skill';

describe('skill_t (doomdef.h)', () => {
  it("keeps vanilla's numbers, easiest first", () => {
    expect([sk_baby, sk_easy, sk_medium, sk_hard, sk_nightmare]).toEqual([0, 1, 2, 3, 4]);
    expect(SKILLS).toEqual([0, 1, 2, 3, 4]);
  });
});
