// Runs in the browser, for a page with no server to keep them. The same
// promises as the one that writes files (platform/node/runStore.ts), and the
// same tests. In the original, saved games went to disk (`M_WriteFile`, m_misc.c).
import { type AgentName, NOBODY } from '../../../agent/agentName';
import { type JournalEvent, parseEvent } from '../../../agent/journal';
import { parseRecording, type Recording } from '../../../agent/recording';
import type { RunInfo, RunStore, StoredRun } from '../../../agent/runStore';
import type { Results } from '../../../agent/score';
import { answer, EVENTS, RECORDINGS, RUNS, transact } from './database';

/** What's kept of a run, besides its journal and recordings. */
type Kept = Pick<StoredRun, 'info' | 'results' | 'agent'>;

/** The database counts the runs; an id is that count with a name. 0, which it never gives, if it isn't one of ours. */
const keyOf = (id: string): number => Number(/^run-(\d+)$/.exec(id)?.[1] ?? 0);
const idOf = (key: IDBValidKey): string => `run-${String(key)}`;

export class BrowserRunStore implements RunStore {
  constructor(private readonly database: Promise<IDBDatabase>) {}

  async create(info: RunInfo): Promise<string> {
    const kept: Kept = { info, results: null, agent: NOBODY };
    return idOf(await transact(await this.database, [RUNS], 'readwrite', (store) => answer(store(RUNS).add(kept))));
  }

  append(id: string, events: readonly JournalEvent[]): Promise<void> {
    return this.within(id, 'readwrite', [EVENTS], async (_, store) => {
      for (const event of events) store(EVENTS).add({ run: keyOf(id), event });
    });
  }

  load(id: string): Promise<StoredRun> {
    return this.within(id, 'readonly', [EVENTS], async (kept, store) => {
      const rows = (await answer(store(EVENTS).index('run').getAll(keyOf(id)))) as { event: unknown }[]; // put there by `append`
      const events = rows.map(({ event }) => {
        const parsed = parseEvent(event); // perhaps by an older version of this page
        if (!parsed) throw new Error(`${id} has something in it that is not a journal event`);
        return parsed;
      });
      return { id, ...kept, events };
    });
  }

  async list(): Promise<readonly string[]> {
    const keys = await transact(await this.database, [RUNS], 'readonly', (store) => answer(store(RUNS).getAllKeys()));
    return keys.map(idOf); // in order: they're numbers here, so 10 comes after 9
  }

  saveResults(id: string, results: Results): Promise<void> {
    return this.change(id, { results });
  }

  saveAgent(id: string, agent: AgentName): Promise<void> {
    return this.change(id, { agent });
  }

  saveRecording(id: string, recording: Recording): Promise<void> {
    return this.within(id, 'readwrite', [RECORDINGS], async (_, store) => {
      await answer(store(RECORDINGS).put(recording, [keyOf(id), recording.attempt]));
    });
  }

  async loadRecording(id: string, attempt: number): Promise<Recording> {
    if (!(await this.recordings(id)).includes(attempt)) throw new Error(`no recording of attempt ${attempt}`);
    return this.within(id, 'readonly', [RECORDINGS], async (_, store) => parseRecording(await answer(store(RECORDINGS).get([keyOf(id), attempt]))));
  }

  recordings(id: string): Promise<readonly number[]> {
    return this.within(id, 'readonly', [RECORDINGS], async (_, store) => {
      const run = keyOf(id);
      const keys = (await answer(store(RECORDINGS).getAllKeys(IDBKeyRange.bound([run], [run + 1], false, true)))) as [number, number][]; // as `saveRecording` made them
      return keys.map(([, attempt]) => attempt);
    });
  }

  private change(id: string, changes: Partial<Kept>): Promise<void> {
    return this.within(id, 'readwrite', [], async (kept, store) => {
      await answer(store(RUNS).put({ ...kept, ...changes }, keyOf(id)));
    });
  }

  /** One transaction on a run, and on `others` too. Rejects if there's no such run. */
  private async within<T>(id: string, mode: 'readonly' | 'readwrite', others: readonly string[], work: (kept: Kept, store: (name: string) => IDBObjectStore) => Promise<T>): Promise<T> {
    return transact(await this.database, [RUNS, ...others], mode, async (store) => {
      const kept = (await answer(store(RUNS).get(keyOf(id)))) as Kept | undefined; // put there by `create`
      if (!kept) throw new Error(`no run ${id}`);
      return work(kept, store);
    });
  }
}
