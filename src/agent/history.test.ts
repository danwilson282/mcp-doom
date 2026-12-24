import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../test/helpers/describeIfWad';
import { sk_hard } from '../core/game';
import { CATCH_UP_CHARS, PAGE_CHARS } from './config/limits';
import { HeadlessGame } from './HeadlessGame';
import { attemptPage, catchUp } from './history';
import { Journal, type JournalEvent } from './journal';
import { loadoutFor } from './loadout';
import { Run } from './run';

const at = (east: number, north: number) => ({ east, north });
const FIRST: JournalEvent[] = [
  { attempt: 1, tic: 0, kind: 'start' },
  { attempt: 1, tic: 0, kind: 'said', text: 'here we go!' },
  { attempt: 1, tic: 70, kind: 'place', facing: 90, ...at(500, 0) },
  { attempt: 1, tic: 80, kind: 'message', text: 'Picked up a clip.' },
  { attempt: 1, tic: 90, kind: 'message', text: 'Picked up a clip.' },
  { attempt: 1, tic: 100, kind: 'message', text: 'You need a blue key to open this door' },
  { attempt: 1, tic: 140, kind: 'place', facing: 0, ...at(504, 310) },
  { attempt: 1, tic: 150, kind: 'kill', total: 1 },
  { attempt: 1, tic: 160, kind: 'hurt', amount: 20, health: 80, by: 'standing in green liquid', ...at(504, 310) },
  { attempt: 1, tic: 160, kind: 'learned', text: 'the green stuff hurts' },
  { attempt: 1, tic: 200, kind: 'hurt', amount: 50, health: 30, by: 'brown spiky creature', ...at(500, 330) },
  { attempt: 1, tic: 210, kind: 'hurt', amount: 30, health: 0, by: 'brown spiky creature', ...at(500, 330) },
  { attempt: 1, tic: 210, kind: 'end', state: 'died', by: 'brown spiky creature', ...at(500, 330) },
];
const SECOND: JournalEvent[] = [
  { attempt: 2, tic: 0, kind: 'start' },
  { attempt: 2, tic: 70, kind: 'place', facing: 268, ...at(-400, 20) },
  { attempt: 2, tic: 70, kind: 'said', text: 'the other way, then' },
];

describe('catchUp', () => {
  it('after a death: where they are, what they learned, then each attempt, the latest first', () => {
    expect(catchUp([...FIRST, ...SECOND])).toBe(
      [
        'attempt 2, playing, 70 tics in; now 400 west of the start, facing west',
        '',
        'LEARNED',
        '- the green stuff hurts',
        '',
        'ATTEMPT 2 (now)',
        'went: 400 west',
        'said: "the other way, then"',
        '',
        'ATTEMPT 1: died after 210 tics, 500 east 330 north, killed by brown spiky creature',
        'went: 500 east; 500 east 310 north',
        'hurt: 80 by brown spiky creature; 20 by standing in green liquid',
        'killed: 1',
        'read: 2 x Picked up a clip.; You need a blue key to open this door',
        'said: "here we go!"',
      ].join('\n'),
    );
  });

  it('just started, dead, and finished', () => {
    expect(catchUp(FIRST.slice(0, 1))).toBe('attempt 1, playing, 0 tics in; now at the start\n\nLEARNED\n- nothing noted yet');
    expect(catchUp(FIRST)).toMatch(/^attempt 1, died; only the user can restart\n/);
    expect(catchUp([...FIRST.slice(0, -1), { attempt: 1, tic: 210, kind: 'end', state: 'completed', by: null, ...at(0, 0) }])).toMatch(/^attempt 1, level completed\n/);
  });

  it('a lesson learned twice is listed once', () => {
    const again: JournalEvent = { attempt: 2, tic: 80, kind: 'learned', text: 'The green stuff hurts' };
    expect(catchUp([...FIRST, ...SECOND, again]).match(/green stuff/gi)).toHaveLength(1);
  });

  it('a long way is thinned out, but keeps its end', () => {
    const walk = Array.from({ length: 200 }, (_, i): JournalEvent => ({ attempt: 1, tic: i, kind: 'place', facing: 90, ...at(i * 90, (i % 7) * 100) }));
    const went = catchUp([FIRST[0]!, ...walk]).match(/^went: (.*)$/m)![1]!.split('; ');
    expect(went.length).toBeLessThanOrEqual(10);
    expect(went.at(-1)).toBe('17910 east 300 north');
  });

  it('is never too long: the newest lessons and attempts are kept, and it says what’s left out', () => {
    const long: JournalEvent[] = [];
    for (let attempt = 1; attempt <= 60; attempt++) {
      long.push(...FIRST.map((event) => ({ ...event, attempt })), { attempt, tic: 210, kind: 'learned', text: `lesson ${attempt} ${'y'.repeat(120)}` });
    }
    const text = catchUp(long);
    expect(text.length).toBeLessThanOrEqual(CATCH_UP_CHARS);
    expect(text).toContain('lesson 60 ');
    expect(text).not.toContain('lesson 1 ');
    expect(text).toMatch(/^- and \d+ older$/m);
    expect(text).toContain('ATTEMPT 60');
    expect(text).toMatch(/\nand \d+ earlier attempts$/);
  });
});

describe('attemptPage', () => {
  it('one attempt, event by event', () => {
    expect(attemptPage([...FIRST, ...SECOND], 1)).toBe(
      [
        'attempt 1, page 1 of 1',
        '0 said "here we go!"',
        '70 at 500 east',
        '80 read: Picked up a clip.',
        '90 read: Picked up a clip.',
        '100 read: You need a blue key to open this door',
        '140 at 500 east 310 north',
        '150 killed something, 1 in all',
        '160 hurt 20 by standing in green liquid, health 80',
        '160 learned: the green stuff hurts',
        '200 hurt 50 by brown spiky creature, health 30',
        '210 hurt 30 by brown spiky creature, health 0',
        '210 died, 500 east 330 north',
      ].join('\n'),
    );
  });

  it('a long one comes in pages that miss nothing', () => {
    const talk = Array.from({ length: 300 }, (_, i): JournalEvent => ({ attempt: 1, tic: i, kind: 'said', text: `remark ${i}` }));
    const pages = Number(/of (\d+)/.exec(attemptPage(talk, 1))![1]);
    expect(pages).toBeGreaterThan(1);
    const all = Array.from({ length: pages }, (_, i) => attemptPage(talk, 1, i + 1));
    for (const page of all) expect(page.length).toBeLessThanOrEqual(PAGE_CHARS);
    expect(all.join('\n').match(/remark \d+/g)).toEqual(talk.map((_, i) => `remark ${i}`));
  });

  it('asking for what isn’t there says what is', () => {
    expect(() => attemptPage(FIRST, 3)).toThrow('there’s no attempt 3: there’s been 1');
    expect(() => attemptPage(FIRST, 1, 2)).toThrow('attempt 1 has 1 page, not 2');
    expect(() => attemptPage(FIRST, 1, 0.5)).toThrow(/not 0.5/);
  });
});

describeIfWad('freedoom2.wad', 'a run on MAP10, with a death in it', (wadPath) => {
  it('the catch-up says where it went, what hurt it and what it learned', () => {
    const loadout = loadoutFor('MAP10', sk_hard);
    const headless = new HeadlessGame({ wad: new Uint8Array(readFileSync(wadPath)).buffer, map: 'MAP10', skill: sk_hard, loadout });
    const run = new Run(headless);
    const journal = new Journal(run, headless.looks);
    journal.say('ooh, spooky. let’s have a look round!');
    for (let turns = 0; run.state === 'playing' && turns < 400; turns++) journal.play(turns % 3 === 2 ? 'left 40' : 'forward 30');
    expect(run.state).toBe('died');
    journal.learn('running about without shooting gets you killed');
    journal.restart();
    journal.play('fire 17', { say: 'right. this time, guns first' });

    const text = catchUp(journal.events);
    console.log(text);
    expect(text).toMatch(/^attempt 2, playing/);
    expect(text).toContain('- running about without shooting gets you killed');
    expect(text).toMatch(/^ATTEMPT 1: died after \d+ tics, .*, killed by /m);
    expect(text).toMatch(/^went: .*(east|west|north|south)/m);
    expect(text).toMatch(/^hurt: \d+ by /m);
    expect(text).not.toMatch(/MT_|forward|left 40/);
  });
});
