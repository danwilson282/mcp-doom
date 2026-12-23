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

  it('the stubs are listed, and everything else is built; the weapon stubs are listed too', () => {
    const built = Object.keys(actions).filter((name) => !STUBBED_ACTIONS.includes(name));
    expect(built).toEqual(['A_BabyMetal', 'A_BFGSpray', 'A_BossDeath', 'A_BruisAttack', 'A_BspiAttack', 'A_Chase', 'A_CPosAttack', 'A_CPosRefire', 'A_CyberAttack', 'A_Explode', 'A_FaceTarget', 'A_Fall', 'A_FatAttack1', 'A_FatAttack2', 'A_FatAttack3', 'A_FatRaise', 'A_Fire', 'A_FireCrackle', 'A_HeadAttack', 'A_Hoof', 'A_KeenDie', 'A_Look', 'A_Metal', 'A_Pain', 'A_PainAttack', 'A_PainDie', 'A_PlayerScream', 'A_PosAttack', 'A_SargAttack', 'A_Scream', 'A_SkelFist', 'A_SkelMissile', 'A_SkelWhoosh', 'A_SkullAttack', 'A_SpidRefire', 'A_SPosAttack', 'A_StartFire', 'A_Tracer', 'A_TroopAttack', 'A_VileAttack', 'A_VileChase', 'A_VileStart', 'A_VileTarget', 'A_XScream']);
    for (const name of STUBBED_ACTIONS) expect(actions[name]).toBeDefined();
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
