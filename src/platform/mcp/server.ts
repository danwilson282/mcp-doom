/**
 * The MCP server: lets an AI agent play, from any program that speaks the
 * Model Context Protocol. That program starts this one and talks to it over
 * stdin and stdout, a line of JSON at a time.
 *
 *   npm run --silent mcp -- [wad] [map] [difficulty 1-5]
 *
 * With no map, the user picks one in the control room (controlRoom.ts), the
 * web page this also serves.
 *
 * It only translates. What an agent can do is in src/agent/tools.ts, and
 * what it's told is in src/agent/config/briefing.ts. In the original, input
 * from outside the machine came in through `TryRunTics` (d_net.c).
 *
 * stdout belongs to the protocol: one stray line there and the agent's
 * program can't follow. Anything for people goes to stderr.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { briefing } from '../../agent/config/briefing';
import { type AgentName, NOBODY } from '../../agent/agentName';
import { HeadlessGame } from '../../agent/HeadlessGame';
import { Host, type HostOptions, type Table } from '../../agent/host';
import { Journal } from '../../agent/journal';
import { loadoutFor } from '../../agent/loadout';
import { drawnEveryTic, mapPicture, screenshot } from '../../agent/pictures';
import { makeRecording, wadHash } from '../../agent/recording';
import { Run } from '../../agent/run';
import { JournalSaver, type RunStore } from '../../agent/runStore';
import type { Results } from '../../agent/score';
import { callTool, createTools, inputSchema } from '../../agent/tools';
import { viewText } from '../../agent/view/view';
import { type Skill, SKILLS } from '../../core/game';
import { listMaps, Wad } from '../../core/wad';
import { WAIT_SECONDS } from '../../agent/config/limits';
import { encodePng } from '../node/png';
import { FileRunStore } from '../node/runStore';
import { readWadFile } from '../node/wadFile';
import { openControlRoom } from './controlRoom';

export interface Opening extends Pick<HostOptions, 'where' | 'hold'> {
  readonly wad: ArrayBuffer;
  readonly store: RunStore;
  /** Told when the run can't be saved. The game goes on: the next save tries again. */
  readonly onTrouble?: (message: string) => void;
}

/** A host for this WAD's games, each kept in `store`: its journal, and a recording of every attempt. */
export function openHost({ wad, store, onTrouble = () => {}, ...options }: Opening): Host {
  const hash = wadHash(wad);
  const open = async (map: string, skill: Skill): Promise<Table> => {
    const loadout = loadoutFor(map, skill);
    const headless = new HeadlessGame({ wad, map, skill, loadout });
    const run = new Run(drawnEveryTic(headless));
    const journal = new Journal(run, headless.looks);
    const id = await store.create({ map, skill, loadout });
    const saver = new JournalSaver(journal, store, id);
    const saveAll = async (results: Results | null, agent: AgentName): Promise<void> => {
      await saver.save();
      await store.saveRecording(id, makeRecording({ wad: hash, snapshot: headless.snapshot(), attempt: run.attempts.at(-1)!, events: journal.events }));
      await store.saveAgent(id, agent);
      if (results) await store.saveResults(id, results);
    };
    /** One save at a time: an agent can call two tools at once. */
    let last = Promise.resolve();
    const save = (results: Results | null, agent: AgentName): Promise<void> => (last = last.then(() => saveAll(results, agent)).catch((err: unknown) => onTrouble(`the run wasn't saved: ${String(err)}`)));
    await save(null, NOBODY); // `Host` says who, if it knows
    return {
      run,
      journal,
      look: (detail) => viewText(headless.observe(), headless.looks, detail),
      screenshot: (size) => screenshot(headless, size),
      mapPicture: () => mapPicture(headless.game, headless.screen().palette),
      snapshot: () => headless.snapshot(),
      map,
      skill,
      save,
    };
  };
  return new Host({ ...options, open });
}

/**
 * `host`'s tools, over MCP. This is the SDK's lower-level `Server`:
 * its `McpServer` wants inputs described with a library, and ours are
 * already in the form the protocol sends.
 */
export function createServer(host: Host): Server {
  const tools = createTools(host);
  const server = new Server({ name: 'mcp-doom', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: briefing() });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: inputSchema(tool) })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const { text, picture, isError } = await callTool(tools, params.name, params.arguments ?? {});
    const words = { type: 'text' as const, text };
    if (!picture) return { content: [words], isError };
    const data = Buffer.from(encodePng(picture, picture.palette)).toString('base64'); // JSON can't hold bytes
    return { content: [{ type: 'image', data, mimeType: 'image/png' }, words], isError };
  });
  return server;
}

/** The command line: which WAD, and which map and how hard, unless the user is to pick. */
export function parseArgs([file = 'freedoom2.wad', map, difficulty = '3']: readonly string[]): { file: string; map: string | null; skill: Skill } {
  const skill = SKILLS.find((s) => String(s + 1) === difficulty);
  if (skill === undefined) throw new Error(`the difficulty goes from 1 to 5, not ${difficulty}`);
  return { file, map: map?.toUpperCase() ?? null, skill };
}

/** Waits for the user, but not for ever: an agent's program gives up on a tool after a minute or so. */
const hold = async (decided: Promise<void>): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const enough = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, WAIT_SECONDS * 1000);
    timer.unref(); // don't stay up just for this
  });
  await Promise.race([decided, enough]);
  clearTimeout(timer);
};

/** The control room's usual port. */
const PORT = 1993;

async function main(args: readonly string[]): Promise<void> {
  const say = (text: string): void => console.error(text); // stderr
  const { file, map, skill } = parseArgs(args);
  const runs = process.env['MCP_DOOM_RUNS'] ?? join(import.meta.dirname, '..', '..', '..', 'runs');
  const wad = readWadFile(file);
  const store = new FileRunStore(runs);
  let url = '';
  const host = openHost({ wad, store, onTrouble: say, hold, where: () => `in the control room, at ${url}` });
  if (map) await host.start(map, skill);
  const room = await openControlRoom({ host, store, wad, maps: listMaps(Wad.fromBuffer(wad)), port: Number(process.env['MCP_DOOM_PORT'] ?? PORT) });
  url = room.url;
  // The agent's program has gone, so there's no game to watch: without this, the web server would keep us running.
  process.stdin.once('end', () => void room.close());
  await createServer(host).connect(new StdioServerTransport());
  say(`the control room is at ${url}\nthe runs are kept in ${runs}`);
}

// Run only when executed as a script, not when imported by the tests.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
