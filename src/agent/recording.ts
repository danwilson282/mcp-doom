// A recording: an attempt, in a file. Like the original's demos (`G_BeginRecording`,
// g_game.c) it holds inputs, not pictures: the game works out the rest again.
// It also holds what that format has no room for: the loadout, without which
// a replay goes wrong at the first shot, and the agent's comments.
//
// A demo keeps a turn's top byte only, and the game being recorded has to
// turn as coarsely, to match. Ours keeps all of it, so an agent needn't.
import { SKILLS, type TicCmd } from '../core/game';
import { checkCmd, type Snapshot } from './HeadlessGame';
import type { JournalEvent } from './journal';
import type { Attempt, RunState } from './run';

const FORMAT = 'mcp-doom recording';
const VERSION = 1;
/** Ten hours: long past any attempt, but not so long that a bad file hangs the page. */
const MAX_LENGTH = 10 * 60 * 60 * 35;

export interface Comment {
  /** Tics since the attempt started. */
  readonly tic: number;
  readonly text: string;
}

/** The same input for a number of tics: how many, then `forwardmove`, `sidemove`, `angleturn` and `buttons`. */
type Repeated = readonly [number, number, number, number, number];

/** Plain JSON. */
export interface Recording {
  readonly format: typeof FORMAT;
  readonly version: typeof VERSION;
  /** `wadHash` of the WAD it was played on. */
  readonly wad: number;
  readonly start: Omit<Snapshot, 'cmds' | 'hash'>;
  /** Which attempt of its run: 1 for the first. */
  readonly attempt: number;
  readonly state: RunState;
  readonly inputs: readonly Repeated[];
  /** In order. */
  readonly comments: readonly Comment[];
  /** The sim's, after the last input, to check a replay by. */
  readonly hash: number;
}

/** Looked up once, not for each of a WAD's millions of numbers. */
const { imul } = Math;

/** Tells one WAD from another: FNV-1a (as `Framebuffer#hash`), but four bytes at a time, since a WAD is big. */
export function wadHash(wad: ArrayBuffer): number {
  const words = new Uint32Array(wad, 0, wad.byteLength >>> 2);
  let h = 0x811c9dc5 ^ wad.byteLength;
  for (let i = 0; i < words.length; i++) h = imul(h ^ words[i]!, 0x01000193);
  for (const byte of new Uint8Array(wad, words.byteLength)) h = imul(h ^ byte, 0x01000193); // up to three left over
  return h >>> 0;
}

/** An agent gives the same input many tics running, so each is written once, with a count. */
function repeats(cmds: readonly TicCmd[]): Repeated[] {
  const out: [number, number, number, number, number][] = [];
  for (const { forwardmove, sidemove, angleturn, buttons } of cmds) {
    const last = out.at(-1);
    if (last && last[1] === forwardmove && last[2] === sidemove && last[3] === angleturn && last[4] === buttons) last[0]++;
    else out.push([1, forwardmove, sidemove, angleturn, buttons]);
  }
  return out;
}

/** Records an attempt: `snapshot` is its game's, and `events` the run's journal. */
export function makeRecording({ wad, snapshot, attempt, events }: { wad: number; snapshot: Snapshot; attempt: Attempt; events: readonly JournalEvent[] }): Recording {
  const { cmds, hash, ...start } = snapshot;
  const comments = events.flatMap((event) => (event.kind === 'said' && event.attempt === attempt.number ? [{ tic: event.tic, text: event.text }] : []));
  return { format: FORMAT, version: VERSION, wad, start, attempt: attempt.number, state: attempt.state, inputs: repeats(cmds), comments, hash };
}

/** Every input, one a tic. */
export const recordedCmds = ({ inputs }: Recording): TicCmd[] =>
  inputs.flatMap(([n, forwardmove, sidemove, angleturn, buttons]) => Array.from({ length: n }, () => ({ forwardmove, sidemove, angleturn, buttons })));

export const recordedTics = ({ inputs }: Recording): number => inputs.reduce((sum, [n]) => sum + n, 0);

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** `value`, from a file, as a recording. Throws, saying what's wrong with it, if it isn't one. */
export function parseRecording(value: unknown): Recording {
  if (!isObject(value) || value['format'] !== FORMAT) throw new Error('this is not a recording');
  if (value['version'] !== VERSION) throw new Error(`this recording is version ${String(value['version'])}, and we can only read ${VERSION}`);
  const bad = (what: string): Error => new Error(`this recording is damaged: ${what}`);
  const { start, inputs, comments, state } = value;
  if (!isObject(start) || typeof start['map'] !== 'string' || !SKILLS.some((s) => s === start['skill']) || typeof start['nomonsters'] !== 'boolean' || !(start['loadout'] === null || isObject(start['loadout']))) throw bad('start');
  if (!Array.isArray(inputs)) throw bad('inputs');
  let length = 0;
  for (const input of inputs as unknown[]) {
    if (!Array.isArray(input) || input.length !== 5 || !input.every(Number.isInteger)) throw bad('inputs');
    const [n, forwardmove, sidemove, angleturn, buttons] = input as [number, number, number, number, number];
    checkCmd({ forwardmove, sidemove, angleturn, buttons });
    length += n;
    if (n < 1 || length > MAX_LENGTH) throw bad('inputs');
  }
  if (!Array.isArray(comments) || !comments.every((c: unknown) => isObject(c) && isCount(c['tic']) && typeof c['text'] === 'string')) throw bad('comments');
  if (state !== 'playing' && state !== 'died' && state !== 'completed' && state !== 'abandoned') throw bad('state');
  for (const name of ['wad', 'hash', 'attempt']) if (!isCount(value[name])) throw bad(name);
  return value as unknown as Recording; // checked above, field by field; the game checks the loadout when it's put on
}

/** Throws if `recording` was made on a WAD other than the one whose hash is `wad`: its replay would be nonsense. */
export function checkWad(recording: Recording, wad: number): void {
  if (recording.wad !== wad) throw new Error('this was recorded on another WAD');
}
