import { describe, expect, it } from '@jest/globals';
import { actionFor, actions, STUBBED_ACTIONS } from './actions';
import { states } from './info';
import { STUBBED_WEAPON_ACTIONS, weaponActionFor, weaponActions } from './weapons';

describe('the action registry: what each state name in info.c runs', () => {
  const named = new Set(states.flatMap((st) => (st.action ? [st.action] : [])));

  it('info.c names 74 different actions', () => {
    expect(named.size).toBe(74);
  });

  it('every action a state names is registered once, as a mobj’s or as a weapon’s, and nothing else is', () => {
    const mobj = Object.keys(actions);
    const weapon = Object.keys(weaponActions);
    expect(mobj.filter((name) => weapon.includes(name))).toEqual([]);
    expect(new Set([...mobj, ...weapon])).toEqual(named);
    // The psprites' 22: everything the weapon states run.
    expect(weapon).toHaveLength(22);
  });

  it('every mobj action is still a stub, and listed as one; the weapon stubs are listed too', () => {
    expect(new Set(STUBBED_ACTIONS)).toEqual(new Set(Object.keys(actions)));
    for (const name of STUBBED_WEAPON_ACTIONS) expect(weaponActions[name]).toBeDefined();
  });

  it('a weapon action isn’t a mobj action, and the other way round', () => {
    expect(() => actionFor('A_WeaponReady')).toThrow(/A_WeaponReady/);
    expect(() => weaponActionFor('A_Look')).toThrow(/A_Look/);
  });

  it('finds an action by name, and throws on one it does not know', () => {
    expect(actionFor('A_Look')).toBe(actions.A_Look);
    expect(() => actionFor('A_Nope')).toThrow(/A_Nope/);
  });
});
