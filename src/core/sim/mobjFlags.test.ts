import { describe, expect, it } from '@jest/globals';
import { MF_DROPOFF } from './mobjFlags';

describe('mobj flags (p_mobj.h)', () => {
  it('keeps vanilla’s bit values', () => {
    expect(MF_DROPOFF).toBe(0x400);
  });
});
