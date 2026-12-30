import { expect, it } from '@jest/globals';
import { attemptLine, turnLines } from './words';

it('an attempt on one line', () => {
  expect(attemptLine({ number: 2, tics: 490, state: 'died' })).toBe('2: died, 14.0 s');
});

it('a turn: what was asked, and what came of it', () => {
  expect(turnLines(null)).toBe('none yet');
  const result = { tics: 7, asked: 32, stopped: 'monster' } as const;
  expect(turnLines({ type: 'turn', slip: 'use, wait 30', result, cmds: [], hash: 0, attempts: [] })).toBe('use, wait 30\nstopped: a monster came into view, 7 of 32 tics');
});
