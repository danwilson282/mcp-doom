import { describe, expect, it } from '@jest/globals';
import type { MapSpec } from '../../test/helpers/mapBuilder';
import { specRun } from '../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { sk_medium } from '../core/game';
import { NOTE_CHARS } from './config/limits';
import { FREEDOOM_LOOKS } from './config/looks';
import { Journal, type JournalEvent, parseEvent } from './journal';
import { type Loadout, loadoutFor } from './loadout';
import type { Run } from './run';
import { SlipError } from './slip';

const KIT: Loadout = { ...loadoutFor('MAP04', sk_medium), armor: { type: 0, points: 0 } };
const ANY_SKILL = 7;
const IMP = 3001;
const CLIP = 2007;

interface Setup {
  angle?: number;
  things?: MapSpec['things'];
  /** The west room's floor: its sector special and flat. */
  floor?: number;
  flat?: string;
  /** The special of the line between the rooms. */
  line?: number;
}

/** The two rooms, level, with the player at (64, 64) facing north in the west one. */
function setup({ angle = 90, things = [], floor = 0, flat = 'FLOOR4_8', line = 0 }: Setup = {}): { journal: Journal; run: Run } {
  const run = specRun(
    {
      ...TWO_ROOM_MAP,
      sectors: [{ ...TWO_ROOM_MAP.sectors[0], special: floor, floorpic: flat }, { ...TWO_ROOM_MAP.sectors[1], floor: 0 }],
      linedefs: TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, special: line } : l)),
      things: [{ x: 64, y: 64, angle, type: 1 }, ...things],
    },
    KIT,
  );
  return { run, journal: new Journal(run, FREEDOOM_LOOKS) };
}
const kinds = (events: readonly JournalEvent[]): string[] => events.map(({ kind }) => kind);
const ofKind = <K extends JournalEvent['kind']>(journal: Journal, kind: K) => journal.events.filter((e): e is Extract<JournalEvent, { kind: K }> => e.kind === kind);

describe('Journal: what happens', () => {
  it('starts with the start, and says where each turn ended, from there', () => {
    const { journal } = setup({ angle: 0 });
    expect(journal.events).toEqual([{ attempt: 1, tic: 0, kind: 'start' }]);
    expect(journal.play('forward 10, wait 40')).toEqual({ tics: 50, asked: 50, stopped: 'done' });
    const [place] = ofKind(journal, 'place');
    expect(place).toMatchObject({ attempt: 1, tic: 50, north: 0, facing: 90 });
    expect(place!.east).toBeGreaterThan(50);
  });

  it('hurt by the floor: how much, and what they stood in', () => {
    const { journal } = setup({ floor: 7, flat: 'NUKAGE1' });
    journal.play('wait 40');
    expect(ofKind(journal, 'hurt')).toEqual([{ attempt: 1, tic: 1, kind: 'hurt', amount: 5, health: 95, by: 'standing in green liquid', east: 0, north: 0 }]);
  });

  it('hurt by a monster: by its looks if they could see it, and not if they couldn’t', () => {
    const hurtBy = (angle: number): string => {
      const { journal, run } = setup({ angle, things: [{ x: 110, y: 64, angle: 180, type: IMP, options: ANY_SKILL }] });
      for (let i = 0; i < 60 && ofKind(journal, 'hurt').length === 0 && run.state === 'playing'; i++) journal.play('wait 17');
      return ofKind(journal, 'hurt')[0]!.by;
    };
    expect(hurtBy(0)).toBe('brown spiky creature');
    expect(hurtBy(180)).toBe('something out of sight');
  });

  it('messages, once each time they appear', () => {
    const clips = [100, 116].map((x) => ({ x, y: 64, angle: 0, type: CLIP, options: ANY_SKILL }));
    const { journal } = setup({ angle: 0, things: clips });
    journal.play('forward 20, wait 40');
    expect(ofKind(journal, 'message').map(({ text }) => text)).toEqual(['Picked up a clip.', 'Picked up a clip.']);
  });

  it('kills', () => {
    const { journal, run } = setup({ angle: 0, things: [{ x: 160, y: 64, angle: 0, type: IMP, options: ANY_SKILL }] });
    for (let i = 0; i < 40 && run.state === 'playing' && ofKind(journal, 'kill').length === 0; i++) journal.play('fire 17');
    expect(ofKind(journal, 'kill')).toMatchObject([{ total: 1 }]);
  });

  it('a death, and what did it; then a new attempt', () => {
    const { journal, run } = setup({ floor: 16, flat: 'NUKAGE1' });
    while (run.state === 'playing') journal.play('wait 70');
    expect(journal.events.at(-1)).toEqual({ attempt: 1, tic: 129, kind: 'end', state: 'died', by: 'standing in green liquid', east: 0, north: 0 });
    journal.restart();
    expect(journal.events.at(-1)).toEqual({ attempt: 2, tic: 0, kind: 'start' });
    journal.play('wait 5');
    expect(journal.events.at(-1)).toMatchObject({ attempt: 2 });
  });

  it('the exit', () => {
    const { journal } = setup({ angle: 0, line: 52 });
    journal.play('forward 60');
    expect(journal.events.at(-1)).toMatchObject({ kind: 'end', state: 'completed', by: null });
    expect(() => journal.play('wait 5')).toThrow(/completed/);
  });
});

describe('Journal: what the agent adds', () => {
  it('a comment is from before the turn; something learned, from after it', () => {
    const { journal } = setup({ floor: 7, flat: 'NUKAGE1' });
    journal.play('wait 5', { say: 'ooh, slime!', learned: 'the green stuff hurts' });
    expect(kinds(journal.events)).toEqual(['start', 'said', 'hurt', 'place', 'learned']);
    expect(ofKind(journal, 'said')).toEqual([{ attempt: 1, tic: 0, kind: 'said', text: 'ooh, slime!' }]);
    expect(ofKind(journal, 'learned')).toMatchObject([{ tic: 1, text: 'the green stuff hurts' }]);
  });

  it('they can be added on their own, even after a death; they’re one line, and short; and empty ones don’t count', () => {
    const { journal, run } = setup({ floor: 16 });
    while (run.state === 'playing') journal.play('wait 70');
    const before = journal.events.length;
    journal.say('  so\n\nclose  ');
    journal.learn('x'.repeat(1000));
    journal.say(' \n ');
    expect(journal.events.slice(before)).toMatchObject([
      { kind: 'said', text: 'so close' },
      { kind: 'learned', text: 'x'.repeat(NOTE_CHARS) },
    ]);
  });

  it('a bad slip leaves no trace', () => {
    const { journal } = setup();
    expect(() => journal.play('jump 5', { say: 'wheee' })).toThrow(SlipError);
    expect(kinds(journal.events)).toEqual(['start']);
  });

  it('never the inputs', () => {
    const { journal } = setup();
    journal.play('forward 13 + strafe-left 7, right 37');
    expect(JSON.stringify(journal.events)).not.toMatch(/forward|strafe|right|slip|13/);
  });
});

describe('parseEvent', () => {
  it('reads back what was written', () => {
    const { journal, run } = setup({ floor: 16, flat: 'NUKAGE1' });
    while (run.state === 'playing') journal.play('wait 70', { say: 'ow', learned: 'ow' });
    for (const event of journal.events) expect(parseEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });

  it.each([[null], ['start'], [{}], [{ kind: 'dance', attempt: 1, tic: 0 }], [{ kind: 'said', attempt: 1, tic: 0 }], [{ kind: 'said', attempt: '1', tic: 0, text: 'hi' }], [{ kind: 'toString', attempt: 1, tic: 0 }]])('not %j', (value) => {
    expect(parseEvent(value)).toBeNull();
  });
});

it('parseEvent: an attempt can end by being abandoned', () => {
  const event = { attempt: 1, tic: 5, kind: 'end', state: 'abandoned', by: null, east: 0, north: 0 };
  expect(parseEvent(event)).toEqual(event);
  expect(parseEvent({ ...event, state: 'playing' })).toBeNull();
});
