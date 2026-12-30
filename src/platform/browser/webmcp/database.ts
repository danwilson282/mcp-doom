// The browser's own database, IndexedDB, for this page: the runs, and the
// WAD. It belongs to the site the page came from, and nobody else can read it.
//
// It works in transactions: several changes that all happen, or none do. One
// ends by itself as soon as nothing is left to do in it, so in the middle of
// one, never wait for anything but its own requests.

/** A run each: how it was set up, who played, and how it ended. */
export const RUNS = 'runs';
/** The journals: an event each, marked with its run. */
export const EVENTS = 'events';
/** A recording each, by run and attempt. */
export const RECORDINGS = 'recordings';
/** The last WAD the user picked. */
export const WADS = 'wads';

/** What a request comes to, as a promise. */
export const answer = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Runs `work` as one transaction on `stores`. Resolves when the changes are safely down; if anything fails, none of them are made. */
export async function transact<T>(database: IDBDatabase, stores: readonly string[], mode: 'readonly' | 'readwrite', work: (store: (name: string) => IDBObjectStore) => Promise<T>): Promise<T> {
  const transaction = database.transaction(stores, mode);
  const finished = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('the browser couldn’t save it'));
  });
  finished.catch(() => {}); // if `work` fails, its error is the one to pass on
  try {
    const result = await work((name) => transaction.objectStore(name));
    await finished;
    return result;
  } catch (err) {
    try {
      transaction.abort();
    } catch {
      // it's over already
    }
    throw err;
  }
}

export function openDatabase(browser: IDBFactory = indexedDB): Promise<IDBDatabase> {
  const request = browser.open('mcp-doom', 1);
  // Only the first time, on each browser. A change to any of this needs a new version number, and a step from the old one.
  request.onupgradeneeded = () => {
    const { result: database } = request;
    database.createObjectStore(RUNS, { autoIncrement: true });
    database.createObjectStore(EVENTS, { autoIncrement: true }).createIndex('run', 'run');
    database.createObjectStore(RECORDINGS);
    database.createObjectStore(WADS);
  };
  return answer(request);
}
