import { describe, expect, it } from '@jest/globals';
import { actionFor, actions, STUBBED_ACTIONS } from './actions';
import { states } from './info';

describe('the action registry: what each state name in info.c runs', () => {
  const named = new Set(states.flatMap((st) => (st.action ? [st.action] : [])));

  it('info.c names 74 different actions', () => {
    expect(named.size).toBe(74);
  });

  it('every action a state names is registered, and nothing else is', () => {
    expect(new Set(Object.keys(actions))).toEqual(named);
  });

  it('for now each one is a stub that does nothing, and is listed as one', () => {
    expect(new Set(STUBBED_ACTIONS)).toEqual(named);
  });

  it('finds an action by name, and throws on one it does not know', () => {
    expect(actionFor('A_Look')).toBe(actions.A_Look);
    expect(() => actionFor('A_Nope')).toThrow(/A_Nope/);
  });
});
