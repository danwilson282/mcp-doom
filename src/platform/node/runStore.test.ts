import { afterEach, describe, expect, it } from '@jest/globals';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EVENTS, INFO, recordingOf } from '../../../test/helpers/runFixtures';
import { describeRunStore } from '../../../test/helpers/runStoreContract';
import { FileRunStore } from './runStore';

const folders: string[] = [];
const folder = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'runs-'));
  folders.push(made);
  return join(made, 'runs'); // not there yet: the store makes it
};
afterEach(() => {
  for (const made of folders.splice(0)) rmSync(made, { recursive: true });
});
const NOON = () => new Date(2026, 11, 24, 12, 5, 9);

describeRunStore('FileRunStore', () => {
  let second = 0;
  return new FileRunStore(folder(), () => new Date(2026, 11, 24, 12, 5, second++));
});

describe('FileRunStore', () => {
  it('a folder a run, named by when it started, with files a person can read', async () => {
    const root = folder();
    const store = new FileRunStore(root, NOON);
    expect(await store.create(INFO)).toBe('2026-12-24-120509-MAP01');
    expect(await store.create(INFO)).toBe('2026-12-24-120509-MAP01-2');
    await store.append('2026-12-24-120509-MAP01', EVENTS);
    expect(readdirSync(join(root, '2026-12-24-120509-MAP01')).sort()).toEqual(['journal.jsonl', 'run.json']);
    expect(readFileSync(join(root, '2026-12-24-120509-MAP01', 'journal.jsonl'), 'utf8').split('\n')[0]).toBe('{"attempt":1,"tic":0,"kind":"start"}');
  });

  it('reads back in another process: a new store on the same folder', async () => {
    const root = folder();
    const id = await new FileRunStore(root, NOON).create(INFO);
    await new FileRunStore(root).append(id, EVENTS);
    expect(await new FileRunStore(root).load(id)).toEqual({ id, info: INFO, events: EVENTS, results: null, agent: { model: null, effort: null } });
  });

  it('a last line cut short by a crash costs that line; anything else wrong is an error', async () => {
    const root = folder();
    const store = new FileRunStore(root, NOON);
    const id = await store.create(INFO);
    await store.append(id, EVENTS);
    const file = join(root, id, 'journal.jsonl');
    appendFileSync(file, '{"attempt":1,"ti');
    expect((await store.load(id)).events).toEqual(EVENTS);
    // The next line mustn't be stuck onto the broken one.
    await store.append(id, EVENTS.slice(0, 1));
    expect((await store.load(id)).events).toEqual([...EVENTS, EVENTS[0]]);
    writeFileSync(file, '{"kind":"dance"}\n{"attempt":1,"tic":0,"kind":"start"}\n');
    await expect(store.load(id)).rejects.toThrow(/journal.jsonl, line 1/);
  });

  it('a recording is a file of its own, and a damaged one says so', async () => {
    const root = folder();
    const store = new FileRunStore(root, NOON);
    const id = await store.create(INFO);
    await store.saveRecording(id, recordingOf(1, 5));
    expect(readdirSync(join(root, id)).sort()).toEqual(['attempt-1.json', 'journal.jsonl', 'run.json']); // and nothing half-written
    writeFileSync(join(root, id, 'attempt-1.json'), '{"format":"zip"}');
    await expect(store.loadRecording(id, 1)).rejects.toThrow(/not a recording/);
    writeFileSync(join(root, id, 'notes.txt'), 'mine');
    expect(await store.recordings(id)).toEqual([1]);
    await expect(store.loadRecording(id, Number.NaN)).rejects.toThrow(/no recording/);
  });

  it('an id can’t lead out of the folder', async () => {
    const store = new FileRunStore(folder(), NOON);
    for (const id of ['../secrets', '..', 'a/b', '']) await expect(store.load(id)).rejects.toThrow(/no run/);
  });

  it('a map’s name can’t either', async () => {
    expect(await new FileRunStore(folder(), NOON).create({ ...INFO, map: '../X' })).toBe('2026-12-24-120509-X');
  });
});
