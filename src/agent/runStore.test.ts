import { describe, expect, it } from '@jest/globals';
import { EVENTS, INFO, recordingOf } from '../../test/helpers/runFixtures';
import { describeRunStore } from '../../test/helpers/runStoreContract';
import type { JournalEvent } from './journal';
import { JournalSaver, listRecordings, MemoryRunStore } from './runStore';

describeRunStore('MemoryRunStore', () => new MemoryRunStore());

describe('listRecordings', () => {
  it('newest run first, attempts in order, and none that never moved', async () => {
    const store = new MemoryRunStore();
    const [old, recent] = [await store.create(INFO), await store.create({ ...INFO, map: 'MAP02' })];
    for (const recording of [recordingOf(1, 5), recordingOf(2, 7), recordingOf(3, 0)]) await store.saveRecording(old, recording);
    await store.saveRecording(recent, { ...recordingOf(1, 9), start: { ...recordingOf(1, 9).start, map: 'MAP02' } });
    expect(await listRecordings(store, 1, 10)).toEqual([
      { run: recent, attempt: 1, map: 'MAP02', skill: INFO.skill, state: 'died', tics: 9 },
      { run: old, attempt: 1, map: 'MAP01', skill: INFO.skill, state: 'died', tics: 5 },
      { run: old, attempt: 2, map: 'MAP01', skill: INFO.skill, state: 'died', tics: 7 },
    ]);
    expect(await listRecordings(store, 1, 1)).toHaveLength(1); // that many runs
  });

  it('only those made on this WAD, however many others came after', async () => {
    const store = new MemoryRunStore();
    const ours = await store.create(INFO);
    await store.saveRecording(ours, recordingOf(1, 5)); // on WAD 1
    for (let i = 0; i < 3; i++) await store.saveRecording(await store.create(INFO), { ...recordingOf(1, 5), wad: 2 });
    expect(await listRecordings(store, 1, 1)).toMatchObject([{ run: ours }]);
    expect(await listRecordings(store, 2, 10)).toHaveLength(3);
    expect(await listRecordings(store, 3, 10)).toEqual([]);
  });

  it('one that can’t be read doesn’t hide the rest', async () => {
    const store = new MemoryRunStore();
    const id = await store.create(INFO);
    await store.saveRecording(id, recordingOf(1, 5));
    await store.saveRecording(id, recordingOf(2, 5));
    const load = store.loadRecording.bind(store);
    store.loadRecording = (run, attempt) => (attempt === 1 ? Promise.reject(new Error('damaged')) : load(run, attempt));
    expect(await listRecordings(store, 1, 10)).toMatchObject([{ attempt: 2 }]);
  });
});

describe('JournalSaver', () => {
  it('saves only what’s new since last time', async () => {
    const store = new MemoryRunStore();
    const id = await store.create(INFO);
    const events: JournalEvent[] = [...EVENTS.slice(0, 1)];
    const saver = new JournalSaver({ events }, store, id);
    await saver.save();
    await saver.save();
    events.push(...EVENTS.slice(1));
    await Promise.all([saver.save(), saver.save()]);
    expect((await store.load(id)).events).toEqual(EVENTS);
  });

  it('what couldn’t be saved is tried again', async () => {
    const store = new MemoryRunStore();
    const id = await store.create(INFO);
    const append = store.append.bind(store);
    let broken = true;
    store.append = (...args) => (broken ? Promise.reject(new Error('disk full')) : append(...args));
    const saver = new JournalSaver({ events: EVENTS }, store, id);
    await expect(saver.save()).rejects.toThrow('disk full');
    broken = false;
    await saver.save();
    expect((await store.load(id)).events).toEqual(EVENTS);
  });
});
