import { describe, expect, it } from '@jest/globals';
import { INFO, recordingOf, RESULTS } from '../../test/helpers/runFixtures';
import type { AgentName } from './agentName';
import { type Entry, levelsOf, listEntries, standings } from './leaderboard';
import { MemoryRunStore } from './runStore';

const OPUS: AgentName = { model: 'Opus 5.6', effort: 'high' };
const OPUS_LOW: AgentName = { model: 'Opus 5.6', effort: 'low' };
const HAIKU: AgentName = { model: 'Haiku 5.5', effort: null };
const entry = (agent: AgentName, score: number | null, mark = score, map = 'MAP01', skill: Entry['skill'] = 2): Entry => ({ agent, map, skill, result: score === null ? null : { score, mark: mark! } });

describe('standings', () => {
  it('a row for each model and effort, best score first', () => {
    const rows = standings([entry(HAIKU, 40), entry(OPUS, 60), entry(OPUS_LOW, 70), entry(OPUS, 90, 80, 'MAP10'), entry(OPUS, null)]);
    expect(rows).toEqual([
      { agent: OPUS, best: entry(OPUS, 90, 80, 'MAP10'), averageMark: 70, finished: 2, runs: 3 },
      { agent: OPUS_LOW, best: entry(OPUS_LOW, 70), averageMark: 70, finished: 1, runs: 1 },
      { agent: HAIKU, best: entry(HAIKU, 40), averageMark: 40, finished: 1, runs: 1 },
    ]);
  });

  it('between equals, the better average mark; those who never finished come last', () => {
    const rows = standings([entry(HAIKU, null), entry(OPUS_LOW, 80), entry(OPUS_LOW, 20), entry(OPUS, 80)]);
    expect(rows.map(({ agent }) => agent)).toEqual([OPUS, OPUS_LOW, HAIKU]);
    expect(rows[2]).toMatchObject({ best: null, averageMark: null, finished: 0, runs: 1 });
  });
});

it('levelsOf: each level and difficulty that’s been played, in order', () => {
  const entries = [entry(OPUS, 1, 1, 'MAP10'), entry(OPUS, 1), entry(HAIKU, null), entry(OPUS, 1, 1, 'MAP01', 0)];
  expect(levelsOf(entries)).toEqual([{ map: 'MAP01', skill: 0 }, { map: 'MAP01', skill: 2 }, { map: 'MAP10', skill: 2 }]);
});

it('listEntries: every run on this WAD in which somebody moved', async () => {
  const store = new MemoryRunStore();
  const add = async (tics: number, wad = 1): Promise<string> => {
    const id = await store.create(INFO);
    await store.saveRecording(id, { ...recordingOf(1, tics), wad });
    return id;
  };
  const won = await add(5);
  await store.saveResults(won, RESULTS);
  await store.saveAgent(won, OPUS);
  await add(5); // not finished, and nobody said who
  await add(0); // never moved
  await add(5, 2); // another WAD
  await store.create(INFO); // no recording
  expect(await listEntries(store, 1)).toEqual([
    { agent: OPUS, map: 'MAP01', skill: 2, result: { score: RESULTS.score.total, mark: RESULTS.score.mark } },
    { agent: { model: null, effort: null }, map: 'MAP01', skill: 2, result: null },
  ]);
});
