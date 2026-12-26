// A run, its journal, its recordings and its results, made up. No Jest in here, so that Playwright can use them too.
import type { JournalEvent } from '../../src/agent/journal';
import { loadoutFor } from '../../src/agent/loadout';
import { makeRecording, type Recording } from '../../src/agent/recording';
import type { RunInfo } from '../../src/agent/runStore';
import { type Figures, type Results, scoreOf } from '../../src/agent/score';
import { emptyTicCmd, sk_medium } from '../../src/core/game';

export const INFO: RunInfo = { map: 'MAP01', skill: sk_medium, loadout: loadoutFor('MAP01', sk_medium) };
export const EVENTS: readonly JournalEvent[] = [
  { attempt: 1, tic: 0, kind: 'start' },
  { attempt: 1, tic: 0, kind: 'said', text: 'ooh, “slime” \\ 💚' },
  { attempt: 1, tic: 9, kind: 'end', state: 'died', by: null, east: -5, north: 7 },
];

const FIGURES: Figures = { kills: 8, maxkills: 10, items: 1, maxitems: 4, secrets: 0, maxsecrets: 1, time: 2100, par: 30, health: 60 };
export const RESULTS: Results = { map: 'MAP01', skill: sk_medium, figures: FIGURES, score: scoreOf(FIGURES, 1, { map: 'MAP01', skill: sk_medium }), attempts: 2, tics: 3000, calls: 42 };
/** A recording of `tics` tics of standing still. */
export const recordingOf = (attempt: number, tics: number): Recording =>
  makeRecording({
    wad: 1,
    snapshot: { ...INFO, nomonsters: false, cmds: Array.from({ length: tics }, emptyTicCmd), hash: tics },
    attempt: { number: attempt, tics, state: 'died' },
    events: EVENTS,
  });
