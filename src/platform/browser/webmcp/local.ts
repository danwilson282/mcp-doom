// The control room's backend when there's no server: the game's host is on
// this very page, and the runs are in the browser. It does what the MCP
// server's does (platform/mcp/controlRoom.ts), with the network left out.
import type { Host } from '../../../agent/host';
import { listEntries } from '../../../agent/leaderboard';
import { wadHash } from '../../../agent/recording';
import { listRecordings, type RunStore } from '../../../agent/runStore';
import type { Backend } from '../control/backend';

/** How many runs back the page offers to replay. */
const RUNS_LISTED = 20;

export function localBackend({ host, store, wad, maps }: { host: Host; store: RunStore; wad: ArrayBuffer; maps: readonly string[] }): Backend {
  const hash = wadHash(wad);
  return {
    wad,
    choosing: 'Pick a level',
    connect: (receive) => {
      receive({ type: 'hello', maps, wad: hash });
      host.watch(receive);
    },
    recordings: () => listRecordings(store, hash, RUNS_LISTED),
    recording: ({ run, attempt }) => store.loadRecording(run, attempt),
    results: async ({ run }) => {
      const { results, agent } = await store.load(run);
      return { results, agent };
    },
    leaderboard: () => listEntries(store, hash),
    identify: (name) => host.identify('user', name),
    start: (map, skill) => host.start(map, skill),
    abandon: () => host.abandon(),
    restart: () => host.restart(),
  };
}
