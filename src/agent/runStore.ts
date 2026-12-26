// Where runs are kept, so that one can be read back after the program, or
// the agent's context, has gone. The rules are here, with a version that
// only remembers while it's running; one that writes files is in
// platform/node/runStore.ts, as this folder may not touch a disk.
import type { Skill } from '../core/game';
import { type AgentName, NOBODY } from './agentName';
import type { Journal, JournalEvent } from './journal';
import type { Loadout } from './loadout';
import { type Recording, recordedTics } from './recording';
import type { RunState } from './run';
import type { Results } from './score';

/** How a run was set up. Plain JSON. */
export interface RunInfo {
  readonly map: string;
  readonly skill: Skill;
  readonly loadout: Loadout;
}

export interface StoredRun {
  readonly id: string;
  readonly info: RunInfo;
  readonly events: readonly JournalEvent[];
  /** Null if the level was never finished. */
  readonly results: Results | null;
  readonly agent: AgentName;
}

/** Async, because a browser's storage is. Events are only ever added. */
export interface RunStore {
  /** Makes a place for a new run, and returns its id. */
  create(info: RunInfo): Promise<string>;
  append(id: string, events: readonly JournalEvent[]): Promise<void>;
  /** Keeps what a finished run came to. */
  saveResults(id: string, results: Results): Promise<void>;
  /** Keeps who played, in place of whoever it said before. */
  saveAgent(id: string, agent: AgentName): Promise<void>;
  /** Rejects if there's no such run. */
  load(id: string): Promise<StoredRun>;
  /** Every run's id, oldest first. */
  list(): Promise<readonly string[]>;
  /** Keeps an attempt's recording, in place of any it had. */
  saveRecording(id: string, recording: Recording): Promise<void>;
  /** Rejects if there isn't one, or it can't be read. */
  loadRecording(id: string, attempt: number): Promise<Recording>;
  /** Which attempts have one, in order. */
  recordings(id: string): Promise<readonly number[]>;
}

/** A recording, for someone choosing which to watch. */
export interface RecordingInfo {
  /** The run's id. */
  readonly run: string;
  readonly attempt: number;
  readonly map: string;
  readonly skill: Skill;
  readonly state: RunState;
  readonly tics: number;
}

/** The recordings of the last `runs` runs on the WAD whose hash is `wad`, newest run first. Leaves out attempts that never moved, and files that can't be read. */
export async function listRecordings(store: RunStore, wad: number, runs: number): Promise<RecordingInfo[]> {
  const listed: RecordingInfo[] = [];
  let left = runs;
  for (const run of [...(await store.list())].reverse()) {
    if (left === 0) break;
    const attempts = await store.recordings(run);
    const found = await Promise.allSettled(attempts.map((attempt) => store.loadRecording(run, attempt)));
    const ours = found.flatMap((result) => {
      if (result.status === 'rejected' || result.value.wad !== wad) return [];
      const { attempt, start, state } = result.value;
      const tics = recordedTics(result.value);
      return tics > 0 ? [{ run, attempt, map: start.map, skill: start.skill, state, tics }] : [];
    });
    if (ours.length > 0) left--;
    listed.push(...ours);
  }
  return listed;
}

interface Kept {
  readonly info: RunInfo;
  readonly events: JournalEvent[];
  readonly recordings: Map<number, Recording>;
  results: Results | null;
  agent: AgentName;
}

/** Keeps runs for as long as the program runs. */
export class MemoryRunStore implements RunStore {
  private readonly runs = new Map<string, Kept>();

  async create(info: RunInfo): Promise<string> {
    const id = `run-${this.runs.size + 1}`;
    this.runs.set(id, { info, events: [], recordings: new Map(), results: null, agent: NOBODY });
    return id;
  }

  async append(id: string, events: readonly JournalEvent[]): Promise<void> {
    this.get(id).events.push(...events);
  }

  async load(id: string): Promise<StoredRun> {
    const { info, events, results, agent } = this.get(id);
    return { id, info, events: [...events], results, agent };
  }

  async list(): Promise<readonly string[]> {
    return [...this.runs.keys()];
  }

  async saveResults(id: string, results: Results): Promise<void> {
    this.get(id).results = results;
  }

  async saveAgent(id: string, agent: AgentName): Promise<void> {
    this.get(id).agent = agent;
  }

  async saveRecording(id: string, recording: Recording): Promise<void> {
    this.get(id).recordings.set(recording.attempt, recording);
  }

  async loadRecording(id: string, attempt: number): Promise<Recording> {
    const recording = this.get(id).recordings.get(attempt);
    if (!recording) throw new Error(`no recording of attempt ${attempt}`);
    return recording;
  }

  async recordings(id: string): Promise<readonly number[]> {
    return [...this.get(id).recordings.keys()].sort((a, b) => a - b);
  }

  private get(id: string): Kept {
    const run = this.runs.get(id);
    if (!run) throw new Error(`no run ${id}`);
    return run;
  }
}

/** Copies a journal to a store as it grows. */
export class JournalSaver {
  private saved = 0;
  /** The save before this one, so that they can't overlap. */
  private last: Promise<void> = Promise.resolve();

  constructor(
    private readonly journal: Pick<Journal, 'events'>,
    private readonly store: RunStore,
    private readonly id: string,
  ) {}

  /** Saves what's new. If that fails it rejects, and the next save tries the same events again. */
  save(): Promise<void> {
    const save = async (): Promise<void> => {
      const fresh = this.journal.events.slice(this.saved);
      if (fresh.length === 0) return;
      await this.store.append(this.id, fresh);
      this.saved += fresh.length;
    };
    this.last = this.last.then(save, save);
    return this.last;
  }
}
