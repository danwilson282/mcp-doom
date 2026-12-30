// What the control room's page needs from whatever is behind it: the MCP
// server (server.ts), or, on a page with no server, the browser's own storage
// (webmcp/local.ts). The page doesn't know which it has.
import type { AgentName } from '../../../agent/agentName';
import type { HostMessage } from '../../../agent/host';
import type { Entry } from '../../../agent/leaderboard';
import type { Recording } from '../../../agent/recording';
import type { RecordingInfo } from '../../../agent/runStore';
import type { Results } from '../../../agent/score';
import type { Skill } from '../../../core/game';

/** What the page is sent. `hello` comes first, each time it connects: forget what you knew. */
export type RoomMessage = { readonly type: 'hello'; readonly maps: readonly string[]; /** `wadHash` of the WAD in use. */ readonly wad: number } | HostMessage;

/** Which recording. */
export type Which = Pick<RecordingInfo, 'run' | 'attempt'>;

/** Anything that can't be done rejects, with a message for the user. */
export interface Backend {
  readonly wad: ArrayBuffer;
  /** What to say while there's no game yet. */
  readonly choosing: string;
  /** Sends what happens from now on, starting with how things stand. Calls `lost` when there's nobody there, and `hello` comes again if they're back. */
  connect(receive: (message: RoomMessage) => void, lost: () => void): void;
  /** The attempts there are to watch, newest run first. */
  recordings(): Promise<readonly RecordingInfo[]>;
  recording(which: Which): Promise<Recording>;
  /** What a run came to, and who played it. Null results if it never finished. */
  results(which: Which): Promise<{ readonly results: Results | null; readonly agent: AgentName }>;
  leaderboard(): Promise<readonly Entry[]>;
  // The user's decisions.
  identify(name: { readonly model: string; readonly effort: string }): Promise<void>;
  start(map: string, skill: Skill): Promise<void>;
  abandon(): Promise<void>;
  restart(): Promise<void>;
}
