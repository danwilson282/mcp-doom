import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { playerAt } from '../../../test/helpers/thingAt';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { BT_ATTACK, emptyTicCmd } from '../game/ticcmd';
import { loadLevel } from '../map/Level';
import { Wad } from '../wad/Wad';
import { S_NULL, S_PLAY, S_PLAY_ATK1, S_PLAY_ATK2, states } from './info';
import {
  am_clip,
  am_misl,
  am_shell,
  type WeaponType,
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
import type { Player } from './player';
import { movePsprites, ps_flash, ps_weapon, setupPsprites } from './pspr';
import { BFGCELLS, checkAmmo } from './weapons';

const world = { leveltime: 0 };
const level = () => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/** A player holding `weapon`, raised and ready (15 tics in), with `ammo` of everything unless given. */
function ready(weapon: WeaponType = wp_pistol, ammo: number[] = [50, 0, 0, 0]): Player {
  const p = playerAt(level(), 64, 64);
  p.weaponowned[weapon] = true;
  p.readyweapon = weapon;
  p.ammo = [...ammo];
  setupPsprites(world, p);
  for (let i = 0; i < 15; i++) movePsprites(world, p);
  return p;
}

const name = (p: Player, position = ps_weapon): string => (p.psprites[position]!.state === S_NULL ? 'off' : states[p.psprites[position]!.state]!.name);

/** Runs `n` tics with fire held (or not), returning each tic's weapon state, flash state and extralight. */
function hold(p: Player, n: number, fire = true): string[] {
  p.cmd = { ...emptyTicCmd(), buttons: fire ? BT_ATTACK : 0 };
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    movePsprites(world, p);
    out.push(`${name(p)} ${name(p, ps_flash)} ${p.extralight}`);
  }
  return out;
}

describe('firing the pistol: P_FireWeapon, A_FirePistol, A_GunFlash’s cousins A_Light1/A_Light0', () => {
  it('the press starts the attack at once, and the body raises its gun (S_PLAY_ATK1)', () => {
    const p = ready();
    expect(hold(p, 1)).toEqual(['S_PISTOL1 off 0']);
    expect(p.mo.state).toBe(S_PLAY_ATK1);
    expect(p.attackdown).toBe(true);
  });

  it('4 tics later the shot: a bullet spent, the flash on, the room 1 band brighter, the body’s flash frame (S_PLAY_ATK2)', () => {
    const p = ready();
    const trail = hold(p, 5);
    expect(trail[4]).toBe('S_PISTOL2 S_PISTOLFLASH 1');
    expect(p.ammo[am_clip]).toBe(49);
    expect(p.mo.state).toBe(S_PLAY_ATK2);
  });

  it('the flash is shown 6 tics, though it lasts 7; then S_LIGHTDONE (0 tics) puts the light back and turns it off', () => {
    const p = ready();
    const trail = hold(p, 12, true);
    // VANILLA QUIRK: the weapon layer starts the flash, and the flash layer's
    // turn comes after it in the same P_MovePsprites, so it loses a tic at once.
    expect(trail.slice(4, 10).every((t) => t.endsWith('S_PISTOLFLASH 1'))).toBe(true);
    expect(trail[10]).toMatch(/ off 0$/);
  });

  it('held, it refires every 14 tics: A_ReFire jumps back to S_PISTOL1 before S_PISTOL4’s own 5 tics', () => {
    const p = ready();
    hold(p, 1);
    const shots: number[] = [];
    for (let t = 1; t <= 60; t++) {
      const before = p.ammo[am_clip]!;
      hold(p, 1);
      if (p.ammo[am_clip]! < before) shots.push(t);
    }
    expect(shots).toEqual([4, 18, 32, 46, 60]);
    expect(p.refire).toBe(4); // every refire counts; 42b's first shot is the accurate one
  });

  it('let go, A_ReFire clears refire and the gun finishes S_PISTOL4 before it’s ready again', () => {
    const p = ready();
    hold(p, 1);
    const trail = hold(p, 20, false);
    expect(trail[13]).toMatch(/^S_PISTOL4 /); // entered on tic 14 of the shot, and held its 5 tics
    expect(trail[18]).toMatch(/^S_PISTOL /);
    expect([p.refire, p.attackdown]).toEqual([0, false]);
  });

  it('A_WeaponReady puts the body back to standing (S_PLAY) once the gun is ready again', () => {
    const p = ready();
    hold(p, 1);
    hold(p, 20, false);
    expect(p.mo.state).toBe(S_PLAY);
  });
});

describe('running dry: P_CheckAmmo', () => {
  it('the last bullet fires; held, the refire finds none, picks the fist and lowers the pistol', () => {
    const p = ready(wp_pistol, [1, 0, 0, 0]);
    const trail = hold(p, 15);
    expect(p.ammo[am_clip]).toBe(0);
    expect(trail[14]).toMatch(/^S_PISTOLDOWN /); // tic 14: S_PISTOL4's A_ReFire
    expect(p.pendingweapon).toBe(wp_fist);
  });

  it('pressing fire with nothing to fire never starts the attack', () => {
    const p = ready(wp_pistol, [0, 0, 0, 0]);
    expect(hold(p, 1)[0]).toMatch(/^S_PISTOLDOWN /);
    expect(p.mo.state).toBe(S_PLAY); // no S_PLAY_ATK1: P_FireWeapon returned first
  });

  it('the fist and chainsaw need no ammo; the super shotgun needs 2 shells and the BFG 40 cells', () => {
    expect(checkAmmo(world, ready(wp_fist, [0, 0, 0, 0]))).toBe(true);
    expect(checkAmmo(world, ready(wp_chainsaw, [0, 0, 0, 0]))).toBe(true);
    expect(checkAmmo(world, ready(wp_supershotgun, [0, 2, 0, 0]))).toBe(true);
    expect(checkAmmo(world, ready(wp_supershotgun, [0, 1, 0, 0]))).toBe(false);
    expect(BFGCELLS).toBe(40);
    expect(checkAmmo(world, ready(wp_bfg, [0, 0, 40, 0]))).toBe(true);
    expect(checkAmmo(world, ready(wp_bfg, [0, 0, 39, 0]))).toBe(false);
  });

  it('falls back in vanilla’s order: plasma, super shotgun, chaingun, shotgun, pistol, chainsaw, rockets, BFG, fist', () => {
    /** What an empty rocket launcher switches to, owning everything, with this ammo. */
    const fallback = (ammo: number[], owned: WeaponType[] = [wp_plasma, wp_supershotgun, wp_chaingun, wp_shotgun, wp_chainsaw, wp_bfg]) => {
      const p = ready(wp_missile, ammo);
      for (const w of owned) p.weaponowned[w] = true;
      checkAmmo(world, p);
      return p.pendingweapon;
    };
    expect(fallback([0, 0, 1, 0])).toBe(wp_plasma);
    expect(fallback([5, 3, 0, 0])).toBe(wp_supershotgun);
    // VANILLA QUIRK: the super shotgun needs *more than* 2 shells to be picked, though it fires with 2.
    expect(fallback([5, 2, 0, 0])).toBe(wp_chaingun);
    expect(fallback([0, 2, 0, 0])).toBe(wp_shotgun);
    expect(fallback([5, 0, 0, 0], [wp_shotgun])).toBe(wp_pistol);
    expect(fallback([0, 0, 0, 0])).toBe(wp_chainsaw);
    expect(fallback([0, 0, 0, 0], [])).toBe(wp_fist);
    // VANILLA QUIRK: the BFG needs more than 40 cells to be picked, but plasma wins with any cells anyway.
    expect(fallback([0, 0, 41, 0], [wp_bfg])).toBe(wp_bfg);
    expect(fallback([0, 0, 40, 0], [wp_bfg])).toBe(wp_fist);
  });

  it('switching starts lowering the empty weapon at once', () => {
    const p = ready(wp_missile, [0, 0, 0, 0]);
    checkAmmo(world, p);
    expect(name(p)).toBe('S_MISSILEDOWN');
    expect(p.ammo[am_misl]).toBe(0);
  });
});

describe('the other hitscan guns', () => {
  it('the shotgun spends a shell on S_SGUN2 and flashes in two frames, 1 then 2 bands of light', () => {
    const p = ready(wp_shotgun, [0, 10, 0, 0]);
    const shot = hold(p, 12);
    expect(shot[3]).toBe('S_SGUN2 S_SGUNFLASH1 1');
    expect(shot[6]).toBe('S_SGUN2 S_SGUNFLASH2 2');
    expect(shot[9]).toBe('S_SGUN2 off 0');
    expect(p.ammo[am_shell]).toBe(9);
  });

  it('the super shotgun spends 2 shells a shot', () => {
    const p = ready(wp_supershotgun, [0, 10, 0, 0]);
    hold(p, 4);
    expect(name(p)).toBe('S_DSGUN2');
    expect(p.ammo[am_shell]).toBe(8);
  });

  it('the super shotgun’s reload checks the ammo: out of shells, it lowers before the reload (A_CheckReload)', () => {
    const p = ready(wp_supershotgun, [0, 2, 0, 0]);
    const trail = hold(p, 18);
    expect(p.ammo[am_shell]).toBe(0);
    // S_DSGUN4 (A_CheckReload) is entered on tic 18: no shells, so straight to lowering.
    expect(trail[17]).toMatch(/^S_DSGUNDOWN /);
  });

  it('the chaingun fires on both its frames, each with its own flash; a frame with no bullets fires nothing', () => {
    const p = ready(wp_chaingun, [1, 0, 0, 0]);
    const trail = hold(p, 5);
    expect(trail[0]).toBe('S_CHAIN1 S_CHAINFLASH1 1');
    expect(p.ammo[am_clip]).toBe(0);
    // S_CHAIN2's A_FireCGun finds the clip empty: no shot, no new flash, and the first one runs out.
    expect(trail[4]).toBe('S_CHAIN2 off 0');
    const full = ready(wp_chaingun, [10, 0, 0, 0]);
    expect(hold(full, 5)[4]).toBe('S_CHAIN2 S_CHAINFLASH2 2');
    expect(full.ammo[am_clip]).toBe(8);
  });

  it('the rocket launcher doesn’t fire just because fire is still held when it comes up; the pistol does', () => {
    for (const [weapon, ammo, expected] of [
      [wp_missile, [0, 0, 0, 5], 'S_MISSILE'],
      [wp_pistol, [5, 0, 0, 0], 'S_PISTOL1'],
    ] as const) {
      const p = ready(weapon, [...ammo]);
      p.attackdown = true; // fire held since before the weapon was ready
      expect(hold(p, 1)[0]!.split(' ')[0]).toBe(expected);
    }
  });

  it('nothing is fired with a switch pending: the ready state lowers first', () => {
    const p = ready(wp_pistol);
    p.weaponowned[wp_shotgun] = true;
    p.pendingweapon = wp_shotgun;
    expect(hold(p, 1)[0]).toMatch(/^S_PISTOLDOWN /);
    expect(p.pendingweapon).not.toBe(wp_nochange);
  });
});
