import { describe, expect, it } from '@jest/globals';
import { existsSync } from 'node:fs';
import { describeIfWad, wadFilePath, WADS_DIR } from './describeIfWad';

describe('wadFilePath', () => {
  it('points into the repo wads/ folder', () => {
    expect(existsSync(WADS_DIR)).toBe(true);
    expect(wadFilePath('x.wad')).toBe(`${WADS_DIR}/x.wad`);
  });
});

// A WAD that will never exist: the body must not run, and the run must not fail.
describeIfWad('__missing__.wad', 'describeIfWad with a missing WAD', () => {
  throw new Error('callback should not be called when the WAD is missing');
});
