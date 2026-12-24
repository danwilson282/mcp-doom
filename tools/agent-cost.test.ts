import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../test/helpers/describeIfWad';
import { HeadlessGame } from '../src/agent/HeadlessGame';
import type { JournalEvent } from '../src/agent/journal';
import { makeRecording, wadHash } from '../src/agent/recording';
import { emptyTicCmd } from '../src/core/game';
import { bill, type Call, costTable, parseArgs, replayCalls, tokens } from './agent-cost';

const call = (tool: string, asked: number, replied: number, cleared = false): Call => ({ tool, asked, replied, cleared });

describe('tokens', () => {
  it('about 3.5 characters each, rounded up', () => {
    expect([tokens(''), tokens('abc'), tokens('x'.repeat(35)), tokens('x'.repeat(36))]).toEqual([0, 1, 10, 11]);
  });
});

describe('bill', () => {
  it('each call sends everything before it again', () => {
    // 1000 of instructions, then 1000 + 10 + 100, then 1000 + 2 x (10 + 100).
    expect(bill([call('play', 10, 100), call('play', 10, 100), call('play', 10, 100)], 1000).sent).toBe(1000 + 1110 + 1220);
  });

  it('what was sent before costs a tenth, what’s new a quarter more, what the model writes five times as much', () => {
    // First: 1000 new. Second: 1000 again, 110 new. Each writes 10.
    expect(bill([call('play', 10, 100), call('play', 10, 100)], 1000).paid).toBeCloseTo(1000 * 1.25 + (1000 * 0.1 + 110 * 1.25) + 2 * 10 * 5);
  });

  it('clearing empties the conversation, but not the instructions', () => {
    const calls = [call('play', 10, 100), call('play', 10, 100), call('history', 10, 300, true), call('look', 10, 100)];
    expect(bill(calls, 1000).sent).toBe(1000 + 1110 + 1000 + 1310);
  });

  it('the longer the run, the more a clear saves: the pile grows with the square', () => {
    const run = (n: number): Call[] => Array.from({ length: n }, () => call('play', 10, 100));
    const conversation = (n: number): number => bill(run(n), 0).sent;
    expect(conversation(200) / conversation(100)).toBeCloseTo(4, 1);
  });

  it('by tool: how many calls, and the size of what they say', () => {
    expect(bill([call('look', 5, 50), call('play', 10, 100), call('play', 20, 200)], 0).tools).toEqual([
      { tool: 'look', calls: 1, asked: 5, replied: 50 },
      { tool: 'play', calls: 2, asked: 30, replied: 300 },
    ]);
  });
});

describeIfWad('freedoom2.wad', 'a recorded run', (wadPath) => {
  const wad = new Uint8Array(readFileSync(wadPath)).buffer;
  /** Six turns of ten tics, with a comment. */
  const game = new HeadlessGame({ wad, map: 'MAP01', nomonsters: true });
  game.step(emptyTicCmd(), 60);
  const events: JournalEvent[] = [
    { attempt: 1, tic: 0, kind: 'start' },
    { attempt: 1, tic: 0, kind: 'said', text: 'x'.repeat(35) },
    ...[10, 20, 30, 40, 50, 60].map((tic): JournalEvent => ({ attempt: 1, tic, kind: 'place', facing: 0, east: 0, north: 0 })),
  ];
  const recording = makeRecording({ wad: wadHash(wad), snapshot: game.snapshot(), attempt: { number: 1, tics: 60, state: 'playing' }, events });

  describe('replayCalls', () => {
    it('a turn for each place in the journal, after the opening two', () => {
      const calls = replayCalls(wad, [recording], events, Infinity);
      expect(calls.map(({ tool }) => tool)).toEqual(['status', 'look', ...Array<string>(6).fill('play')]);
      expect(calls[2]!.asked - calls[3]!.asked).toBe(10); // the comment went with the first turn
      expect(calls.every(({ replied }) => replied > 0)).toBe(true);
    });

    it('clearing: a history and a look, and then on', () => {
      const calls = replayCalls(wad, [recording], events, 3);
      expect(calls.map(({ tool }) => tool)).toEqual(['status', 'look', 'play', 'play', 'play', 'history', 'look', 'play', 'play', 'play']);
      expect(calls.map(({ cleared }) => cleared).indexOf(true)).toBe(5);
    });

    it('refuses a recording that doesn’t end where it should', () => {
      expect(() => replayCalls(wad, [{ ...recording, hash: 1 }], events, Infinity)).toThrow(/went differently/);
    });
  });

  it('costTable: one conversation, against clearing at different intervals', () => {
    const table = costTable(wad, [recording], events, [2, 4]);
    expect(table).toMatch(/^MAP01, difficulty 3, 1 attempt, 6 turns\n/);
    expect(table).toMatch(/\nplay +6 /);
    expect(table).toMatch(/\nnever +\d/);
    expect(table).toMatch(/\nevery 2 turns +[\d,]+ +[\d,]+ +-?\d+%/);
  });
});

it('parseArgs', () => {
  expect(parseArgs(['runs/a'])).toEqual({ folder: 'runs/a', every: [10, 25, 50, 100] });
  expect(parseArgs(['runs/a', '--every', '5,20'])).toEqual({ folder: 'runs/a', every: [5, 20] });
  expect(() => parseArgs([])).toThrow(/usage/);
  expect(() => parseArgs(['runs/a', '--every', 'x'])).toThrow(/--every/);
});
