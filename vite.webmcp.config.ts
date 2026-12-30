import { join } from 'node:path';
import { defineConfig } from 'vite';

/** Builds the WebMCP page into plain files, for any web host. No WAD goes in: the user brings their own. */
export default defineConfig({
  root: join(import.meta.dirname, 'src', 'platform', 'browser', 'webmcp'),
  base: './', // so that it works in a folder of a site too
  build: { outDir: join(import.meta.dirname, 'dist', 'webmcp'), emptyOutDir: true, target: 'es2023' },
});
