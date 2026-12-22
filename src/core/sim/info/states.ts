// The state table: every frame of every animation in the game. Our
// `states[NUMSTATES]` (info.c) and `statenum_t` (info.h). The rows themselves
// are ported in stateRows.ts; this turns their names into numbers.
import { STATE_ROWS } from './stateRows';
import { sprnames } from './sprnames';

/**
 * One frame of a thing's animation: `state_t` (info.h). A mobj is always in
 * exactly one state; when its tics run out it moves to `nextstate`.
 */
export interface State {
  /** Its `statenum_t` name, e.g. S_TROO_STND. */
  readonly name: string;
  /** Index into `sprnames`. */
  readonly sprite: number;
  /** Frame number (A = 0), maybe with FF_FULLBRIGHT. */
  readonly frame: number;
  /** How long it lasts, in tics. -1: forever (vanilla never ticks it). */
  readonly tics: number;
  /** The `A_*` action run on entering it, by name (see actions.ts), or null. */
  readonly action: string | null;
  /** Where it goes when its tics run out. S_NULL removes the thing. */
  readonly nextstate: number;
}

/** `NUMSTATES` (info.h). */
export const NUMSTATES = 967;

const numbers = new Map(STATE_ROWS.map(([name], n) => [name, n]));

/** A state's number from its `statenum_t` name. Throws on a name info.h doesn't have. */
export function stateNum(name: string): number {
  const n = numbers.get(name);
  if (n === undefined) throw new Error(`no state ${name}`);
  return n;
}

function spriteNum(name: string): number {
  const n = sprnames.indexOf(name);
  if (n < 0) throw new Error(`no sprite ${name}`);
  return n;
}

/** Every state, by number. */
export const states: readonly State[] = STATE_ROWS.map(([name, sprite, frame, tics, action, nextstate]) => ({
  name,
  sprite: spriteNum(sprite),
  frame,
  tics,
  action,
  nextstate: stateNum(nextstate),
}));

/** The "no state": entering it removes the thing (`P_SetMobjState`). */
export const S_NULL = 0;
/** The player standing still. */
export const S_PLAY = stateNum('S_PLAY');
/** The first of the player's four running frames. */
export const S_PLAY_RUN1 = stateNum('S_PLAY_RUN1');
/** The player raising their gun to fire (12 tics), then back to standing. */
export const S_PLAY_ATK1 = stateNum('S_PLAY_ATK1');
/** The player's firing frame, lit by the muzzle flash (6 tics), then S_PLAY_ATK1. */
export const S_PLAY_ATK2 = stateNum('S_PLAY_ATK2');
