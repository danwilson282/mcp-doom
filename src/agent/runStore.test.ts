import { describe, expect, it } from '@jest/globals';
import { describeRunStore, EVENTS, INFO } from '../../test/helpers/runStoreContract';
import type { JournalEvent } from './journal';
import { JournalSaver, MemoryRunStore } from './runStore';

describeRunStore('MemoryRunStore', () => new MemoryRunStore());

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
