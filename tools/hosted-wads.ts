// Puts WADs in the WebMCP page's build, for a site that wants to offer some.
// Only what's in one folder of its own, dist/wads: never the WADs in wads/,
// which may not be the user's to give away.
//
// A page can't ask a static site what's in a folder, so the build writes it
// a list: wads/index.json.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

export interface HostedFile {
  /** Where it goes in the site. */
  readonly fileName: string;
  readonly source: string | Uint8Array;
}

/** Everything in `folder`, and the list of its WADs. Other files, such as a licence, go along unlisted. */
export function hostedFiles(folder: string): HostedFile[] {
  const names = existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map(({ name }) => name).sort() : [];
  const files = names.map((name) => ({ name, bytes: readFileSync(join(folder, name)) }));
  const list = files.filter(({ name }) => /\.wad$/i.test(name)).map(({ name, bytes }) => ({ name, size: bytes.length }));
  return [...files.map(({ name, bytes }) => ({ fileName: `wads/${name}`, source: bytes })), { fileName: 'wads/index.json', source: JSON.stringify(list) }];
}

export const hostWads = (folder: string): Plugin => ({
  name: 'mcp-doom:host-wads',
  generateBundle() {
    for (const file of hostedFiles(folder)) this.emitFile({ type: 'asset', ...file });
  },
});
