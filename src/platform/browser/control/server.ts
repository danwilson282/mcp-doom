// The control room's backend when there's an MCP server: its web server's
// addresses (platform/mcp/controlRoom.ts).
import type { AgentName } from '../../../agent/agentName';
import type { Entry } from '../../../agent/leaderboard';
import { parseRecording } from '../../../agent/recording';
import type { RecordingInfo } from '../../../agent/runStore';
import type { Results } from '../../../agent/score';
import type { Backend, RoomMessage, Which } from './backend';

/** An answer from our own server. What it says no to, it says why. */
async function ask(path: string, options?: RequestInit): Promise<Response> {
  const answer = await fetch(path, options).catch(() => {
    throw new Error('the server didn’t answer');
  });
  if (!answer.ok) throw new Error(await answer.text());
  return answer;
}
const get = async <T>(path: string): Promise<T> => (await (await ask(path)).json()) as T; // from our own server
const post = async (path: string, body: unknown): Promise<void> => void (await ask(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const query = ({ run, attempt }: Which): string => `run=${run}&attempt=${attempt}`;

export async function serverBackend(): Promise<Backend> {
  return {
    wad: await (await ask('/wad')).arrayBuffer(),
    choosing: 'The agent is waiting for you',
    connect: (receive, lost) => {
      const events = new EventSource('/events'); // reconnects by itself
      events.onmessage = ({ data }: MessageEvent<string>) => receive(JSON.parse(data) as RoomMessage); // from our own server
      events.onerror = lost;
    },
    recordings: () => get<RecordingInfo[]>('/recordings'),
    recording: async (which) => parseRecording(await get<unknown>(`/recording?${query(which)}`)),
    results: (which) => get<{ results: Results | null; agent: AgentName }>(`/results?${query(which)}`),
    leaderboard: () => get<Entry[]>('/leaderboard'),
    identify: (name) => post('/agent', name),
    start: (map, skill) => post('/start', { map, skill }),
    abandon: () => post('/abandon', {}),
    restart: () => post('/restart', {}),
  };
}
