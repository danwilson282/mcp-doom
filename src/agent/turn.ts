// A turn: one slip, carried out. The game only moves while a turn is
// running, so an agent can think for as long as it likes in between.
//
// An agent can't see while its slip runs, so a turn is short, shorter still
// with a monster in view, and ends early when something happens that would
// make a person change their mind.
import { MAX_TICS, MAX_TICS_IN_DANGER } from './config/limits';
import type { Run } from './run';
import { slipToCmds } from './slip';
import { monstersInView } from './view/things';

/**
 * Why a turn ended: the slip was `done`; it was longer than a turn can be
 * (`limit`); the player was `hurt`; a `monster` came into view; or the
 * attempt is over, `died` or `completed`.
 */
export type Stopped = 'done' | 'limit' | 'hurt' | 'monster' | 'died' | 'completed';

export interface TurnResult {
  /** How many tics ran. */
  readonly tics: number;
  /** How many the slip asked for. */
  readonly asked: number;
  readonly stopped: Stopped;
}

/**
 * Plays `slip` on `run`, a tic at a time, until it's done or there's a
 * reason to stop. Throws a `SlipError`, having run nothing, if the slip
 * makes no sense; and an error if the attempt is already over. `onTic` is
 * called after each tic, the last one too.
 */
export function playTurn(run: Run, slip: string, onTic: () => void = () => {}): TurnResult {
  const cmds = slipToCmds(slip);
  const seen = new Set(monstersInView(run.game));
  const limit = seen.size > 0 ? MAX_TICS_IN_DANGER : MAX_TICS;
  let tics = 0;
  const end = (stopped: Stopped): TurnResult => ({ tics, asked: cmds.length, stopped });

  for (const cmd of cmds.slice(0, limit)) {
    const health = run.game.player!.health;
    const state = run.tick(cmd);
    tics++;
    onTic();
    if (state !== 'playing') return end(state);
    if (run.game.player!.health < health) return end('hurt');
    if (monstersInView(run.game).some((monster) => !seen.has(monster))) return end('monster');
  }
  return end(cmds.length > limit ? 'limit' : 'done');
}
