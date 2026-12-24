// Where runs are kept, so that one can be read back after the program, or
// the agent's context, has gone. The rules are here, with a version that
// only remembers while it's running; one that writes files is in
// platform/node/runStore.ts, as this folder may not touch a disk.
import type { Skill } from '../core/game';
import type { Journal, JournalEvent } from './journal';
import type { Loadout } from './loadout';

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
}

/** Async, because a browser's storage is. Events are only ever added. */
export interface RunStore {
  /** Makes a place for a new run, and returns its id. */
  create(info: RunInfo): Promise<string>;
  append(id: string, events: readonly JournalEvent[]): Promise<void>;
  /** Rejects if there's no such run. */
  load(id: string): Promise<StoredRun>;
  /** Every run's id, oldest first. */
  list(): Promise<readonly string[]>;
}

/** Keeps runs for as long as the program runs. */
export class MemoryRunStore implements RunStore {
  private readonly runs = new Map<string, { info: RunInfo; events: JournalEvent[] }>();

  async create(info: RunInfo): Promise<string> {
    const id = `run-${this.runs.size + 1}`;
    this.runs.set(id, { info, events: [] });
    return id;
  }

  async append(id: string, events: readonly JournalEvent[]): Promise<void> {
    this.get(id).events.push(...events);
  }

  async load(id: string): Promise<StoredRun> {
    const { info, events } = this.get(id);
    return { id, info, events: [...events] };
  }

  async list(): Promise<readonly string[]> {
    return [...this.runs.keys()];
  }

  private get(id: string): { info: RunInfo; events: JournalEvent[] } {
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
