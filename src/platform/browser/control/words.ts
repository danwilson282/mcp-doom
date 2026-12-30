// What a page tells the user about a run, in words. The control room and the
// WebMCP page (webmcp/main.ts) say it the same way.
import type { Attempt } from '../../../agent/run';
import type { Stopped } from '../../../agent/turn';
import { TICRATE } from '../../../core/game';
import type { LiveView } from './live';

const STOPPED: Readonly<Record<Stopped, string>> = {
  done: 'did all of it',
  limit: 'stopped: long enough, with a monster in view',
  hurt: 'stopped: it was hurt',
  monster: 'stopped: a monster came into view',
  died: 'it died',
  completed: 'it reached the exit',
};

export const seconds = (tics: number): string => `${(tics / TICRATE).toFixed(1)} s`;

/** An attempt, for a list: "2: died, 14.0 s". */
export const attemptLine = ({ number, tics, state }: Attempt): string => `${number}: ${state}, ${seconds(tics)}`;

/** The last turn: what the agent asked for, and how much of it it got. */
export const turnLines = (turn: LiveView<never>['turn']): string => (turn ? `${turn.slip}\n${STOPPED[turn.result.stopped]}, ${turn.result.tics} of ${turn.result.asked} tics` : 'none yet');
