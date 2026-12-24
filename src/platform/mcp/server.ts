/**
 * The MCP server: lets an AI agent play, from any program that speaks the
 * Model Context Protocol. That program starts this one and talks to it over
 * stdin and stdout, a line of JSON at a time.
 *
 *   npm run --silent mcp -- [wad] [map] [difficulty 1-5]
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
import { HeadlessGame } from '../../agent/HeadlessGame';
import { Journal } from '../../agent/journal';
import { loadoutFor, loadoutLine } from '../../agent/loadout';
import { Run } from '../../agent/run';
import { JournalSaver, type RunStore } from '../../agent/runStore';
import { callTool, createTools, inputSchema, type Table } from '../../agent/tools';
import { viewText } from '../../agent/view/view';
import { type Skill, SKILLS } from '../../core/game';
import { FileRunStore } from '../node/runStore';
import { readWadFile } from '../node/wadFile';

export interface Opening {
  readonly wad: ArrayBuffer;
  readonly map: string;
  readonly skill: Skill;
  readonly store: RunStore;
  /** Told when the journal can't be saved. The game goes on: the next save tries again. */
  readonly onTrouble?: (message: string) => void;
}

/** Sets out a new run for an agent. */
export async function openTable({ wad, map, skill, store, onTrouble = () => {} }: Opening): Promise<Table> {
  const loadout = loadoutFor(map, skill);
  const headless = new HeadlessGame({ wad, map, skill, loadout });
  const run = new Run(headless);
  const journal = new Journal(run, headless.looks);
  const saver = new JournalSaver(journal, store, await store.create({ map, skill, loadout }));
  const save = (): Promise<void> => saver.save().catch((err: unknown) => onTrouble(`the journal wasn't saved: ${String(err)}`));
  await save();
  return { run, journal, look: () => viewText(headless.observe(), headless.looks), map, skill, save };
}

/**
 * The tools of `table`, over MCP. This is the SDK's lower-level `Server`:
 * its `McpServer` wants inputs described with a library, and ours are
 * already in the form the protocol sends.
 */
export function createServer(table: Table): Server {
  const tools = createTools(table);
  const server = new Server({ name: 'mcp-doom', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: briefing() });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: inputSchema(tool) })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const { text, isError } = await callTool(tools, params.name, params.arguments ?? {});
    return { content: [{ type: 'text', text }], isError };
  });
  return server;
}

/** The command line: which WAD, which map, how hard. */
export function parseArgs([file = 'freedoom2.wad', map = 'MAP01', difficulty = '3']: readonly string[]): { file: string; map: string; skill: Skill } {
  const skill = SKILLS.find((s) => String(s + 1) === difficulty);
  if (skill === undefined) throw new Error(`the difficulty goes from 1 to 5, not ${difficulty}`);
  return { file, map: map.toUpperCase(), skill };
}

async function main(args: readonly string[]): Promise<void> {
  const say = (text: string): void => console.error(text); // stderr
  try {
    const { file, map, skill } = parseArgs(args);
    const runs = process.env['MCP_DOOM_RUNS'] ?? join(import.meta.dirname, '..', '..', '..', 'runs');
    const table = await openTable({ wad: readWadFile(file), map, skill, store: new FileRunStore(runs), onTrouble: say });
    await createServer(table).connect(new StdioServerTransport());
    say(`${map}, difficulty ${skill + 1} of 5: ${loadoutLine(loadoutFor(map, skill))}\nready for an agent; the journal is in ${runs}`);
  } catch (err) {
    say(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

// Run only when executed as a script, not when imported by the tests.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
