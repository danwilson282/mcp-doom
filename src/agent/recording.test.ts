import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../test/helpers/describeIfWad';
import { emptyTicCmd, sk_hard, sk_medium, type TicCmd } from '../core/game';
import { HeadlessGame, type Snapshot } from './HeadlessGame';
import type { JournalEvent } from './journal';
import { loadoutFor } from './loadout';
import { checkWad, makeRecording, parseRecording, recordedCmds, wadHash } from './recording';
import { slipToCmds } from './slip';

const START: Snapshot = { map: 'MAP01', skill: sk_medium, nomonsters: false, loadout: loadoutFor('MAP01', sk_medium), cmds: slipToCmds('forward 30, left 90 + fire 10, use'), hash: 1234 };
const EVENTS: readonly JournalEvent[] = [
  { attempt: 1, tic: 0, kind: 'said', text: 'another life' },
  { attempt: 2, tic: 0, kind: 'start' },
  { attempt: 2, tic: 0, kind: 'said', text: 'here we go!' },
  { attempt: 2, tic: 30, kind: 'learned', text: 'a note, not a comment' },
  { attempt: 2, tic: 30, kind: 'said', text: 'ooh, “slime” 💚' },
];
const RECORDING = makeRecording({ wad: 99, snapshot: START, attempt: { number: 2, tics: START.cmds.length, state: 'died' }, events: EVENTS });

describe('a recording', () => {
  it('holds the start, the inputs, this attempt’s comments, and how it ended', () => {
    expect(RECORDING).toMatchObject({
      wad: 99,
      start: { map: 'MAP01', skill: sk_medium, loadout: START.loadout },
      attempt: 2,
      state: 'died',
      comments: [{ tic: 0, text: 'here we go!' }, { tic: 30, text: 'ooh, “slime” 💚' }],
      hash: 1234,
    });
  });

  it('comes back the same from its file, every input exactly', () => {
    const back = parseRecording(JSON.parse(JSON.stringify(RECORDING)));
    expect(back).toEqual(RECORDING);
    expect(recordedCmds(back)).toEqual(START.cmds);
  });

  it('writes a repeated input once, with a count', () => {
    const cmds: TicCmd[] = [...Array.from({ length: 1000 }, emptyTicCmd), ...slipToCmds('forward 70')];
    const { inputs } = makeRecording({ wad: 0, snapshot: { ...START, cmds }, attempt: { number: 1, tics: 1070, state: 'playing' }, events: [] });
    expect(inputs).toEqual([[1000, 0, 0, 0, 0], [70, 50, 0, 0, 0]]);
  });

  it.each([
    ['not a recording', 'hello', /not a recording/],
    ['another format', { ...RECORDING, format: 'zip' }, /not a recording/],
    ['a later version', { ...RECORDING, version: 2 }, /version 2/],
    ['no start', { ...RECORDING, start: null }, /start/],
    ['a made-up skill', { ...RECORDING, start: { ...RECORDING.start, skill: 9 } }, /start/],
    ['an input nobody could make', { ...RECORDING, inputs: [[1, 5000, 0, 0, 0]] }, /forwardmove/],
    ['an endless one', { ...RECORDING, inputs: [[1e12, 0, 0, 0, 0]] }, /inputs/],
    ['half an input', { ...RECORDING, inputs: [[1, 0]] }, /inputs/],
    ['a comment with no tic', { ...RECORDING, comments: [{ text: 'hi' }] }, /comments/],
    ['no hash', { ...RECORDING, hash: 'x' }, /hash/],
  ])('%s is refused', (_, value, message) => {
    expect(() => parseRecording(value)).toThrow(message);
  });

  it('from another WAD is refused', () => {
    expect(() => checkWad(RECORDING, 99)).not.toThrow();
    expect(() => checkWad(RECORDING, 100)).toThrow(/another WAD/);
    const hash = (...bytes: number[]) => wadHash(Uint8Array.from(bytes).buffer);
    expect(new Set([hash(1, 2), hash(2, 1), hash(1, 2, 3, 4, 5), hash(1, 2, 3, 4, 6), hash(1, 2, 3, 5, 5), hash(), hash(0)]).size).toBe(7);
  });
});

describeIfWad('freedoom2.wad', 'a recording of a real fight', (path) => {
  const wad = new Uint8Array(readFileSync(path)).buffer;

  it('replayed, ends on the same sim hash; without the loadout, it doesn’t', () => {
    const game = new HeadlessGame({ wad, map: 'MAP10', skill: sk_hard, loadout: loadoutFor('MAP10', sk_hard) });
    for (const cmd of slipToCmds('left 90 + fire, forward 40 + fire')) game.tick(cmd);
    const { cmds } = game.snapshot();
    const recording = parseRecording(JSON.parse(JSON.stringify(makeRecording({ wad: wadHash(wad), snapshot: game.snapshot(), attempt: { number: 1, tics: cmds.length, state: 'playing' }, events: [] }))));
    const replay = (start: typeof recording.start): number => {
      const again = new HeadlessGame({ wad, ...start });
      for (const cmd of recordedCmds(recording)) again.tick(cmd);
      return again.hash();
    };
    expect(replay(recording.start)).toBe(recording.hash);
    expect(replay({ ...recording.start, loadout: null })).not.toBe(recording.hash);
  });
});

it('a recording of an abandoned attempt reads back', () => {
  const recording = { ...RECORDING, state: 'abandoned' as const };
  expect(parseRecording(JSON.parse(JSON.stringify(recording)))).toEqual(recording);
});
