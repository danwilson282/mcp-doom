import { describe, expect, it } from '@jest/globals';
import { lookup, readRecords } from './records';

describe('readRecords', () => {
  it('calls the reader once per whole record, with its index', () => {
    const lump = new Uint8Array([1, 0, 2, 0, 3, 0]);
    expect(readRecords(lump, 2, (r, i) => [i, r.i16()])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  it('VANILLA QUIRK: ignores trailing bytes after the last whole record', () => {
    expect(readRecords(new Uint8Array([1, 0, 2, 0, 9]), 2, (r) => r.i16())).toEqual([1, 2]);
  });

  it('reads from a lump that is a window into a bigger buffer', () => {
    const lump = new Uint8Array([9, 9, 7, 0]).subarray(2);
    expect(readRecords(lump, 2, (r) => r.i16())).toEqual([7]);
  });
});

describe('lookup', () => {
  it('returns the item at the index', () => {
    expect(lookup(['a', 'b'], 1, 'thing 0', 'letter', 'letters')).toBe('b');
  });

  it('names the record holding a bad reference', () => {
    expect(() => lookup(['a'], 3, 'thing 0', 'letter', 'letters')).toThrow(
      'Map: thing 0: letter 3 does not exist (map has 1 letters)',
    );
    expect(() => lookup(['a'], -1, 'thing 0', 'letter', 'letters')).toThrow('letter -1 does not exist');
  });
});
