import { describe, it } from '@jest/globals';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Absolute path to the repo's gitignored `wads/` folder. */
export const WADS_DIR = join(import.meta.dirname, '..', '..', 'wads');

/** Absolute path of a WAD inside `wads/` (it may not exist). */
export function wadFilePath(file: string): string {
  return join(WADS_DIR, file);
}

/**
 * Like `describe`, but only if `wads/<file>` exists. Otherwise it registers a
 * single skipped test whose name says which file is missing. A missing WAD
 * never fails the run, and `fn` is never called with a path that isn't there.
 *
 *   describeIfWad('freedoom2.wad', 'MAP01', (wadPath) => { ... });
 */
export function describeIfWad(
  file: string,
  name: string,
  fn: (wadPath: string) => void,
): void {
  const wadPath = wadFilePath(file);
  if (existsSync(wadPath)) {
    describe(name, () => fn(wadPath));
    return;
  }
  describe(`${name} [needs wads/${file}]`, () => {
    it.skip(`wads/${file} not found (see wads/README.md)`, () => {});
  });
}
