import { join } from 'node:path';
import { defineConfig, type UserConfig } from 'vite';
import { hostWads } from './tools/hosted-wads';

const DIST = join(import.meta.dirname, 'dist');

/** Builds the WebMCP page into plain files, for any web host. The only WADs that go in are those in `wads`. */
export const webmcpConfig = (wads: string, outDir: string): UserConfig => ({
  root: join(import.meta.dirname, 'src', 'platform', 'browser', 'webmcp'),
  base: './', // so that it works in a folder of a site too
  plugins: [hostWads(wads)],
  build: { outDir, emptyOutDir: true, target: 'es2023' },
});

export default defineConfig(webmcpConfig(join(DIST, 'wads'), join(DIST, 'webmcp')));
