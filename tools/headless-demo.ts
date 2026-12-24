/**
 * headless-demo: play a short scripted game with no browser, and save what
 * the player saw.
 *
 *   npx tsx tools/headless-demo.ts [wad] [folder]
 *
 * Writes a PNG after each step of the script (to headless/ by default), and
 * prints what an agent would be told. e2e/headless.spec.ts presses the same
 * keys in the browser, and checks that the pictures are the same.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type GameKeys, noKeys, type TicCmd, TicCmdBuilder } from '../src/core/game';
import type { Observation, Snapshot } from '../src/agent/HeadlessGame';
import { createSession } from '../src/platform/node/Session';
import { resolveWadPath } from '../src/platform/node/wadFile';

export interface ScriptStep {
  readonly name: string;
  /** The keys held down. */
  readonly keys: readonly (keyof GameKeys)[];
  readonly tics: number;
}

/** Freedoom 2's MAP14 starts facing three zombies. */
export const MAP = 'MAP14';
export const SCRIPT: readonly ScriptStep[] = [
  { name: 'start', keys: [], tics: 1 },
  { name: 'first-down', keys: ['fire'], tics: 40 },
  { name: 'second-down', keys: ['fire'], tics: 60 },
  { name: 'aim-left', keys: ['turnLeft'], tics: 6 },
  { name: 'all-down', keys: ['fire'], tics: 60 },
  { name: 'aim-back', keys: ['turnRight'], tics: 7 },
  { name: 'clips', keys: ['forward', 'speed'], tics: 20 },
];
/** The step we save the game after, and come back to. */
const SAVE_AFTER = 'first-down';

/** Each step's cmds, a tic at a time: what the browser makes of the same keys. */
export function scriptCmds(script: readonly ScriptStep[]): TicCmd[][] {
  const builder = new TicCmdBuilder(); // a turn key speeds up as it's held, so it has to see every tic
  return script.map(({ keys, tics }) => {
    const held = noKeys();
    for (const key of keys) held[key] = true;
    return Array.from({ length: tics }, () => builder.build(held));
  });
}

function describeStep(name: string, seen: Observation): string {
  const { position, stats, kills, things } = seen;
  const monsters = things.filter(({ kind }) => kind === 'monster');
  const sight = monsters.map(({ type, distance, bearing }) => `${type} ${distance.toFixed(0)} away, ${Math.abs(bearing).toFixed(0)}° ${bearing < 0 ? 'right' : 'left'}`);
  return `${name.padEnd(12)} tic ${String(seen.tic).padStart(3)}  at ${position.x.toFixed(0)},${position.y.toFixed(0)}  health ${stats.health}  bullets ${stats.ammo[0]}  ${kills.found}/${kills.total} kills  sees: ${sight.join('; ') || 'no monsters'}`;
}

/** Plays the script, writes the pictures to `folder`, and returns the text to print. */
export function headlessDemo(wad: ArrayBuffer, folder: string): string {
  mkdirSync(folder, { recursive: true });
  const session = createSession({ wad, map: MAP });
  const cmds = scriptCmds(SCRIPT);
  const lines: string[] = [];
  let saved: { snapshot: Snapshot; tic: number; hash: number } | null = null;
  for (const [i, { name }] of SCRIPT.entries()) {
    const seen = session.step(cmds[i]!);
    writeFileSync(join(folder, `${i + 1}-${name}.png`), session.screenshot(5, 6));
    lines.push(`${describeStep(name, seen)}  screen ${session.screenHash().toString(16)}`);
    if (name === SAVE_AFTER) saved = { snapshot: session.snapshot(), tic: seen.tic, hash: session.screenHash() };
  }
  if (saved) {
    session.restore(saved.snapshot);
    lines.push(`restored tic ${saved.tic}: ${session.screenHash() === saved.hash ? 'the same picture' : 'a DIFFERENT picture'}`);
  }
  return lines.join('\n');
}

function main([file = 'freedoom2.wad', folder = 'headless']: string[]): void {
  try {
    // Copy into a fresh ArrayBuffer: a Node Buffer may be a window on a pooled one.
    const wad = new Uint8Array(readFileSync(resolveWadPath(file))).buffer;
    const start = performance.now();
    console.log(headlessDemo(wad, folder));
    console.log(`${SCRIPT.length} pictures in ${folder}/, ${Math.round(performance.now() - start)} ms`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

// Run only when executed as a script, not when imported by the tests.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
