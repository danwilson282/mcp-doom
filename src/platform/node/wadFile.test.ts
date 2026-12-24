import { describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWadFile, resolveWadPath } from './wadFile';

describe('readWadFile', () => {
  it('reads a file, given its path, into a buffer of its own', () => {
    const folder = mkdtempSync(join(tmpdir(), 'wad-'));
    try {
      const path = join(folder, 'x.wad');
      writeFileSync(path, 'IWAD');
      expect(resolveWadPath(path)).toBe(path);
      const buffer = readWadFile(path);
      expect(buffer.byteLength).toBe(4); // not Node's whole pool
      expect(new TextDecoder().decode(buffer)).toBe('IWAD');
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it('a file that isn’t there, or in wads/, is an error that says where to look', () => {
    expect(() => readWadFile('no-such.wad')).toThrow(/no-such.wad not found.*wads\/README/);
  });
});
