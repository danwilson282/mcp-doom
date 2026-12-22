import { describe, expect, it } from '@jest/globals';
import { newPicTranslation, translateFlat, translateTexture } from './translation';

describe('newPicTranslation', () => {
  it('starts with every texture and flat drawn as itself', () => {
    const tr = newPicTranslation(3, 5);
    expect([...tr.texturetranslation]).toEqual([0, 1, 2]);
    expect([...tr.flattranslation]).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('translateTexture / translateFlat', () => {
  it('draws whatever the table says a number is now', () => {
    const tr = newPicTranslation(4, 4);
    tr.texturetranslation[1] = 3;
    tr.flattranslation[2] = 0;
    expect(translateTexture(tr, 1)).toBe(3);
    expect(translateFlat(tr, 2)).toBe(0);
    expect(translateTexture(tr, 2)).toBe(2);
  });

  it('draws the picture itself with no table, or past its end', () => {
    expect(translateTexture(null, 7)).toBe(7);
    expect(translateFlat(null, 7)).toBe(7);
    expect(translateTexture(newPicTranslation(2, 2), 9)).toBe(9);
  });
});
