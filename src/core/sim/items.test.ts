import { describe, expect, it } from '@jest/globals';
import {
  am_cell,
  isPowerType,
  isWeaponType,
  it_bluecard,
  it_blueskull,
  it_redcard,
  it_redskull,
  it_yellowcard,
  it_yellowskull,
  NUMCARDS,
  am_clip,
  am_misl,
  am_noammo,
  am_shell,
  clipammo,
  INFRATICS,
  INVISTICS,
  INVULNTICS,
  IRONTICS,
  maxammo,
  NUMAMMO,
  NUMPOWERS,
  NUMWEAPONS,
  pw_allmap,
  pw_infrared,
  pw_invisibility,
  pw_invulnerability,
  pw_ironfeet,
  pw_strength,
  weaponinfo,
  wp_bfg,
  wp_chaingun,
  wp_chainsaw,
  wp_fist,
  wp_missile,
  wp_pistol,
  wp_plasma,
  wp_shotgun,
  wp_nochange,
  wp_supershotgun,
} from './items';
import { S_NULL, states } from './info';

describe('ammo, weapons and powers (doomdef.h, d_items.c, p_inter.c)', () => {
  it('numbers the ammo, weapons and powers in vanilla’s order', () => {
    expect([am_clip, am_shell, am_cell, am_misl, NUMAMMO, am_noammo]).toEqual([0, 1, 2, 3, 4, 5]);
    expect([wp_fist, wp_pistol, wp_shotgun, wp_chaingun, wp_missile, wp_plasma, wp_bfg, wp_chainsaw, wp_supershotgun, NUMWEAPONS]).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect([pw_invulnerability, pw_strength, pw_invisibility, pw_ironfeet, pw_allmap, pw_infrared, NUMPOWERS]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('carries at most 200 bullets, 50 shells, 300 cells and 50 rockets; a clip of each is 10, 4, 20 and 1', () => {
    expect(maxammo).toEqual([200, 50, 300, 50]);
    expect(clipammo).toEqual([10, 4, 20, 1]);
  });

  it('knows which ammo each weapon fires: none for the fist and chainsaw', () => {
    expect(weaponinfo.map((w) => w.ammo)).toEqual([am_noammo, am_clip, am_shell, am_clip, am_misl, am_cell, am_cell, am_noammo, am_shell]);
  });

  it('names each weapon’s five states, as d_items.c does: up, down, ready, attack and flash', () => {
    const name = (n: number): string => states[n]!.name;
    expect(weaponinfo.map((w) => [w.upstate, w.downstate, w.readystate, w.atkstate, w.flashstate].map(name))).toEqual([
      ['S_PUNCHUP', 'S_PUNCHDOWN', 'S_PUNCH', 'S_PUNCH1', 'S_NULL'],
      ['S_PISTOLUP', 'S_PISTOLDOWN', 'S_PISTOL', 'S_PISTOL1', 'S_PISTOLFLASH'],
      ['S_SGUNUP', 'S_SGUNDOWN', 'S_SGUN', 'S_SGUN1', 'S_SGUNFLASH1'],
      ['S_CHAINUP', 'S_CHAINDOWN', 'S_CHAIN', 'S_CHAIN1', 'S_CHAINFLASH1'],
      ['S_MISSILEUP', 'S_MISSILEDOWN', 'S_MISSILE', 'S_MISSILE1', 'S_MISSILEFLASH1'],
      ['S_PLASMAUP', 'S_PLASMADOWN', 'S_PLASMA', 'S_PLASMA1', 'S_PLASMAFLASH1'],
      ['S_BFGUP', 'S_BFGDOWN', 'S_BFG', 'S_BFG1', 'S_BFGFLASH1'],
      ['S_SAWUP', 'S_SAWDOWN', 'S_SAW', 'S_SAW1', 'S_NULL'],
      ['S_DSGUNUP', 'S_DSGUNDOWN', 'S_DSGUN', 'S_DSGUN1', 'S_DSGUNFLASH1'],
    ]);
    // The fist and chainsaw have no flash.
    expect(weaponinfo[wp_fist]!.flashstate).toBe(S_NULL);
  });

  it('has a tenth weapon number, "no change", for a pendingweapon with nothing pending', () => {
    expect(wp_nochange).toBe(NUMWEAPONS);
  });

  it('times the power-ups in tics: invulnerability 30 s, invisibility and the suit 60 s, light amplification 120 s', () => {
    expect([INVULNTICS, INVISTICS, IRONTICS, INFRATICS]).toEqual([30 * 35, 60 * 35, 60 * 35, 120 * 35]);
  });

  it('numbers the six keys in vanilla’s order: the cards, then the skulls (card_t)', () => {
    expect([it_bluecard, it_yellowcard, it_redcard, it_blueskull, it_yellowskull, it_redskull, NUMCARDS]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('isPowerType', () => {
  it('accepts the six pw_* numbers and nothing else', () => {
    expect([0, 1, 2, 3, 4, 5].every(isPowerType)).toBe(true);
    expect([-1, 6, 1.5, NaN].some(isPowerType)).toBe(false);
  });
});

describe('isWeaponType', () => {
  it('accepts the nine wp_* weapons, not wp_nochange or anything else', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].every(isWeaponType)).toBe(true);
    expect([-1, 9, 2.5, NaN].some(isWeaponType)).toBe(false);
  });
});
