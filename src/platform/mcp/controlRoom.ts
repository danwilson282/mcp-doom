/**
 * The control room's web server: the user's side of a run. The page it serves
 * (src/platform/browser/control/) picks the level, shows the game live and
 * decides on restarts, and plays attempts back.
 *
 *   GET  /         the page
 *   GET  /play     a page for the user to play on themselves (src/platform/browser/play/)
 *   GET  /wad      the WAD being played, so that the page can play it too
 *   GET  /events   what happens, as it happens (server-sent events)
 *   GET  /recordings             the attempts there are to watch (`RecordingInfo`)
 *   GET  /recording?run=&attempt= one of them
 *   GET  /results?run=           what a run came to, and who played it (`Ending`; no results if it never finished)
 *   GET  /leaderboard            every run on this WAD (`Entry`)
 *   POST /agent    { model, effort }
 *   POST /start    { map, skill }
 *   POST /abandon
 *   POST /restart
 *
 * It listens on this computer only. That isn't quite enough: any website
 * open in the user's browser can send requests to this computer as well. So
 * it also checks what name it was called by, and which site is asking.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Host } from '../../agent/host';
import { wadHash } from '../../agent/recording';
import { listEntries } from '../../agent/leaderboard';
import { listRecordings, type RunStore } from '../../agent/runStore';
import { type Skill, SKILLS } from '../../core/game';
import type { RoomMessage } from '../browser/control/backend';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const PAGES = join(ROOT, 'src', 'platform', 'browser');
const LOCAL = '127.0.0.1';
/** Our decisions are a few words. */
const MAX_BODY = 1000;
/** How many runs back the page offers to replay. */
const RUNS_LISTED = 20;

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

export interface ControlRoomOptions {
  readonly host: Host;
  /** Where the recordings are. */
  readonly store: RunStore;
  readonly wad: ArrayBuffer;
  readonly maps: readonly string[];
  /** 0 for any that's free. If it's taken, we use one that isn't. */
  readonly port: number;
  /** Serves the page's scripts. By default Vite, which turns our TypeScript into something a browser can run. */
  readonly pages?: Handler;
}

export interface ControlRoom {
  readonly url: string;
  readonly address: string;
  close(): Promise<void>;
}

/** An error with an HTTP status: the request is at fault. */
class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Vite, started when a page first asks: an agent shouldn't have to wait for it. */
function vitePages(): { handler: Handler; close: () => Promise<void> } {
  const start = async () => {
    const { createServer: createVite } = await import('vite');
    return createVite({
      configFile: false,
      root: ROOT,
      appType: 'custom',
      logLevel: 'silent', // it would talk on stdout, and that's the protocol's
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
  };
  let vite: ReturnType<typeof start> | null = null;
  return {
    handler: async (req, res) => {
      const { middlewares } = await (vite ??= start());
      middlewares(req, res, () => res.writeHead(404).end());
    },
    close: async () => (await vite)?.close(),
  };
}

/** Throws unless the request comes from our own page, or from no page at all. */
function checkCaller({ headers, method }: IncomingMessage, port: number): void {
  const names = [`localhost:${port}`, `${LOCAL}:${port}`];
  const { host = '', origin } = headers;
  if (!names.includes(host)) throw new Refused(403, 'not a name of ours');
  if (origin !== undefined && !names.some((name) => origin === `http://${name}`)) throw new Refused(403, 'not from another site');
  // A form on another site can post without asking us first, but not JSON.
  if (method === 'POST' && headers['content-type'] !== 'application/json') throw new Refused(403, 'JSON only');
}

const sendJson = (res: ServerResponse, value: unknown): void => void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));

const sendPage = (res: ServerResponse, page: 'control' | 'play'): void => void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(join(PAGES, page, 'index.html')));

async function readJson(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req) {
    text += String(chunk);
    if (text.length > MAX_BODY) throw new Refused(400, 'too long');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Refused(400, 'not JSON');
  }
}

/** The level in a request to start, checked against what there is. */
function readChoice(body: unknown, maps: readonly string[]): { map: string; skill: Skill } {
  const { map: name, skill: level } = { map: undefined, skill: undefined, ...(typeof body === 'object' ? body : {}) } as { map: unknown; skill: unknown };
  const map = maps.find((m) => m === name);
  const skill = SKILLS.find((s) => s === level);
  if (map === undefined || skill === undefined) throw new Refused(400, 'no such map or difficulty');
  return { map, skill };
}

/** Who the user says is playing. */
function readName(body: unknown): { model: string; effort: string } {
  const { model, effort } = { model: '', effort: '', ...(typeof body === 'object' ? body : {}) } as { model: unknown; effort: unknown };
  if (typeof model !== 'string' || typeof effort !== 'string') throw new Refused(400, 'the model and the effort must be text');
  return { model, effort };
}

const listen = (server: Server, port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, LOCAL, () => {
      server.off('error', reject);
      resolve();
    });
  });

export async function openControlRoom({ host, store, wad, maps, port, pages }: ControlRoomOptions): Promise<ControlRoom> {
  const hash = wadHash(wad);
  const vite = pages ? null : vitePages();
  const handlePages = pages ?? vite!.handler;
  /** The user's decisions. One that can't be made now is a 409: "conflict". */
  const decide = async (res: ServerResponse, decision: Promise<void>): Promise<void> => {
    await decision.catch((err: unknown) => {
      throw new Refused(409, err instanceof Error ? err.message : String(err));
    });
    res.writeHead(204).end();
  };
  const routes: Readonly<Record<string, Handler>> = {
    'GET /': (_, res) => sendPage(res, 'control'),
    'GET /play': (_, res) => sendPage(res, 'play'),
    'GET /wad': (_, res) => void res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': wad.byteLength }).end(new Uint8Array(wad)),
    'GET /events': (req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      const send = (message: RoomMessage): void => void res.write(`data: ${JSON.stringify(message)}\n\n`);
      send({ type: 'hello', maps, wad: hash });
      req.once('close', host.watch(send)); // nothing can happen in between: this all runs in one go
    },
    'GET /recordings': async (_, res) => sendJson(res, await listRecordings(store, hash, RUNS_LISTED)),
    'GET /recording': async (req, res) => {
      const { searchParams } = new URL(req.url!, 'http://localhost'); // only for its query
      const recording = await store.loadRecording(searchParams.get('run') ?? '', Number(searchParams.get('attempt'))).catch((err: unknown) => {
        throw new Refused(404, err instanceof Error ? err.message : String(err));
      });
      sendJson(res, recording);
    },
    'GET /results': async (req, res) => {
      const { searchParams } = new URL(req.url!, 'http://localhost');
      const { results, agent } = await store.load(searchParams.get('run') ?? '').catch((err: unknown) => {
        throw new Refused(404, err instanceof Error ? err.message : String(err));
      });
      sendJson(res, { results, agent });
    },
    'GET /leaderboard': async (_, res) => sendJson(res, await listEntries(store, hash)),
    'POST /agent': async (req, res) => {
      await host.identify('user', readName(await readJson(req)));
      res.writeHead(204).end();
    },
    'POST /start': async (req, res) => {
      const { map, skill } = readChoice(await readJson(req), maps);
      await decide(res, host.start(map, skill));
    },
    'POST /abandon': (_, res) => decide(res, host.abandon()),
    'POST /restart': (_, res) => decide(res, host.restart()),
  };

  const server = createServer(async (req, res) => {
    try {
      checkCaller(req, address.port);
      const path = (req.url ?? '/').split('?')[0]!;
      await (routes[`${req.method} ${path}`] ?? handlePages)(req, res);
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof Refused ? err.status : 500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(err instanceof Error ? err.message : String(err));
    }
  });
  await listen(server, port).catch((err: unknown) => {
    // Another agent's server has it, most likely. Ours goes next door.
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'EADDRINUSE') return listen(server, 0);
    throw err;
  });
  const address = server.address() as AddressInfo; // it's listening on a port, so it's one of these

  return {
    url: `http://localhost:${address.port}`,
    address: address.address,
    close: async () => {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections(); // the event streams never end by themselves
      await closed;
      await vite?.close();
    },
  };
}
