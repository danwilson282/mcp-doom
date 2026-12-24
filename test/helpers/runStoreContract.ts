import { describe, expect, it } from '@jest/globals';
import { emptyTicCmd, sk_medium } from '../../src/core/game';
import type { JournalEvent } from '../../src/agent/journal';
import { loadoutFor } from '../../src/agent/loadout';
import { makeRecording, type Recording } from '../../src/agent/recording';
import { type Figures, type Results, scoreOf } from '../../src/agent/score';
import type { RunInfo, RunStore } from '../../src/agent/runStore';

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

/** What every `RunStore` has to do, wherever it keeps things. */
export function describeRunStore(name: string, open: () => RunStore): void {
  describe(`${name}, as a RunStore`, () => {
    it('gives back what was put in, in order', async () => {
      const store = open();
      const id = await store.create(INFO);
      expect(await store.load(id)).toEqual({ id, info: INFO, events: [], results: null });
      await store.append(id, EVENTS.slice(0, 1));
      await store.append(id, []);
      await store.append(id, EVENTS.slice(1));
      expect(await store.load(id)).toEqual({ id, info: INFO, events: EVENTS, results: null });
    });

    it('keeps the results', async () => {
      const store = open();
      const id = await store.create(INFO);
      await store.saveResults(id, RESULTS);
      expect((await store.load(id)).results).toEqual(RESULTS);
      await expect(store.saveResults('nope', RESULTS)).rejects.toThrow(/no run nope/);
    });

    it('keeps runs apart, and lists them, oldest first', async () => {
      const store = open();
      expect(await store.list()).toEqual([]);
      const ids = [await store.create(INFO), await store.create({ ...INFO, map: 'MAP02' }), await store.create(INFO)];
      expect(new Set(ids).size).toBe(3);
      await store.append(ids[1]!, EVENTS);
      expect((await store.load(ids[0]!)).events).toEqual([]);
      expect(await store.list()).toEqual(ids);
    });

    it('keeps a recording of each attempt: the last one saved', async () => {
      const store = open();
      const id = await store.create(INFO);
      expect(await store.recordings(id)).toEqual([]);
      for (const recording of [recordingOf(1, 5), recordingOf(1, 9), recordingOf(2, 3)]) await store.saveRecording(id, recording);
      expect(await store.recordings(id)).toEqual([1, 2]);
      expect(await store.loadRecording(id, 1)).toEqual(recordingOf(1, 9));
      await expect(store.loadRecording(id, 3)).rejects.toThrow(/no recording of attempt 3/);
    });

    it('no such run is an error', async () => {
      const store = open();
      await expect(store.load('nope')).rejects.toThrow(/no run nope/);
      await expect(store.append('nope', EVENTS)).rejects.toThrow(/no run nope/);
      await expect(store.saveRecording('nope', recordingOf(1, 1))).rejects.toThrow(/no run nope/);
      await expect(store.recordings('nope')).rejects.toThrow(/no run nope/);
      await expect(store.loadRecording('nope', 1)).rejects.toThrow(/no run nope/);
    });

    it('what it gives back is a copy', async () => {
      const store = open();
      const id = await store.create(INFO);
      await store.append(id, EVENTS);
      const { events } = await store.load(id);
      (events as JournalEvent[]).pop();
      expect((await store.load(id)).events).toHaveLength(EVENTS.length);
    });
  });
}
