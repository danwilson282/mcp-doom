import { describe, expect, it } from '@jest/globals';
import { BT_ATTACK, BT_USE, emptyTicCmd, MAXPLMOVE, type TicCmd } from '../core/game';
import { MAX_TICS, MAX_TURN } from './config/limits';
import { ACTIONS, SlipError, slipToCmds } from './slip';

const cmd = (c: Partial<TicCmd> = {}): TicCmd => ({ ...emptyTicCmd(), ...c });
const times = (n: number, c: Partial<TicCmd>): TicCmd[] => Array.from({ length: n }, () => cmd(c));
const turned = (slip: string): number => slipToCmds(slip).reduce((sum, { angleturn }) => sum + angleturn, 0);

describe('slipToCmds: one action', () => {
  it.each<[string, TicCmd[]]>([
    ['forward 3', times(3, { forwardmove: 50 })],
    ['back 2', times(2, { forwardmove: -50 })],
    ['strafe-right 2', times(2, { sidemove: 40 })],
    ['strafe-left 2', times(2, { sidemove: -40 })],
    ['fire 4', times(4, { buttons: BT_ATTACK })],
    ['wait 5', times(5, {})],
    ['use', [cmd(), cmd({ buttons: BT_USE })]], // let go, then press
    ['weapon pistol', [cmd({ buttons: 4 | (1 << 3) })]],
    ['weapon chainsaw', [cmd({ buttons: 4 | (7 << 3) })]],
  ])('%s', (slip, cmds) => {
    expect(slipToCmds(slip)).toEqual(cmds);
  });

  it('turns by degrees, as fast as the turn keys go: left is positive', () => {
    expect(slipToCmds('left 90').map(({ angleturn }) => angleturn)).toEqual([...Array<number>(12).fill(1280), 1024]);
    expect(turned('left 90')).toBe(0x4000); // exactly a quarter of 0x10000
    expect(turned('right 45')).toBe(-0x2000);
    expect(turned('left 360')).toBe(0x10000);
    expect(slipToCmds('right 1')).toEqual([cmd({ angleturn: -182 })]);
  });
});

describe('slipToCmds: several', () => {
  it('a comma means then', () => {
    expect(slipToCmds('forward 2, wait 1, fire 2')).toEqual([...times(2, { forwardmove: 50 }), cmd(), ...times(2, { buttons: BT_ATTACK })]);
  });

  it('a plus means at the same time: they start together, and the step lasts as long as the longest', () => {
    expect(slipToCmds('forward 3 + fire 1')).toEqual([cmd({ forwardmove: 50, buttons: BT_ATTACK }), ...times(2, { forwardmove: 50 })]);
  });

  it('an action with no number lasts as long as the others', () => {
    const cmds = slipToCmds('left 90 + fire + forward');
    expect(cmds).toHaveLength(13);
    expect(cmds.every(({ buttons, forwardmove }) => buttons === BT_ATTACK && forwardmove === 50)).toBe(true);
  });

  it('walk halves the pace of the step it’s in', () => {
    expect(slipToCmds('forward 2 + strafe-left + walk, forward 1')).toEqual([...times(2, { forwardmove: 25, sidemove: -24 }), cmd({ forwardmove: 50 })]);
  });

  it('capitals and spaces don’t matter', () => {
    expect(slipToCmds('  Forward   2+FIRE ,wait 1')).toEqual(slipToCmds('forward 2 + fire, wait 1'));
  });
});

describe('slipToCmds: limits', () => {
  it('nothing goes faster than a player can', () => {
    const moves = ['forward 9', 'back 9', 'strafe-left 9', 'strafe-right 9', 'left 180', 'right 180'];
    for (const a of moves) {
      for (const b of moves) {
        let cmds: TicCmd[];
        try {
          cmds = slipToCmds(a === b ? a : `${a} + ${b}`);
        } catch {
          continue; // opposites
        }
        for (const { forwardmove, sidemove, angleturn } of cmds) {
          expect(Math.abs(forwardmove)).toBeLessThanOrEqual(MAXPLMOVE);
          expect(Math.abs(sidemove)).toBeLessThanOrEqual(40);
          expect(Math.abs(angleturn)).toBeLessThanOrEqual(MAX_TURN);
        }
      }
    }
  });

  it('as long as the longest turn, and no longer', () => {
    expect(slipToCmds(`forward ${MAX_TICS}`)).toHaveLength(MAX_TICS);
    expect(() => slipToCmds(`forward ${MAX_TICS}, wait 1`)).toThrow(`71 tics long, and a turn is at most ${MAX_TICS}`);
    expect(() => slipToCmds('wait 999999999999')).toThrow(/from 1 to 70/);
  });
});

describe('slipToCmds: errors say what to do instead', () => {
  it.each([
    ['', /empty.*forward 10/],
    ['forward 10,', /step 2.*empty/],
    ['jump 5', /step 1.*no action called "jump".*forward/],
    ['forward', /step 1.*how many tics.*forward 10/],
    ['fire + forward', /how many tics/],
    ['left', /how many degrees.*left 90/],
    ['fire 5 + right', /right.*how many degrees/],
    ['wait 5, forward 0', /step 2.*from 1 to/],
    ['forward ten', /whole number.*"ten"/],
    ['forward -5', /whole number/],
    ['forward 1.5', /whole number/],
    ['left 400', /from 1 to 360/],
    ['forward 5 5', /forward 5 5/],
    ['forward 5 + back 5', /forward and back.*same time/],
    ['left 5 + right 5', /left and right/],
    ['strafe-left 5 + strafe-right 5', /strafe-left and strafe-right/],
    ['fire 5 + fire 2', /fire.*twice/],
    ['use 5', /use.*no number/],
    ['weapon', /which weapon.*shotgun/],
    ['weapon banana', /no weapon called "banana".*shotgun/],
    ['walk', /walk.*forward 10 \+ walk/],
  ])('%s', (slip, message) => {
    expect(() => slipToCmds(slip)).toThrow(message);
    expect(() => slipToCmds(slip)).toThrow(SlipError);
  });

  it('every action has a line of help, for the briefing', () => {
    for (const { help } of Object.values(ACTIONS)) expect(help.length).toBeGreaterThan(5);
  });
});
