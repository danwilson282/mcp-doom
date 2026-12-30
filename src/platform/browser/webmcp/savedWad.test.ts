import { expect, it } from '@jest/globals';
import { IDBFactory } from 'fake-indexeddb';
import { openDatabase } from './database';
import { loadWad, saveWad } from './savedWad';

it('keeps the last WAD the user picked, and only that one', async () => {
  const browser = new IDBFactory();
  const database = await openDatabase(browser);
  expect(await loadWad(database)).toBeNull();
  await saveWad(database, { name: 'a.wad', bytes: new Uint8Array([1, 2]).buffer });
  await saveWad(database, { name: 'b.wad', bytes: new Uint8Array([3, 4, 5]).buffer });
  database.close();
  const saved = await loadWad(await openDatabase(browser));
  expect(saved!.name).toBe('b.wad');
  expect([...new Uint8Array(saved!.bytes)]).toEqual([3, 4, 5]);
});
