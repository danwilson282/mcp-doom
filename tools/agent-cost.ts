/**
 * agent-cost: what a recorded run cost its agent in tokens, and what it
 * would have cost if the agent had cleared its context now and then.
 *
 *   npx tsx tools/agent-cost.ts runs/<folder> [--every 10,25,50,100]
 *
 * It plays the recordings again, and works out each reply afresh. So after a
 * change to the replies, the same run shows what the change is worth.
 *
 * An estimate, for comparing one way with another. A journal doesn't say
 * when the agent asked for a picture, made a mistake or looked twice, and
 * nobody but the agent's program knows how much it thought, or what else it
 * was sent. None of that is counted.
 */
import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { briefing } from '../src/agent/config/briefing';
import { HeadlessGame } from '../src/agent/HeadlessGame';
import { catchUp } from '../src/agent/history';
import { Host } from '../src/agent/host';
import type { JournalEvent } from '../src/agent/journal';
import { type Recording, recordedCmds, wadHash } from '../src/agent/recording';
import { createTools, inputSchema } from '../src/agent/tools';
import { type Detail, viewText } from '../src/agent/view/view';
import { stateHash } from '../src/core/game';
import { FileRunStore } from '../src/platform/node/runStore';
import { readWadFile } from '../src/platform/node/wadFile';

/** For Claude models since 4.7, in English. Others are near enough for a comparison. */
const CHARS_PER_TOKEN = 3.5;
/** Claude's prices, next to a token sent for the first time without caching: sent and kept for next time, sent again, and written by the model. */
const PRICES = { kept: 1.25, again: 0.1, written: 5 } as const;
/** What a call takes to ask, besides any notes: the tool's name, a slip and their wrapping. A guess: slips aren't recorded. */
const ASKING = 50;

export const tokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

export interface Call {
  readonly tool: string;
  /** Tokens the model wrote to make it. */
  readonly asked: number;
  /** Tokens in the reply. */
  readonly replied: number;
  /** The context was cleared just before it. */
  readonly cleared: boolean;
}

interface ToolBill {
  readonly tool: string;
  readonly calls: number;
  readonly asked: number;
  readonly replied: number;
}

export interface Bill {
  readonly tools: readonly ToolBill[];
  /** Every token sent to the model, each time it was sent. */
  readonly sent: number;
  /** What that and the model's own words come to, in tokens at the ordinary price. */
  readonly paid: number;
}

/** What `calls` cost, one after the other, with `base` tokens of instructions in front of the conversation every time. */
export function bill(calls: readonly Call[], base: number): Bill {
  const tools = new Map<string, ToolBill>();
  let sent = 0;
  let paid = 0;
  /** The conversation so far. */
  let pile = 0;
  /** How much of what's sent next was sent before. */
  let known = 0;
  for (const { tool, asked, replied, cleared } of calls) {
    if (cleared) {
      pile = 0;
      known = base; // the instructions are the same as ever
    }
    const all = base + pile;
    sent += all;
    paid += known * PRICES.again + (all - known) * PRICES.kept + asked * PRICES.written;
    known = all;
    pile += asked + replied;
    const { calls: n, asked: a, replied: r } = tools.get(tool) ?? { calls: 0, asked: 0, replied: 0 };
    tools.set(tool, { tool, calls: n + 1, asked: a + asked, replied: r + replied });
  }
  return { tools: [...tools.values()], sent, paid };
}

/** What's in front of every conversation: the briefing, and the list of tools. */
export function instructions(): number {
  const tools = createTools(new Host({ open: () => Promise.reject(new Error('nobody is playing')) }));
  return tokens(briefing()) + tokens(JSON.stringify(tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: inputSchema(tool) }))));
}

/** The calls a run took, worked out from its recordings and its journal, with a clear after every `every` turns. */
export function replayCalls(wad: ArrayBuffer, recordings: readonly Recording[], events: readonly JournalEvent[], every: number): Call[] {
  const calls: Call[] = [];
  const add = (tool: string, reply: string, notes = '', cleared = false): void => void calls.push({ tool, asked: ASKING + tokens(notes), replied: tokens(reply), cleared });
  /** Turns since the context was last empty. */
  let turns = 0;
  for (const recording of recordings) {
    const { map, skill } = recording.start;
    const game = new HeadlessGame({ wad, ...recording.start });
    const look = (detail: Detail = 'full'): string => viewText(game.observe(), game.looks, detail);
    const mine = events.filter(({ attempt }) => attempt === recording.attempt);
    const ends = [...new Set(mine.flatMap(({ kind, tic }) => (kind === 'place' || kind === 'end' ? [tic] : [])))];
    const cmds = recordedCmds(recording);

    add('status', `${map}, difficulty ${skill + 1} of 5\nattempt ${recording.attempt}: playing, 0 tics in`);
    if (calls.length === 1) add('look', look());
    let from = 0;
    for (const to of ends) {
      if (turns >= every) {
        add('history', catchUp(events.filter(({ attempt, tic }) => attempt < recording.attempt || (attempt === recording.attempt && tic <= from))), '', true);
        add('look', look());
        turns = 0;
      }
      for (const cmd of cmds.slice(from, to)) game.tick(cmd);
      turns++;
      // A comment is from before the turn, a lesson from after it.
      const notes = mine.flatMap((event) => ((event.kind === 'said' && event.tic === from) || (event.kind === 'learned' && event.tic === to) ? [event.text] : []));
      add('play', `ran all ${to - from} tics\n\n${look('brief')}`, notes.join(''));
      from = to;
    }
    for (const cmd of cmds.slice(from)) game.tick(cmd);
    if (stateHash(game.game) !== recording.hash) throw new Error(`attempt ${recording.attempt} went differently this time: it was recorded on another version of the game`);
  }
  return calls;
}

const whole = (n: number): string => Math.round(n).toLocaleString('en-GB');
const row = (cells: readonly string[]): string => cells.map((cell, i) => (i === 0 ? cell.padEnd(17) : cell.padStart(12))).join('');

/** The report: by tool, then what clearing at each of the intervals `every` saves. */
export function costTable(wad: ArrayBuffer, recordings: readonly Recording[], events: readonly JournalEvent[], every: readonly number[]): string {
  const { map, skill } = recordings[0]!.start;
  const base = instructions();
  const billFor = (n: number): Bill => bill(replayCalls(wad, recordings, events, n), base);
  const never = billFor(Infinity);
  const turns = never.tools.find(({ tool }) => tool === 'play')?.calls ?? 0;
  const line = (name: string, { sent, paid }: Bill): string => row([name, whole(sent), whole(paid), name === 'never' ? '' : `${Math.round((paid / never.paid - 1) * 100)}%`]);
  return [
    `${map}, difficulty ${skill + 1}, ${recordings.length} attempt${recordings.length === 1 ? '' : 's'}, ${turns} turns`,
    `instructions with every call: ${whole(base)} tokens`,
    '',
    row(['tool', 'calls', 'asked', 'replied', 'each reply']),
    ...never.tools.map(({ tool, calls, asked, replied }) => row([tool, whole(calls), whole(asked), whole(replied), whole(replied / calls)])),
    '',
    row(['context cleared', 'sent', 'paid', 'saves']),
    line('never', never),
    ...every.map((n) => line(`every ${n} turns`, billFor(n))),
  ].join('\n');
}

export function parseArgs(args: readonly string[]): { folder: string; every: number[] } {
  const [folder, option, list, ...rest] = args;
  if (!folder || folder.startsWith('--') || rest.length) throw new Error('usage: agent-cost runs/<folder> [--every 10,25,50,100]');
  if (option === undefined) return { folder, every: [10, 25, 50, 100] };
  const every = (list ?? '').split(',').map(Number);
  if (option !== '--every' || !every.every((n) => Number.isInteger(n) && n > 0)) throw new Error('--every takes numbers of turns, such as 10,25,50');
  return { folder, every };
}

/** The WAD in wads/ that the run was played on. */
function findWad(hash: number): ArrayBuffer {
  const names = readdirSync(join(import.meta.dirname, '..', 'wads')).filter((name) => /\.wad$/i.test(name));
  for (const name of names) {
    const wad = readWadFile(name);
    if (wadHash(wad) === hash) return wad;
  }
  throw new Error('the WAD this was played on isn\'t in wads/');
}

async function main(args: readonly string[]): Promise<void> {
  const { folder, every } = parseArgs(args);
  const store = new FileRunStore(dirname(folder));
  const id = basename(folder);
  const { events } = await store.load(id);
  const recordings = await Promise.all((await store.recordings(id)).map((attempt) => store.loadRecording(id, attempt)));
  if (recordings.length === 0) throw new Error(`${folder} has no recordings`);
  console.log(costTable(findWad(recordings[0]!.wad), recordings, events, every));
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
