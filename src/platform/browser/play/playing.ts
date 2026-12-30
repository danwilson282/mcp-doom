// The engine's page (../main.ts) as a page to play on, not to work on the
// engine with. A page that wants that calls `play`, which says where the WAD
// comes from and then starts it.
import { type Bindings, DEFAULT_BINDINGS } from '../input';

export interface NamedWad {
  readonly name: string;
  readonly bytes: ArrayBuffer;
}

/** Null on the page for working on the engine, which has debug keys and overlays, and takes its settings from the URL. */
export const playing: { wad: (() => Promise<NamedWad>) | null } = { wad: null };

/**
 * The original's keys, with W A S D as well, and Enter to fire: the original
 * has Ctrl, but on a Mac Ctrl with an arrow changes desktop.
 */
export const PLAY_BINDINGS: Bindings = {
  ...DEFAULT_BINDINGS,
  KeyW: 'forward',
  KeyS: 'backward',
  KeyA: 'strafeLeft',
  KeyD: 'strafeRight',
  KeyE: 'use',
  Enter: 'fire',
};

export async function play(wad: () => Promise<NamedWad>): Promise<void> {
  playing.wad = wad;
  await import('../main'); // it runs as it loads, so not before now
}
