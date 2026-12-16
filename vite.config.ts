import { createReadStream, existsSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const WADS_DIR = join(import.meta.dirname, 'wads');

/**
 * Serves the gitignored wads/ folder at /wads/<file> in the dev server.
 * WADs live outside public/ on purpose: they must never be copied into a build.
 */
function serveWads(): Plugin {
  return {
    name: 'mcp-doom:serve-wads',
    configureServer(server) {
      server.middlewares.use('/wads', (req, res, next) => {
        // basename() blocks path traversal: /wads/../package.json → package.json in wads/.
        const name = basename(decodeURIComponent((req.url ?? '/').split('?')[0]!));
        const path = join(WADS_DIR, name);
        if (!name || !existsSync(path) || !statSync(path).isFile()) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', statSync(path).size);
        createReadStream(path).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [serveWads()],
  server: { port: 5173, strictPort: true },
});
