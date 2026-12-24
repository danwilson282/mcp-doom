// Reading a WAD from disk, for the command-line tools and the MCP server.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** `arg` as a path, or the name of a file in wads/. */
export function resolveWadPath(arg: string): string {
  if (existsSync(arg)) return arg;
  const inWads = join(import.meta.dirname, '..', '..', '..', 'wads', arg);
  if (existsSync(inWads)) return inWads;
  throw new Error(`${arg} not found (see wads/README.md)`);
}

/** The file's bytes, copied into a buffer of their own: a Node Buffer may be a window on a pooled one. */
export const readWadFile = (arg: string): ArrayBuffer => new Uint8Array(readFileSync(resolveWadPath(arg))).buffer;
