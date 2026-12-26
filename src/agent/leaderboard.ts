// The leaderboard: how each agent has done, from the runs that were kept.
// An agent is a model at an effort setting: the same model thinking harder
// is another player.
import type { Skill } from '../core/game';
import { type AgentName, agentText } from './agentName';
import { recordedTics } from './recording';
import type { RunStore } from './runStore';
import type { Score } from './score';

/** One run. Plain JSON. */
export interface Entry {
  readonly agent: AgentName;
  readonly map: string;
  readonly skill: Skill;
  /** Null if it never finished the level. */
  readonly result: { readonly score: Score['total']; readonly mark: Score['mark'] } | null;
}

/** One agent. */
export interface Standing {
  readonly agent: AgentName;
  /** The run with its best score, or null if it's never finished one. */
  readonly best: Entry | null;
  /** Of the runs it finished, or null for none. */
  readonly averageMark: number | null;
  readonly finished: number;
  readonly runs: number;
}

/** Every run on the WAD whose hash is `wad`, oldest first. Leaves out those in which nobody moved. */
export async function listEntries(store: RunStore, wad: number): Promise<Entry[]> {
  const entries = await Promise.all(
    (await store.list()).map(async (id): Promise<Entry[]> => {
      const [first] = await store.recordings(id);
      const recording = first === undefined ? null : await store.loadRecording(id, first).catch(() => null);
      if (recording?.wad !== wad || recordedTics(recording) === 0) return [];
      const { info, results, agent } = await store.load(id);
      return [{ agent, map: info.map, skill: info.skill, result: results && { score: results.score.total, mark: results.score.mark } }];
    }),
  );
  return entries.flat();
}

const scoreOf = (entry: Entry | null): number => entry?.result?.score ?? -1;

/** A row for each agent, the best score first; between equals, the better average mark. */
export function standings(entries: readonly Entry[]): Standing[] {
  const byAgent = new Map<string, Entry[]>();
  for (const entry of entries) {
    const name = agentText(entry.agent);
    byAgent.set(name, [...(byAgent.get(name) ?? []), entry]);
  }
  return [...byAgent.values()]
    .map((runs): Standing => {
      const finished = runs.filter(({ result }) => result);
      const marks = finished.map(({ result }) => result!.mark);
      return {
        agent: runs[0]!.agent,
        best: finished.reduce<Entry | null>((best, run) => (scoreOf(run) > scoreOf(best) ? run : best), null),
        averageMark: marks.length ? Math.round(marks.reduce((sum, mark) => sum + mark, 0) / marks.length) : null,
        finished: finished.length,
        runs: runs.length,
      };
    })
    .sort((a, b) => scoreOf(b.best) - scoreOf(a.best) || (b.averageMark ?? 0) - (a.averageMark ?? 0));
}

/** The levels that have been played, and how hard, in order. */
export function levelsOf(entries: readonly Entry[]): Pick<Entry, 'map' | 'skill'>[] {
  const levels = new Map(entries.map(({ map, skill }) => [`${map} ${skill}`, { map, skill }]));
  return [...levels].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, level]) => level);
}
