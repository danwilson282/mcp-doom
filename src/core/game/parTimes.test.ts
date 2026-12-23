import { describe, expect, it } from '@jest/globals';
import { parTime } from './parTimes';

describe('parTime (pars, cpars)', () => {
  it('is in seconds, by map', () => {
    expect(['E1M1', 'E1M9', 'E2M6', 'E3M8', 'MAP01', 'MAP17', 'MAP32'].map(parTime)).toEqual([30, 165, 360, 30, 30, 420, 30]);
  });

  it('is null for a map without one: episode 4, and names the original never had', () => {
    expect(['E4M1', 'MAP33', 'MAP00', 'E1M0', 'TEST'].map(parTime)).toEqual([null, null, null, null, null]);
  });
});
