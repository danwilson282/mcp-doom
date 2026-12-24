// Runs on disk: a folder for each, named by when it started, holding
// run.json (how it was set up) and journal.jsonl (an event a line, only ever
// added to).
import { access, appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type JournalEvent, parseEvent } from '../../agent/journal';
import type { RunInfo, RunStore, StoredRun } from '../../agent/runStore';

const INFO = 'run.json';
const JOURNAL = 'journal.jsonl';
/** Letters, digits and dashes: a name, never a path. */
const ID = /^[A-Za-z0-9-]+$/;

const codeOf = (err: unknown): unknown => (typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined);

/** Local time, in a form that sorts, to the second: 2026-12-24-120509. */
function stamp(date: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

/** One line of a journal: undefined if it isn't whole, as when a crash cut it short. */
function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

export class FileRunStore implements RunStore {
  /** `root` is made when it's first needed. */
  constructor(
    private readonly root: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(info: RunInfo): Promise<string> {
    await mkdir(this.root, { recursive: true });
    const name = `${stamp(this.now())}-${info.map.replace(/[^A-Za-z0-9]/g, '')}`;
    for (let n = 1; ; n++) {
      const id = n === 1 ? name : `${name}-${n}`;
      try {
        await mkdir(join(this.root, id)); // fails if it's there, so no two runs can share one
      } catch (err) {
        if (codeOf(err) === 'EEXIST') continue;
        throw err;
      }
      await writeFile(join(this.root, id, JOURNAL), '');
      await writeFile(join(this.root, id, INFO), `${JSON.stringify(info, null, 2)}\n`);
      return id;
    }
  }

  async append(id: string, events: readonly JournalEvent[]): Promise<void> {
    const file = join(await this.folder(id), JOURNAL);
    if (events.length === 0) return;
    // A crash can leave half a line at the end. Close it off, or the next event would be lost with it.
    const before = await readFile(file, 'utf8');
    const gap = before === '' || before.endsWith('\n') ? '' : '\n';
    await appendFile(file, gap + events.map((event) => `${JSON.stringify(event)}\n`).join(''));
  }

  async load(id: string): Promise<StoredRun> {
    const folder = await this.folder(id);
    const info = JSON.parse(await readFile(join(folder, INFO), 'utf8')) as RunInfo; // our own file, written in one go by `create`
    const events: JournalEvent[] = [];
    for (const [i, line] of (await readFile(join(folder, JOURNAL), 'utf8')).split('\n').entries()) {
      const value = parseLine(line);
      if (value === undefined) continue;
      const event = parseEvent(value);
      if (event) events.push(event);
      else throw new Error(`${join(folder, JOURNAL)}, line ${i + 1}: not a journal event`);
    }
    return { id, info, events };
  }

  async list(): Promise<readonly string[]> {
    try {
      const entries = await readdir(this.root, { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory() && ID.test(entry.name)).map(({ name }) => name).sort();
    } catch (err) {
      if (codeOf(err) === 'ENOENT') return []; // no runs yet
      throw err;
    }
  }

  private async folder(id: string): Promise<string> {
    const folder = join(this.root, id);
    if (ID.test(id)) {
      try {
        await access(join(folder, INFO));
        return folder;
      } catch (err) {
        if (codeOf(err) !== 'ENOENT') throw err;
      }
    }
    throw new Error(`no run ${id}`);
  }
}
