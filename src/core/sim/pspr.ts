// Player sprites: the pictures drawn over the view, not in the world (the
// weapon in hand and its muzzle flash). Our slice of p_pspr.c (P_SetPsprite,
// P_MovePsprites, P_SetupPsprites, P_BringUpWeapon, P_DropWeapon) and `pspdef_t` (p_pspr.h).
//
// A psprite runs states from the same table as the mobjs, but its actions
// get the player and the psprite (`PspActionFn`, weapons.ts) instead of a
// mobj, and its position is on the screen (`sx`, `sy`), not on the map.
import { startSound } from '../audio/sounds';
import { FRACUNIT } from '../math/fixed';
import { S_NULL, states } from './info';
import type { PlayerSpritesView } from '../render/playerSprites';
import { pw_invisibility, weaponinfo, wp_chainsaw, wp_nochange } from './items';
import type { Player } from './player';
import type { AttackWorld } from './attack';
import type { World } from './spawn';
import { weaponActionFor } from './weapons';

/** The weapon layer: the gun in hand. Drawn first. */
export const ps_weapon = 0;
/** The flash layer: the muzzle flash over the gun, when there is one. */
export const ps_flash = 1;
/** How many psprites a player has (`NUMPSPRITES`). */
export const NUMPSPRITES = 2;

/** The weapon's `sy` when it's fully up (p_local.h): 32 units. */
export const WEAPONTOP = 32 * FRACUNIT;
/** Its `sy` when it's down out of sight (p_local.h): 128 units. */
export const WEAPONBOTTOM = 128 * FRACUNIT;
/** How fast a weapon goes down (p_pspr.c): 6 units a tic. */
export const LOWERSPEED = 6 * FRACUNIT;
/** How fast it comes up: 6 units a tic. */
export const RAISESPEED = 6 * FRACUNIT;

/**
 * One player sprite: our `pspdef_t` (p_pspr.h). Vanilla keeps a
 * `state_t *`, NULL when the layer is off; we keep the state's number,
 * S_NULL when off.
 */
export interface PspDef {
  /** The state it's in, or S_NULL: not shown. */
  state: number;
  /** Tics left in it; -1 for a state that lasts forever. */
  tics: number;
  /**
   * Where it's drawn, in fixed screen units of a 320×200 screen: `sx` is
   * the picture's hot spot across from the screen's centre line less 160
   * (1.0 at rest), `sy` how far down (WEAPONTOP when fully up).
   */
  sx: number;
  sy: number;
  /**
   * The state's picture, copied here for the renderer as a mobj's is: an
   * index into `sprnames`, and a frame (maybe with FF_FULLBRIGHT). Not in
   * vanilla, which reads them through the state pointer.
   */
  sprite: number;
  frame: number;
}

/** A psprite that's off. `G_PlayerReborn` clears them with the rest of the player. */
export function emptyPsprite(): PspDef {
  return { state: S_NULL, tics: 0, sx: 0, sy: 0, sprite: 0, frame: 0 };
}

/**
 * What the weapon actions read of the world: the level's clock, for the
 * bob, and what a shot needs (the level to trace through, dice, the
 * thinker list for puffs and blood; gun lines go through the level's hook).
 * Vanilla reads them as globals.
 */
export type WeaponWorld = Pick<World, 'leveltime'> & AttackWorld;

/**
 * Puts `player`'s psprite `position` in state `stnum`: its tics and
 * picture, then its action. Our `P_SetPsprite` (p_pspr.c), the twin of
 * `setMobjState`: a state that lasts 0 tics goes straight on to the next,
 * in the same call. S_NULL turns the layer off.
 *
 * The action runs with the psprite already in its new state, and may set
 * it again itself (a ready weapon that sees the fire button jumps to its
 * attack): the loop then carries on from wherever that left it.
 *
 * Not built: a state's `misc1`/`misc2` would set `sx`/`sy`; no state in
 * vanilla's info.c sets them (DeHackEd patches can), so they aren't ported.
 */
export function setPsprite(world: WeaponWorld, player: Player, position: number, stnum: number): void {
  const psp = player.psprites[position]!;
  let n = stnum;
  do {
    if (n === S_NULL) {
      // Object removed itself.
      psp.state = S_NULL;
      return;
    }
    const st = states[n]!;
    psp.state = n;
    psp.tics = st.tics; // could be 0
    psp.sprite = st.sprite;
    psp.frame = st.frame;
    if (st.action) {
      // Call the action routine.
      weaponActionFor(st.action)(world, player, psp);
      if (psp.state === S_NULL) return;
    }
    n = states[psp.state]!.nextstate;
  } while (!psp.tics);
}

/**
 * One tic for `player`'s psprites, weapon then flash: each counts its tics
 * down and moves on to its next state when they run out (a -1 never runs
 * out). Then the flash is put where the weapon is, so it moves with it. Our
 * `P_MovePsprites` (p_pspr.c), called by `playerThink`.
 */
export function movePsprites(world: WeaponWorld, player: Player): void {
  for (let i = 0; i < NUMPSPRITES; i++) {
    const psp = player.psprites[i]!;
    if (psp.state === S_NULL) continue;
    // Drop tic count and possibly change state; a -1 tic count never changes.
    if (psp.tics !== -1) {
      psp.tics--;
      if (!psp.tics) setPsprite(world, player, i, states[psp.state]!.nextstate);
    }
  }
  const weapon = player.psprites[ps_weapon]!;
  const flash = player.psprites[ps_flash]!;
  flash.sx = weapon.sx;
  flash.sy = weapon.sy;
}

/**
 * Starts the pending weapon (or, with none, the ready one) coming up from
 * the bottom of the screen: its up state, from WEAPONBOTTOM. Our
 * `P_BringUpWeapon` (p_pspr.c). The weapon only becomes `readyweapon` once
 * the old one is down (`A_Lower`); this just shows it rising.
 * The chainsaw starts up with a roar.
 */
export function bringUpWeapon(world: WeaponWorld, player: Player): void {
  if (player.pendingweapon === wp_nochange) player.pendingweapon = player.readyweapon;
  if (player.pendingweapon === wp_chainsaw) startSound(world, player.mo, 'sawup');
  const newstate = weaponinfo[player.pendingweapon]!.upstate;
  player.pendingweapon = wp_nochange;
  player.psprites[ps_weapon]!.sy = WEAPONBOTTOM;
  setPsprite(world, player, ps_weapon, newstate);
}

/**
 * A player's psprites as they enter a level: both off, then the ready
 * weapon brought up. Our `P_SetupPsprites` (p_pspr.c), called by
 * `spawnPlayer` as `P_SpawnPlayer` calls it.
 */
export function setupPsprites(world: WeaponWorld, player: Player): void {
  // Remove all psprites.
  for (const psp of player.psprites) psp.state = S_NULL;
  // Spawn the gun.
  player.pendingweapon = player.readyweapon;
  bringUpWeapon(world, player);
}

/**
 * Starts lowering the weapon in hand, whatever it was doing: the player has
 * died. Our `P_DropWeapon` (p_pspr.c). Nothing lands on the floor.
 */
export function dropWeapon(world: WeaponWorld, player: Player): void {
  setPsprite(world, player, ps_weapon, weaponinfo[player.readyweapon]!.downstate);
}

/**
 * What the renderer reads of `player` to draw their weapon: the psprites
 * themselves, the light where the body stands, and how invisible they are.
 * Vanilla's renderer reads `viewplayer` directly; ours is handed this.
 */
export function playerSpritesView(player: Player): PlayerSpritesView {
  return { psprites: player.psprites, lightlevel: player.mo.subsector.sector.lightlevel, invisibility: player.powers[pw_invisibility]! };
}
