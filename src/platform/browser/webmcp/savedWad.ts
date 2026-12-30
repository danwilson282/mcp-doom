// The last WAD the user picked, kept in their own browser so that they don't
// have to find the file again. It's never sent anywhere.
import { answer, transact, WADS } from './database';

export interface SavedWad {
  /** The file's. */
  readonly name: string;
  readonly bytes: ArrayBuffer;
}

const LAST = 'last';

export async function saveWad(database: IDBDatabase, wad: SavedWad): Promise<void> {
  await transact(database, [WADS], 'readwrite', (store) => answer(store(WADS).put(wad, LAST)));
}

export async function loadWad(database: IDBDatabase): Promise<SavedWad | null> {
  const saved = await transact(database, [WADS], 'readonly', (store) => answer(store(WADS).get(LAST)));
  return (saved as SavedWad | undefined) ?? null; // put there by `saveWad`
}
