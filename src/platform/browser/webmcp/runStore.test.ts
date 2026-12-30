import { describe, expect, it } from '@jest/globals';
import 'fake-indexeddb/auto'; // Node has no IndexedDB. The real one is in e2e/webmcp.spec.ts
import { IDBFactory } from 'fake-indexeddb';
import { EVENTS, INFO, recordingOf } from '../../../../test/helpers/runFixtures';
import { describeRunStore } from '../../../../test/helpers/runStoreContract';
import { JournalSaver } from '../../../agent/runStore';
import { openDatabase, RECORDINGS } from './database';
import { BrowserRunStore } from './runStore';

describeRunStore('BrowserRunStore', () => new BrowserRunStore(openDatabase(new IDBFactory())));

describe('BrowserRunStore', () => {
  it('reads back after the page has gone: a new store on the same database', async () => {
    const browser = new IDBFactory();
    const first = await openDatabase(browser);
    const id = await new BrowserRunStore(Promise.resolve(first)).create(INFO);
    await new BrowserRunStore(Promise.resolve(first)).append(id, EVENTS);
    first.close();
    expect(await new BrowserRunStore(openDatabase(browser)).load(id)).toMatchObject({ id, info: INFO, events: EVENTS });
  });

  it('lists runs in the order they were made, even past ten', async () => {
    const store = new BrowserRunStore(openDatabase(new IDBFactory()));
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push(await store.create(INFO));
    expect(await store.list()).toEqual(ids);
  });

  it('a save that fails leaves nothing half done, so it can be tried again', async () => {
    const store = new BrowserRunStore(openDatabase(new IDBFactory()));
    const id = await store.create(INFO);
    const events = [...EVENTS];
    const saver = new JournalSaver({ events }, store, id);
    events.push({ ...EVENTS[0]!, by: () => {} } as never); // a function can't be stored
    await expect(saver.save()).rejects.toThrow();
    expect((await store.load(id)).events).toEqual([]);
    events.pop();
    await saver.save();
    expect((await store.load(id)).events).toEqual(EVENTS);
  });

  it('a damaged recording says so', async () => {
    const database = await openDatabase(new IDBFactory());
    const store = new BrowserRunStore(Promise.resolve(database));
    const id = await store.create(INFO);
    await store.saveRecording(id, recordingOf(1, 5));
    const change = database.transaction(RECORDINGS, 'readwrite');
    change.objectStore(RECORDINGS).put({ format: 'zip' }, [1, 1]);
    await new Promise((resolve) => (change.oncomplete = resolve));
    await expect(store.loadRecording(id, 1)).rejects.toThrow(/not a recording/);
  });
});
