// The action registry: the code behind the `A_*` names in the state table.
// Vanilla's `state_t` holds a C function pointer (`actionf_t`); our states
// hold the function's name, and `setMobjState` looks it up here.
//
// None of the behaviours exist yet, so every action is a stub that does
// nothing: a monster's `A_Look` never sees you, so it stands idling in its
// spawn states. The lessons that build each behaviour swap the stub for the
// real thing. The weapon actions (`A_WeaponReady` … `A_GunFlash`) are run by
// the player's weapon sprites with (player, psprite) in vanilla; Lesson 42
// gives them that shape.
import type { Mobj } from './Mobj';

/** What a state runs when a mobj enters it: vanilla's `actionf_p1`. */
export type ActionFn = (mo: Mobj) => void;

/** Every action info.c names, still a stub, with the lesson that builds it. */
export const STUBBED_ACTIONS: readonly string[] = [
  // Lesson 42: weapon sprites and hitscan.
  'A_Light0', 'A_WeaponReady', 'A_Lower', 'A_Raise', 'A_Punch', 'A_ReFire', 'A_FirePistol', 'A_Light1',
  'A_FireShotgun', 'A_Light2', 'A_FireShotgun2', 'A_CheckReload', 'A_OpenShotgun2', 'A_LoadShotgun2',
  'A_CloseShotgun2', 'A_FireCGun', 'A_GunFlash',
  // Lesson 43: projectiles, splash and melee.
  'A_FireMissile', 'A_Saw', 'A_FirePlasma', 'A_BFGsound', 'A_FireBFG', 'A_BFGSpray', 'A_Explode',
  // Lesson 45: monsters look, wake and chase.
  'A_Look', 'A_Chase', 'A_FaceTarget',
  // Lesson 46: monster attacks, pain and death.
  'A_Pain', 'A_Fall', 'A_XScream', 'A_Scream', 'A_PosAttack', 'A_SPosAttack', 'A_CPosAttack', 'A_CPosRefire',
  'A_TroopAttack', 'A_SargAttack', 'A_HeadAttack', 'A_BruisAttack', 'A_SkullAttack', 'A_SpidRefire',
  'A_BspiAttack', 'A_CyberAttack', 'A_PainAttack', 'A_PainDie', 'A_VileChase', 'A_VileStart', 'A_VileTarget',
  'A_VileAttack', 'A_StartFire', 'A_Fire', 'A_FireCrackle', 'A_Tracer', 'A_SkelWhoosh', 'A_SkelFist',
  'A_SkelMissile', 'A_FatRaise', 'A_FatAttack1', 'A_FatAttack2', 'A_FatAttack3', 'A_Metal', 'A_BabyMetal',
  'A_Hoof',
  // Lesson 47: the player dies.
  'A_PlayerScream',
  // Lesson 48: bosses that end a level.
  'A_BossDeath', 'A_KeenDie',
  // The MAP30 boss brain (no lesson yet).
  'A_BrainPain', 'A_BrainScream', 'A_BrainDie', 'A_BrainAwake', 'A_BrainSpit', 'A_SpawnSound', 'A_SpawnFly',
  'A_BrainExplode',
];

const stub: ActionFn = () => {};

/** Every action by name. */
export const actions: Record<string, ActionFn> = Object.fromEntries(STUBBED_ACTIONS.map((name) => [name, stub]));

/** The action called `name`. Throws on one the registry doesn't have. */
export function actionFor(name: string): ActionFn {
  const fn = actions[name];
  if (!fn) throw new Error(`no action ${name}`);
  return fn;
}
