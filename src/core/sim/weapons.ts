// The weapon actions: the code behind the `A_*` names that the weapon states
// of the state table run. Our slice of p_pspr.c. They run on a player's
// psprites (pspr.ts), so unlike a mobj's actions (actions.ts) they get the
// player and the psprite: vanilla's `actionf_p2`.
import { ANG180, ANG90, FINEANGLES, FINEMASK } from '../math/angle';
import { startSound } from '../audio/sounds';
import { FixedMul, FRACUNIT } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { finecosine, finesine } from '../math/tables';
import { BT_ATTACK } from '../game/ticcmd';
import { type Aim, aimLineAttack, lineAttack, MELEERANGE, MISSILERANGE } from './attack';
import { mobjinfo, mobjType, S_PLAY, S_PLAY_ATK1, S_PLAY_ATK2, stateNum } from './info';
import {
  am_cell,
  am_clip,
  am_misl,
  am_noammo,
  am_shell,
  pw_strength,
  weaponinfo,
  wp_bfg,
  wp_chaingun,
  wp_chainsaw,
  wp_fist,
  wp_missile,
  wp_nochange,
  wp_pistol,
  wp_plasma,
  wp_shotgun,
  wp_supershotgun,
} from './items';
import { noiseAlert } from './enemy';
import { spawnPlayerMissile } from './missiles';
import type { Mobj } from './Mobj';
import { MF_JUSTATTACKED } from './mobjFlags';
import { setMobjState } from './mobjState';
import { type Player, PST_DEAD } from './player';
import { bringUpWeapon, LOWERSPEED, type PspDef, ps_flash, ps_weapon, RAISESPEED, setPsprite, WEAPONBOTTOM, WEAPONTOP, type WeaponWorld } from './pspr';

/** What a weapon state runs when a psprite enters it: vanilla's `actionf_p2`. */
export type PspActionFn = (world: WeaponWorld, player: Player, psp: PspDef) => void;

/** Cells a BFG shot takes (p_pspr.c). */
export const BFGCELLS = 40;

/**
 * Whether the weapon in hand has the ammo for a shot: 2 shells for the
 * super shotgun, BFGCELLS for the BFG, 1 of anything else, none for the
 * fist and chainsaw. If not, picks the best weapon that can fire, in a fixed
 * order of preference, sets it pending and starts lowering. Our
 * `P_CheckAmmo` (p_pspr.c).
 *
 * VANILLA QUIRK: the fallback checks are looser or stricter than the
 * firing ones: the super shotgun is picked only with *more than* 2 shells,
 * the BFG only with more than 40 cells, and the pistol needs bullets but
 * not to be owned.
 *
 * Not built: the `gamemode` checks (no plasma or BFG in shareware, the
 * super shotgun only in Doom II).
 */
export function checkAmmo(world: WeaponWorld, player: Player): boolean {
  const ammo = weaponinfo[player.readyweapon]!.ammo;
  // Minimal amount for one shot varies.
  const count = player.readyweapon === wp_bfg ? BFGCELLS : player.readyweapon === wp_supershotgun ? 2 : 1;
  // Some do not need ammunition anyway. Return if current ammunition sufficient.
  if (ammo === am_noammo || player.ammo[ammo]! >= count) return true;

  // Out of ammo, pick a weapon to change to. Preferences are set here.
  const { weaponowned: owned, ammo: has } = player;
  if (owned[wp_plasma] && has[am_cell]) player.pendingweapon = wp_plasma;
  else if (owned[wp_supershotgun] && has[am_shell]! > 2) player.pendingweapon = wp_supershotgun;
  else if (owned[wp_chaingun] && has[am_clip]) player.pendingweapon = wp_chaingun;
  else if (owned[wp_shotgun] && has[am_shell]) player.pendingweapon = wp_shotgun;
  else if (has[am_clip]) player.pendingweapon = wp_pistol;
  else if (owned[wp_chainsaw]) player.pendingweapon = wp_chainsaw;
  else if (owned[wp_missile] && has[am_misl]) player.pendingweapon = wp_missile;
  else if (owned[wp_bfg] && has[am_cell]! > 40) player.pendingweapon = wp_bfg;
  // If everything fails.
  else player.pendingweapon = wp_fist;
  // (Vanilla loops this `while (pendingweapon == wp_nochange)`: the last
  // branch always sets one, so it never goes round twice.)

  // Now set appropriate weapon overlay.
  setPsprite(world, player, ps_weapon, weaponinfo[player.readyweapon]!.downstate);
  return false;
}

/**
 * Starts the weapon in hand firing, if it has the ammo: the body's attack
 * frame, then the weapon's attack state. Our `P_FireWeapon` (p_pspr.c).
 * The shot itself comes from the attack states' own actions.
 *
 * Every shot is a noise (`noiseAlert`), even the fist's, and so is every
 * refire: the sectors it floods wake their monsters.
 */
export function fireWeapon(world: WeaponWorld, player: Player): void {
  if (!checkAmmo(world, player)) return;
  setMobjState(player.mo, S_PLAY_ATK1);
  setPsprite(world, player, ps_weapon, weaponinfo[player.readyweapon]!.atkstate);
  noiseAlert(world.level, player.mo, player.mo);
}

const S_SAW = stateNum('S_SAW');

/**
 * The weapon is ready: called every tic of a weapon's ready state. Our
 * `A_WeaponReady` (p_pspr.c). In order:
 *
 * - the body stops its attack frames (back to S_PLAY);
 * - a switch waiting (`pendingweapon`), or no health left: start lowering;
 * - fire held: fire (`fireWeapon`), except that the rocket launcher and
 *   BFG won't fire if fire was already held last time (`attackdown`): you
 *   have to let go between rockets, unless `A_ReFire` keeps them going;
 * - otherwise sway the gun with the player's `bob`: across along a cosine,
 *   down along a half-sine (so it only ever dips below WEAPONTOP), at 128
 *   fine angles a tic: across and back every 64 tics, a dip every 32.
 *
 * A chainsaw putters, once every time round its two ready states.
 */
export function A_WeaponReady(world: WeaponWorld, player: Player, psp: PspDef): void {
  // Get out of attack state.
  if (player.mo.state === S_PLAY_ATK1 || player.mo.state === S_PLAY_ATK2) setMobjState(player.mo, S_PLAY);

  if (player.readyweapon === wp_chainsaw && psp.state === S_SAW) startSound(world, player.mo, 'sawidl');

  // Check for change; if player is dead, put the weapon away.
  if (player.pendingweapon !== wp_nochange || !player.health) {
    // Change weapon (pending weapon should already be validated).
    setPsprite(world, player, ps_weapon, weaponinfo[player.readyweapon]!.downstate);
    return;
  }

  // Check for fire; the missile launcher and BFG do not auto fire.
  if (player.cmd.buttons & BT_ATTACK) {
    if (!player.attackdown || (player.readyweapon !== wp_missile && player.readyweapon !== wp_bfg)) {
      player.attackdown = true;
      fireWeapon(world, player);
      return;
    }
  } else {
    player.attackdown = false;
  }

  // Bob the weapon based on movement speed.
  let angle = (128 * world.leveltime) & FINEMASK;
  psp.sx = (FRACUNIT + FixedMul(player.bob, finecosine[angle]!)) | 0;
  angle &= FINEANGLES / 2 - 1;
  psp.sy = (WEAPONTOP + FixedMul(player.bob, finesine[angle]!)) | 0;
}

/**
 * Lowers the weapon a step; at the bottom, the pending weapon becomes the
 * ready one and starts coming up. Our `A_Lower` (p_pspr.c). A dead
 * player's weapon stays at the bottom. (With no health but not dead, which
 * a real game never has, it's put away: S_NULL.)
 */
export function A_Lower(world: WeaponWorld, player: Player, psp: PspDef): void {
  psp.sy = (psp.sy + LOWERSPEED) | 0;
  // Is already down.
  if (psp.sy < WEAPONBOTTOM) return;
  // Player is dead, so don't bring the weapon back up.
  if (player.playerstate === PST_DEAD) {
    psp.sy = WEAPONBOTTOM;
    return;
  }
  // The old weapon has been lowered off the screen, so change the weapon
  // and start raising it.
  if (!player.health) {
    // Player is out of health: just put the weapon away.
    setPsprite(world, player, ps_weapon, 0);
    return;
  }
  // Never wp_nochange here: only a switch (or no health, above) lowers a weapon.
  if (player.pendingweapon !== wp_nochange) player.readyweapon = player.pendingweapon;
  bringUpWeapon(world, player);
}

/** Raises the weapon a step; at the top, it's ready. Our `A_Raise` (p_pspr.c). */
export function A_Raise(world: WeaponWorld, player: Player, psp: PspDef): void {
  psp.sy = (psp.sy - RAISESPEED) | 0;
  if (psp.sy > WEAPONTOP) return;
  psp.sy = WEAPONTOP;
  // The weapon has been raised all the way, so change to the ready state.
  setPsprite(world, player, ps_weapon, weaponinfo[player.readyweapon]!.readystate);
}

/**
 * The end of an attack: fire still held (and no switch waiting, and alive)
 * fires again, counting the shot in `refire`; otherwise `refire` goes back
 * to 0 and the ammo is checked, which may switch weapon. Our `A_ReFire`
 * (p_pspr.c). The attack states run on to the ready state after it.
 */
export function A_ReFire(world: WeaponWorld, player: Player): void {
  // Check for fire (if a weaponchange is pending, let it go through instead).
  if (player.cmd.buttons & BT_ATTACK && player.pendingweapon === wp_nochange && player.health) {
    player.refire++;
    fireWeapon(world, player);
  } else {
    player.refire = 0;
    checkAmmo(world, player);
  }
}

/** The super shotgun, before reloading: out of shells, switch rather than reload. Our `A_CheckReload` (p_pspr.c). */
export function A_CheckReload(world: WeaponWorld, player: Player): void {
  checkAmmo(world, player);
}

/**
 * The muzzle flash on its own, for the weapons whose shot comes later
 * (the rocket launcher, the BFG): the body's firing frame and the weapon's
 * flash state. Our `A_GunFlash` (p_pspr.c).
 */
export function A_GunFlash(world: WeaponWorld, player: Player): void {
  setMobjState(player.mo, S_PLAY_ATK2);
  setPsprite(world, player, ps_flash, weaponinfo[player.readyweapon]!.flashstate);
}

/** The flash is over: the view's usual light. Our `A_Light0` (p_pspr.c). */
export function A_Light0(_world: WeaponWorld, player: Player): void {
  player.extralight = 0;
}

/** A small muzzle flash: everything 1 light band brighter. Our `A_Light1`. */
export function A_Light1(_world: WeaponWorld, player: Player): void {
  player.extralight = 1;
}

/** A big muzzle flash: 2 bands brighter. Our `A_Light2`. */
export function A_Light2(_world: WeaponWorld, player: Player): void {
  player.extralight = 2;
}

/**
 * What every hitscan shot does before its bullets: the body's firing
 * frame, `ammo` of the weapon's ammo spent, and the weapon's flash (at
 * `flashstate`). The shared head of `A_FirePistol` and friends.
 */
function shoot(world: WeaponWorld, player: Player, ammo: number, flashstate: number): void {
  setMobjState(player.mo, S_PLAY_ATK2);
  const type = weaponinfo[player.readyweapon]!.ammo;
  if (type !== am_noammo) player.ammo[type] = player.ammo[type]! - ammo;
  setPsprite(world, player, ps_flash, flashstate);
}

/** How far a gun's autoaim looks (p_pspr.c's `16*64*FRACUNIT`): 1024 units, half a bullet's reach. */
const BULLET_AIMRANGE = 16 * 64 * FRACUNIT;

/** The autoaim's side tries (p_pspr.c's `1<<26`): 1/64 of a turn, 5.625°. */
const AIM_NUDGE = 1 << 26;

/**
 * Autoaim for a gun: the slope to shoot along, and at whom. Our
 * `P_BulletSlope` (p_pspr.c), which leaves them in the `bulletslope` and
 * `linetarget` globals. It looks straight ahead first; with nothing there,
 * 5.6° to the left, then 5.6° to the right. Only the slope is used: the
 * bullets still go straight ahead, so a monster found by a side try is
 * shot at its height but only hit if the spread (or its width) reaches it.
 */
export function bulletSlope(world: WeaponWorld, mo: Mobj): Aim {
  let an = mo.angle;
  let aim = aimLineAttack(world.level, mo, an, BULLET_AIMRANGE);
  if (!aim.linetarget) {
    an = (an + AIM_NUDGE) >>> 0;
    aim = aimLineAttack(world.level, mo, an, BULLET_AIMRANGE);
    if (!aim.linetarget) {
      an = (an - 2 * AIM_NUDGE) >>> 0;
      aim = aimLineAttack(world.level, mo, an, BULLET_AIMRANGE);
    }
  }
  return aim;
}

/**
 * One bullet from `mo` along `slope`: 5, 10 or 15 damage (P_Random % 3),
 * and unless `accurate`, swung sideways by up to ±255 << 18 BAM (about
 * ±5.6°) by two more rolls. Our `P_GunShot` (p_pspr.c). The pistol and
 * chaingun are accurate only on the first shot of a burst (`!refire`); the
 * shotgun never is.
 */
export function gunShot(world: WeaponWorld, mo: Mobj, accurate: boolean, slope: number): void {
  const damage = 5 * ((world.rng.pRandom() % 3) + 1);
  let angle = mo.angle;
  if (!accurate) angle = (angle + spread(world, 18)) >>> 0;
  lineAttack(world, mo, angle, MISSILERANGE, slope, damage);
}

/**
 * `(P_Random() - P_Random()) << shift`: a random nudge either way, the
 * left roll first (as in `jitter`, attack.ts). 18 for an angle (±5.6°), 19
 * for the super shotgun's wider one, 5 for its slope.
 */
function spread(world: Pick<WeaponWorld, 'rng'>, shift: number): number {
  const first = world.rng.pRandom();
  return (first - world.rng.pRandom()) << shift;
}

/**
 * A pistol shot: a bullet spent, the flash, and the bullet, accurate unless
 * fire has been held since the last shot. Our `A_FirePistol` (p_pspr.c).
 */
export function A_FirePistol(world: WeaponWorld, player: Player): void {
  startSound(world, player.mo, 'pistol');
  shoot(world, player, 1, weaponinfo[player.readyweapon]!.flashstate);
  gunShot(world, player.mo, !player.refire, bulletSlope(world, player.mo).slope);
}

/** A shotgun shot: a shell, the flash, and 7 pellets, all spread, along one aim. Our `A_FireShotgun`. */
export function A_FireShotgun(world: WeaponWorld, player: Player): void {
  startSound(world, player.mo, 'shotgn');
  shoot(world, player, 1, weaponinfo[player.readyweapon]!.flashstate);
  const { slope } = bulletSlope(world, player.mo);
  for (let i = 0; i < 7; i++) gunShot(world, player.mo, false, slope);
}

/**
 * A super shotgun shot: 2 shells, the flash, and 20 pellets, each spread
 * twice as wide as a shotgun's (<< 19) and nudged up or down too (<< 5 on
 * the slope). Our `A_FireShotgun2` (p_pspr.c), which writes its own loop
 * rather than calling `P_GunShot`: same damage, different spread.
 */
export function A_FireShotgun2(world: WeaponWorld, player: Player): void {
  startSound(world, player.mo, 'dshtgn');
  shoot(world, player, 2, weaponinfo[player.readyweapon]!.flashstate);
  const { slope } = bulletSlope(world, player.mo);
  for (let i = 0; i < 20; i++) {
    const damage = 5 * ((world.rng.pRandom() % 3) + 1);
    const angle = (player.mo.angle + spread(world, 19)) >>> 0;
    lineAttack(world, player.mo, angle, MISSILERANGE, (slope + spread(world, 5)) | 0, damage);
  }
}

const S_CHAIN1 = stateNum('S_CHAIN1');

/**
 * A chaingun shot, on each of its two firing frames: a bullet, and the
 * flash frame that goes with this firing frame (the first flash for
 * S_CHAIN1, the second for S_CHAIN2), and the bullet, accurate on the first
 * of a burst like the pistol's. With no bullets left, nothing: the second
 * frame of the last bullet's pair fires blank. Our `A_FireCGun` (p_pspr.c).
 *
 * VANILLA QUIRK: the bang (the pistol's) comes before the check for ammo,
 * so the blank bangs too.
 */
export function A_FireCGun(world: WeaponWorld, player: Player, psp: PspDef): void {
  startSound(world, player.mo, 'pistol');
  if (!player.ammo[weaponinfo[player.readyweapon]!.ammo]) return;
  shoot(world, player, 1, weaponinfo[player.readyweapon]!.flashstate + psp.state - S_CHAIN1);
  gunShot(world, player.mo, !player.refire, bulletSlope(world, player.mo).slope);
}

/**
 * The fist: 2–20 damage ((P_Random % 10 + 1) × 2), 10× with berserk, a
 * spread like a bullet's, and only MELEERANGE (64 units) of reach, aimed by
 * its own autoaim at that range. A hit turns you to face the target. Our
 * `A_Punch` (p_pspr.c). A miss is silent.
 */
export function A_Punch(world: WeaponWorld, player: Player): void {
  let damage = ((world.rng.pRandom() % 10) + 1) << 1;
  if (player.powers[pw_strength]) damage *= 10;
  const { mo } = player;
  const angle = (mo.angle + spread(world, 18)) >>> 0;
  const aim = aimLineAttack(world.level, mo, angle, MELEERANGE);
  lineAttack(world, mo, angle, MELEERANGE, aim.slope, damage);
  // Turn to face target.
  if (!aim.linetarget) return;
  startSound(world, mo, 'punch');
  mo.angle = pointToAngle2(mo.x, mo.y, aim.linetarget.x, aim.linetarget.y);
}

const MT_ROCKET = mobjinfo[mobjType('MT_ROCKET')]!;
const MT_PLASMA = mobjinfo[mobjType('MT_PLASMA')]!;
const MT_BFG = mobjinfo[mobjType('MT_BFG')]!;

/** Spends `n` of the weapon in hand's ammo. */
function spendAmmo(player: Player, n: number): void {
  const type = weaponinfo[player.readyweapon]!.ammo;
  player.ammo[type] = player.ammo[type]! - n;
}

/**
 * A rocket: one spent, and a rocket fired (`spawnPlayerMissile`). Our
 * `A_FireMissile` (p_pspr.c). Its flash came first, from `A_GunFlash`,
 * eight tics earlier in the attack states.
 */
export function A_FireMissile(world: WeaponWorld, player: Player): void {
  spendAmmo(player, 1);
  spawnPlayerMissile(world, player.mo, MT_ROCKET);
}

/**
 * A plasma shot: a cell spent, one of the two flash frames picked by
 * P_Random & 1 (so the muzzle flickers), and a plasma ball fired. Our
 * `A_FirePlasma` (p_pspr.c). No body frame: the plasma rifle's attack
 * leaves the body in S_PLAY_ATK1.
 */
export function A_FirePlasma(world: WeaponWorld, player: Player): void {
  spendAmmo(player, 1);
  setPsprite(world, player, ps_flash, weaponinfo[player.readyweapon]!.flashstate + (world.rng.pRandom() & 1));
  spawnPlayerMissile(world, player.mo, MT_PLASMA);
}

/**
 * The BFG fires: BFGCELLS spent and the big ball launched. Our
 * `A_FireBFG` (p_pspr.c). It's the last of a long wind-up: a sound
 * (`A_BFGsound`) 20 tics, then the flash (`A_GunFlash`) 10 more. The
 * ball's spray when it lands is Lesson 43b's.
 */
export function A_FireBFG(world: WeaponWorld, player: Player): void {
  spendAmmo(player, BFGCELLS);
  spawnPlayerMissile(world, player.mo, MT_BFG);
}

/** The BFG starts to charge: only a sound. Our `A_BFGsound`. */
export function A_BFGsound(world: WeaponWorld, player: Player): void {
  startSound(world, player.mo, 'bfg');
}

/** The super shotgun breaks open: only a sound. Our `A_OpenShotgun2`. */
export function A_OpenShotgun2(world: WeaponWorld, player: Player): void {
  startSound(world, player.mo, 'dbopn');
}

/** The super shotgun loads: only a sound. Our `A_LoadShotgun2`. */
export function A_LoadShotgun2(world: WeaponWorld, player: Player): void {
  startSound(world, player.mo, 'dbload');
}

/** The super shotgun snaps shut, then fires again if fire is held. Our `A_CloseShotgun2`. */
export function A_CloseShotgun2(world: WeaponWorld, player: Player): void {
  startSound(world, player.mo, 'dbcls');
  A_ReFire(world, player);
}

/** How far the saw turns you in a tic when you're nearly on target (`ANG90/20`, 4.5°). */
const SAW_STEP = Math.floor(ANG90 / 20);
/** How far short of the target a far-off saw snaps you (`ANG90/21`, 4.3°). */
const SAW_MARGIN = Math.floor(ANG90 / 21);

/**
 * A chainsaw cut, on each of its two firing frames: 2–20 damage
 * ((P_Random % 10 + 1) × 2, berserk or not), a spread like the fist's, and
 * MELEERANGE + 1 of reach ("so the puff doesn't skip the flash": see
 * `spawnPuff`). A cut that finds a target pulls you round to face it:
 * - more than ANG90/20 off: snapped to ANG90/21 short of it;
 * - less: nudged ANG90/20 towards it, which goes past it,
 * so the view wobbles across a target held dead ahead. It also sets
 * MF_JUSTATTACKED on you (read only by monsters). There's no kickback:
 * `damageMobj` skips it for a player holding the chainsaw. Our `A_Saw`
 * (p_pspr.c). It sounds different on a hit and a miss.
 */
export function A_Saw(world: WeaponWorld, player: Player): void {
  const damage = 2 * ((world.rng.pRandom() % 10) + 1);
  const { mo } = player;
  const angle = (mo.angle + spread(world, 18)) >>> 0;

  // Use meleerange + 1 so the puff doesn't skip the flash.
  const aim = aimLineAttack(world.level, mo, angle, MELEERANGE + 1);
  lineAttack(world, mo, angle, MELEERANGE + 1, aim.slope, damage);
  startSound(world, mo, aim.linetarget ? 'sawhit' : 'sawful');
  if (!aim.linetarget) return;

  // Turn to face target. The differences are unsigned: over ANG180 means it's to the right.
  const target = pointToAngle2(mo.x, mo.y, aim.linetarget.x, aim.linetarget.y);
  const diff = (target - mo.angle) >>> 0;
  if (diff > ANG180) {
    if (diff < ((0 - SAW_STEP) >>> 0)) mo.angle = (target + SAW_MARGIN) >>> 0;
    else mo.angle = (mo.angle - SAW_STEP) >>> 0;
  } else if (diff > SAW_STEP) mo.angle = (target - SAW_MARGIN) >>> 0;
  else mo.angle = (mo.angle + SAW_STEP) >>> 0;
  mo.flags |= MF_JUSTATTACKED;
}

/** Every weapon action info.c names that's still a stub, with the lesson that builds it: none left. */
export const STUBBED_WEAPON_ACTIONS: readonly string[] = [];

const stub: PspActionFn = () => {};

/** Every weapon action by name. */
export const weaponActions: Record<string, PspActionFn> = {
  ...Object.fromEntries(STUBBED_WEAPON_ACTIONS.map((name) => [name, stub])),
  A_WeaponReady,
  A_Lower,
  A_Raise,
  A_ReFire,
  A_CheckReload,
  A_GunFlash,
  A_Light0,
  A_Light1,
  A_Light2,
  A_FirePistol,
  A_FireShotgun,
  A_FireShotgun2,
  A_FireCGun,
  A_Punch,
  A_Saw,
  A_FireMissile,
  A_FirePlasma,
  A_FireBFG,
  A_BFGsound,
  A_OpenShotgun2,
  A_LoadShotgun2,
  A_CloseShotgun2,
};

/** The weapon action called `name`. Throws on one the registry doesn't have (a mobj's action, say). */
export function weaponActionFor(name: string): PspActionFn {
  const fn = weaponActions[name];
  if (!fn) throw new Error(`no weapon action ${name}`);
  return fn;
}
