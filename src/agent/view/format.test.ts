import { describe, expect, it } from '@jest/globals';
import { MF_MISSILE, MF_NOSECTOR, mobjinfo, sprnames } from '../../core/sim';
import { THINGS_CHARS } from '../config/limits';
import { FREEDOOM_LOOKS as LOOKS, ORIGINAL_LOOKS } from '../config/looks';
import { looksFor, thingsText } from './format';
import type { VisibleThing } from './things';

const thing = (type: string, distance: number, bearing = 0, more: Partial<VisibleThing> = {}): VisibleThing => ({ type, kind: 'monster', distance, bearing, up: 0, x: 0, y: 0, ...more });
const item = (type: string, distance: number, bearing = 0): VisibleThing => thing(type, distance, bearing, { kind: 'item' });

const BROWN = LOOKS['MT_TROOP'] as string;
const FLASK = LOOKS['MT_MISC2'] as string;

describe('thingsText', () => {
  it('what it looks like, how far, and which way to turn, in the words a slip uses', () => {
    expect(thingsText([thing('MT_TROOP', 203.4, 12.3)])).toBe(`${BROWN}: 200 left 12`);
    expect(thingsText([thing('MT_TROOP', 96, -30.6)])).toBe(`${BROWN}: 100 right 31`);
    expect(thingsText([thing('MT_TROOP', 96, 0.4)])).toBe(`${BROWN}: 100 ahead`);
  });

  it('close up, distances are finer: 10 units matter at 20 away', () => {
    expect(thingsText([thing('MT_TROOP', 47)])).toBe(`${BROWN}: 45 ahead`);
  });

  it('height, if it’s more than a step', () => {
    expect(thingsText([thing('MT_TROOP', 300, 5, { up: 128 })])).toBe(`${BROWN}: 300 left 5 up 130`);
    expect(thingsText([thing('MT_TROOP', 300, 5, { up: -64 })])).toBe(`${BROWN}: 300 left 5 down 60`);
    expect(thingsText([thing('MT_TROOP', 300, 5, { up: 24 })])).toBe(`${BROWN}: 300 left 5`);
  });

  it('things that look the same share a line', () => {
    expect(thingsText([thing('MT_TROOP', 100), thing('MT_TROOP', 200, 9)])).toBe(`2 x ${BROWN}: 100 ahead; 200 left 9`);
  });

  it('a crowd of items is counted, not listed', () => {
    const flasks = [10, 20, 30, 40, 50, 60].map((d) => item('MT_MISC2', d * 10));
    expect(thingsText(flasks)).toBe(`6 x ${FLASK}: 100 ahead; 200 ahead; ...`);
  });

  it('danger first: shots, then monsters, then the rest', () => {
    const text = thingsText([item('MT_MISC2', 50), thing('MT_BARREL', 60, 0, { kind: 'other' }), thing('MT_TROOP', 400), thing('MT_TROOPSHOT', 300, 0, { kind: 'missile' })]);
    expect(text.split('\n').map((line) => line.split(':')[0])).toEqual([LOOKS['MT_TROOPSHOT'], BROWN, FLASK, LOOKS['MT_BARREL']]);
  });

  it('a dead monster is a body, whatever it was', () => {
    expect(thingsText([thing('MT_TROOP', 100, 0, { kind: 'corpse' }), thing('MT_SERGEANT', 200, 0, { kind: 'corpse' })])).toBe('2 x dead body: 100 ahead; ...');
  });

  it('puffs, blood and a shot that’s already hit aren’t worth words', () => {
    expect(thingsText([thing('MT_PUFF', 100, 0, { kind: 'other' }), thing('MT_BLOOD', 90, 0, { kind: 'other' }), thing('MT_TROOPSHOT', 80, 0, { kind: 'other' })])).toBe('nothing but the room');
    expect(thingsText([])).toBe('nothing but the room');
  });

  it('never longer than its budget, and says so when it leaves something out', () => {
    const crowd = mobjinfo.flatMap(({ name }) => [100, 200, 300, 400, 500, 600, 700, 800].map((d) => thing(name, d, -44, { up: -200 })));
    const text = thingsText(crowd);
    expect(text.length).toBeLessThanOrEqual(THINGS_CHARS);
    expect(text).toMatch(/\nand \d+ more things$/);
  });
});

describe('looks', () => {
  const visible = mobjinfo.filter(({ flags, name }) => !(flags & MF_NOSECTOR) && name !== 'MT_PLAYER');

  it('every kind of thing a map can hold, or a monster can throw, has a look', () => {
    const missing = visible.filter(({ doomednum, flags, name }) => (doomednum !== -1 || flags & MF_MISSILE) && !LOOKS[name]).map(({ name }) => name);
    expect(missing).toEqual([]);
  });

  it('the rest are left out on purpose, not forgotten', () => {
    expect(visible.filter(({ name }) => LOOKS[name] === undefined).map(({ name }) => name)).toEqual([]);
  });

  it.each([['Freedoom', LOOKS], ['the original', ORIGINAL_LOOKS]])('%s: no look gives away a name from the engine or the manual', (_, looks) => {
    const names = ['imp', 'demon', 'spectre', 'caco', 'baron', 'hell', 'knight', 'revenant', 'mancubus', 'arachno', 'elemental', 'lost soul', 'mastermind', 'cyber', 'vile', 'zombie', 'sergeant', 'medikit', 'stimpack', 'berserk', 'invuln', 'invisib', 'mega', 'soul', 'radiation', 'plasma', 'bfg', 'doom', 'explo', 'heal', 'health'];
    for (const [type, look] of Object.entries(looks)) {
      if (look === null) continue;
      for (const name of names) expect(`${type}: ${new RegExp(`\\b${name}`, 'i').test(look) ? look : 'fine'}`).toBe(`${type}: fine`);
      expect(look).not.toMatch(/MT_|[:;\n]/);
      expect(sprnames.filter((s) => look.includes(s))).toEqual([]);
      expect(look.length).toBeLessThanOrEqual(45);
    }
  });

  it('the WAD decides: the same thing can look different', () => {
    const freedoom = looksFor(['PLAYPAL', 'FREEDOOM']);
    const original = looksFor(['PLAYPAL']);
    const flask = item('MT_MISC2', 100);
    expect(thingsText([flask], freedoom)).toBe('small green flask: 100 ahead');
    expect(thingsText([flask], original)).toBe('small blue flask: 100 ahead');
    // Only what differs is written twice.
    expect(thingsText([thing('MT_SHADOWS', 100)], original)).toBe('shimmering blur: 100 ahead');
    for (const [type, look] of Object.entries(ORIGINAL_LOOKS)) expect(`${type} ${look}`).not.toBe(`${type} ${LOOKS[type]}`);
  });
});
