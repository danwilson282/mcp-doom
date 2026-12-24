/**
 * demo-trace: play a WAD's demo without a screen, and print what happens.
 *
 *   npm run demo-trace -- <wad> [DEMO1]              a line a second
 *   npm run demo-trace -- <wad> DEMO1 --every 1      a line a tic
 *   npm run demo-trace -- <wad> DEMO1 --state 400    everything, after tic 400
 *
 * To hunt a desync, save the first from before and after a change, and
 * `diff` them: the first line that differs is the tic. Then do the same with
 * --state at that tic, and the first line that differs is the thing.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadDemo, stateLines, TICRATE, type TicTrace, traceDemo } from '../src/core/game';
import { loadLevel } from '../src/core/map';
import { FRACUNIT } from '../src/core/math';
import { loadTextures } from '../src/core/render';
import { listMaps, Wad } from '../src/core/wad';
import { resolveWadPath } from '../src/platform/node/wadFile';

const USAGE = 'usage: npm run demo-trace -- <wad> [demo] [--every tics] [--state tic]';

export interface TraceOptions {
  /** Print every how many tics. */
  readonly every: number;
  /** Print the whole state after this tic instead, or null. */
  readonly state: number | null;
}

/** The command line, read. Throws if it makes no sense. */
export function parseArgs(args: readonly string[]): TraceOptions & { file: string; name: string } {
  const names: string[] = [];
  let every = TICRATE;
  let state: number | null = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith('--')) {
      names.push(arg);
      continue;
    }
    if (arg !== '--every' && arg !== '--state') throw new Error(`unknown option ${arg}\n${USAGE}`);
    const n = Number(args[++i] ?? NaN);
    if (!Number.isInteger(n) || n < (arg === '--every' ? 1 : 0)) throw new Error(`${arg} needs a number of tics\n${USAGE}`);
    if (arg === '--every') every = n;
    else state = n;
  }
  const [file, name = 'DEMO1'] = names;
  if (file === undefined) throw new Error(USAGE);
  return { file, name, every, state };
}

const units = (fixed: number): string => (fixed / FRACUNIT).toFixed(1);
const degrees = (bam: number): string => ((bam / 2 ** 32) * 360).toFixed(0);

function row(t: TicTrace): string {
  const cells = [t.tic, units(t.x), units(t.y), degrees(t.angle), t.health, t.kills, t.rng].map(String);
  return `${line(cells)}  ${t.hash.toString(16).padStart(8, '0')}`;
}
const line = (cells: readonly string[]): string => cells.map((cell, i) => cell.padStart([6, 9, 9, 6, 7, 6, 4][i]!)).join(' ');

/** The text demo-trace prints. */
export function demoTrace(wad: Wad, lump: string, { every, state }: TraceOptions): string {
  const name = lump.toUpperCase();
  const demo = loadDemo(wad, name);
  const { length } = demo.cmds;
  // A test's WAD may have no textures; only a few floors need them.
  const textures = wad.findLumpIndex('TEXTURE1') >= 0 ? loadTextures(wad) : null;
  const levels = {
    maps: listMaps(wad),
    load: (map: string) => loadLevel(wad, map),
    ...(textures ? { textureheight: (texture: string) => textures.heightOf(texture) } : {}),
  };
  const lines = [
    `${name}: ${demo.mapName}, skill ${demo.skill + 1}, ${length} tics (${Math.round(length / TICRATE)} s)`,
    `${line(['tic', 'x', 'y', 'angle', 'health', 'kills', 'rng'])}  hash`,
  ];
  for (const { trace, game } of traceDemo(levels, demo)) {
    if (trace.tic === state) return stateLines(game).join('\n');
    if (trace.tic % every === 0 || trace.tic === length - 1) lines.push(row(trace));
  }
  if (state !== null) throw new Error(`${name} has only ${length} tics`);
  return lines.join('\n');
}

function main(args: string[]): void {
  try {
    const { file, name, ...options } = parseArgs(args);
    // Copy into a fresh ArrayBuffer: a Node Buffer may be a window on a pooled one.
    const wad = Wad.fromBuffer(new Uint8Array(readFileSync(resolveWadPath(file))).buffer);
    console.log(demoTrace(wad, name, options));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

// Run only when executed as a script, not when imported by the tests.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
