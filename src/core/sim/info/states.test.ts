import { describe, expect, it } from '@jest/globals';
import { FF_FRAMEMASK, FF_FULLBRIGHT } from '../../render/sprites';
import { NUMSPRITES, sprnames } from './sprnames';
import { NUMSTATES, S_NULL, S_PLAY, S_PLAY_RUN1, stateNum, states } from './states';

describe('states: the state table of info.c', () => {
  it('has NUMSTATES (967) rows, numbered as statenum_t (info.h) numbers them', () => {
    expect(states).toHaveLength(NUMSTATES);
    expect(NUMSTATES).toBe(967);
    expect([S_NULL, S_PLAY, S_PLAY_RUN1]).toEqual([0, 149, 150]);
    expect(stateNum('S_LIGHTDONE')).toBe(1);
    expect(stateNum('S_TECH2LAMP4')).toBe(NUMSTATES - 1);
    states.forEach((st, n) => expect(stateNum(st.name)).toBe(n));
  });

  it('refuses a name it does not know', () => {
    expect(() => stateNum('S_NOPE')).toThrow(/S_NOPE/);
  });

  it('every nextstate is a real state, and every sprite a real sprite', () => {
    for (const st of states) {
      expect(st.nextstate).toBeGreaterThanOrEqual(0);
      expect(st.nextstate).toBeLessThan(NUMSTATES);
      expect(st.sprite).toBeGreaterThanOrEqual(0);
      expect(st.sprite).toBeLessThan(NUMSPRITES);
      expect(st.frame & ~(FF_FRAMEMASK | FF_FULLBRIGHT)).toBe(0);
      expect(st.tics).toBeGreaterThanOrEqual(-1);
    }
  });

  it("an imp stands on two frames, 10 tics each, looking for you: TROO A ↔ B", () => {
    const stnd = stateNum('S_TROO_STND');
    const stnd2 = stateNum('S_TROO_STND2');
    expect(states[stnd]).toEqual({ name: 'S_TROO_STND', sprite: sprnames.indexOf('TROO'), frame: 0, tics: 10, action: 'A_Look', nextstate: stnd2 });
    expect(states[stnd2]).toMatchObject({ frame: 1, tics: 10, action: 'A_Look', nextstate: stnd });
  });

  it('a red torch is four full-bright frames of 4 tics in a loop', () => {
    const first = stateNum('S_REDTORCH');
    const loop = [0, 1, 2, 3].map((i) => states[first + i]!);
    expect(loop.map((st) => st.frame)).toEqual([0, 1, 2, 3].map((f) => f | FF_FULLBRIGHT));
    expect(loop.map((st) => st.tics)).toEqual([4, 4, 4, 4]);
    expect(loop.map((st) => st.nextstate)).toEqual([first + 1, first + 2, first + 3, first]);
  });

  it('S_NULL is TROO A forever; a still thing (a short red column) is -1 tics', () => {
    expect(states[S_NULL]).toMatchObject({ sprite: 0, frame: 0, tics: -1, action: null, nextstate: S_NULL });
    expect(states[stateNum('S_SHRTREDCOL')]).toMatchObject({ sprite: sprnames.indexOf('COL4'), tics: -1 });
  });
});
