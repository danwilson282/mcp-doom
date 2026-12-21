import { describe, expect, it } from '@jest/globals';
import { NUMSPRITES, sprnames } from './sprnames';

describe('sprnames: the sprite numbers of info.c', () => {
  it('has NUMSPRITES (138) distinct 4-character names', () => {
    expect(sprnames).toHaveLength(NUMSPRITES);
    expect(NUMSPRITES).toBe(138);
    expect(new Set(sprnames).size).toBe(NUMSPRITES);
    for (const name of sprnames) expect(name).toMatch(/^[A-Z0-9]{4}$/);
  });

  it('keeps vanilla order: a spritenum_t is an index here', () => {
    expect(sprnames.indexOf('TROO')).toBe(0); // SPR_TROO
    expect(sprnames.indexOf('PLAY')).toBe(28); // SPR_PLAY
    expect(sprnames.indexOf('BAR1')).toBe(57); // SPR_BAR1
    expect(sprnames[NUMSPRITES - 1]).toBe('TLP2'); // SPR_TLP2
  });
});
