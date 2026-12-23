import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { playerAt } from '../../../test/helpers/thingAt';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { BT_ATTACK, emptyTicCmd } from '../game/ticcmd';
import { loadLevel } from '../map/Level';
import { ANG180, ANG90 } from '../math/angle';
import { FRACUNIT, toFixed } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { mobjinfo, mobjType, S_NULL, S_PLAY, S_PLAY_ATK1, S_PLAY_ATK2, stateNum, states } from './info';
import { Mobj } from './Mobj';
import {
  am_cell,
  am_clip,
  am_misl,
  am_shell,
  pw_strength,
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
import { MF_JUSTATTACKED } from './mobjFlags';
import type { Player } from './player';
import { movePsprites, ps_flash, ps_weapon, setupPsprites } from './pspr';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';
import { Thinker } from './thinkers';
import { A_BFGsound, A_FireBFG, A_Saw, A_FireCGun, A_FireMissile, A_FirePistol, A_FirePlasma, A_FireShotgun, A_FireShotgun2, A_Punch, BFGCELLS, bulletSlope, checkAmmo, gunShot, STUBBED_WEAPON_ACTIONS } from './weapons';

/** The world of the latest `ready` player: the two-room map, a fresh RNG, leveltime 0. */
let world: World;

/** A player holding `weapon`, raised and ready (15 tics in), with `ammo` of everything unless given, in a fresh `world`. */
function ready(weapon: WeaponType = wp_pistol, ammo: number[] = [50, 0, 0, 0]): Player {
  world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01'), sk_medium, new Random());
  const p = playerAt(world.level, 64, 64);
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

  it('the press is a noise (P_NoiseAlert): both rooms hear the player', () => {
    const p = ready();
    expect(world.level.sectors.map((s) => s.soundtarget)).toEqual([null, null]);
    hold(p, 1);
    expect(world.level.sectors.map((s) => s.soundtarget)).toEqual([p.mo, p.mo]);
  });

  it('no ammo, no shot, no noise', () => {
    const p = ready(wp_pistol, [0, 0, 0, 0]);
    hold(p, 1);
    expect(world.level.sectors.map((s) => s.soundtarget)).toEqual([null, null]);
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

/** A zombieman (20 health) standing on the floor at (x, y) map units in `world`. */
const zombie = (x: number, y: number): Mobj => spawnMobj(world, toFixed(x), toFixed(y), ONFLOORZ, mobjinfo[mobjType('MT_POSSESSED')]!);
/** Every mobj called `name` in `world`. */
const all = (name: string): Mobj[] => [...world.thinkers].filter((t: Thinker): t is Mobj => 'info' in t && (t as Mobj).info.name === name);
/** The next `n` P_Random rolls `world` will make. */
function nextRolls(n: number): number[] {
  const probe = new Random();
  probe.state = world.rng.state;
  return Array.from({ length: n }, () => probe.pRandom());
}

describe('P_BulletSlope: autoaim with two tries either side', () => {
  it('straight ahead first', () => {
    const p = ready();
    const z = zombie(192, 64);
    expect(bulletSlope(world, p.mo)).toEqual({ slope: 8195, linetarget: z });
  });

  it('nothing straight ahead: 5.6° left (1 << 26 BAM), then 5.6° right', () => {
    let p = ready();
    const left = zombie(224, 96); // missed straight on, crossed by the left try
    expect(bulletSlope(world, p.mo).linetarget).toBe(left);
    p = ready();
    const right = zombie(224, 36);
    expect(bulletSlope(world, p.mo).linetarget).toBe(right);
  });

  it('nothing anywhere: slope 0, no target', () => {
    const p = ready();
    expect(bulletSlope(world, p.mo)).toEqual({ slope: 0, linetarget: null });
  });
});

describe('P_GunShot: one bullet, 5, 10 or 15 damage, and a spread unless accurate', () => {
  it('damage is 5 × (P_Random % 3 + 1)', () => {
    const p = ready();
    const z = zombie(192, 64);
    const [roll] = nextRolls(1);
    gunShot(world, p.mo, true, bulletSlope(world, p.mo).slope);
    expect(z.health).toBe(20 - 5 * ((roll! % 3) + 1));
  });

  it('accurate: the bullet goes dead ahead (1 roll, then the puff’s 4); not: 2 more rolls swing it ±(255 << 18) BAM', () => {
    const p = ready();
    let before = world.rng.state.prndindex;
    gunShot(world, p.mo, true, 0);
    expect(world.rng.state.prndindex - before).toBe(5);
    // Straight down the middle: a hair north of 64, as the fine tables' half step leans "due east" (attack.test.ts).
    expect(all('MT_PUFF')[0]!.y >> 16).toBe(64);
    before = world.rng.state.prndindex;
    const [, a, b] = nextRolls(3);
    gunShot(world, p.mo, false, 0);
    expect(world.rng.state.prndindex - before).toBe(7);
    const spread = (a! - b!) << 18; // BAM
    const puff = all('MT_PUFF')[1]!;
    // The east wall is 192 units out: the puff is off-centre by about 188 × tan(spread).
    const expected = 64 + 188 * Math.tan((spread / 2 ** 32) * 2 * Math.PI);
    expect(Math.abs(puff.y / FRACUNIT - expected)).toBeLessThan(1);
  });
});

describe('the guns’ bullets', () => {
  it('the pistol’s first shot is dead accurate and hurts what’s in front', () => {
    const p = ready();
    const z = zombie(192, 64);
    const [roll] = nextRolls(1);
    hold(p, 5); // S_PISTOL2 fires
    expect(z.health).toBe(20 - 5 * ((roll! % 3) + 1));
    expect(all('MT_BLOOD')).toHaveLength(1);
  });

  it('held, the next shots (refire > 0) spread', () => {
    const p = ready();
    p.refire = 1;
    const before = world.rng.state.prndindex;
    A_FirePistol(world, p);
    expect(world.rng.state.prndindex - before).toBe(7); // damage, two spread rolls, the puff
  });

  it('the shotgun fires 7 pellets, all spread, for one shell', () => {
    const p = ready(wp_shotgun, [0, 10, 0, 0]);
    A_FireShotgun(world, p);
    const puffs = all('MT_PUFF');
    expect(puffs).toHaveLength(7);
    expect(new Set(puffs.map((t) => t.y)).size).toBeGreaterThan(1);
    expect(p.ammo[am_shell]).toBe(9);
  });

  it('the super shotgun fires 20, spread twice as wide and up and down too, for two', () => {
    const p = ready(wp_supershotgun, [0, 10, 0, 0]);
    const before = world.rng.state.prndindex;
    A_FireShotgun2(world, p);
    expect(all('MT_PUFF')).toHaveLength(20);
    // Each pellet: damage, 2 spread, 2 slope; then its puff's 4.
    expect(world.rng.state.prndindex - before).toBe(20 * 9);
    expect(new Set(all('MT_PUFF').map((t) => t.z >> 16)).size).toBeGreaterThan(3);
    expect(p.ammo[am_shell]).toBe(8);
  });

  it('the chaingun fires a bullet on each of its two frames', () => {
    const p = ready(wp_chaingun);
    p.cmd = { ...emptyTicCmd(), buttons: BT_ATTACK };
    hold(p, 8); // S_CHAIN1 fires (4 tics), S_CHAIN2 fires (4 tics)
    expect(all('MT_PUFF')).toHaveLength(2);
    hold(p, 1); // S_CHAIN3 lasts 0 tics: A_ReFire, and S_CHAIN1 fires again at once
    expect(all('MT_PUFF')).toHaveLength(3);
  });
});

describe('A_Punch: the fist', () => {
  it('(P_Random % 10 + 1) × 2 damage, 64 units’ reach, and you turn to face whoever you hit', () => {
    const p = ready(wp_fist);
    const z = zombie(104, 80); // 40 out, 16 to the left
    const [dmg] = nextRolls(1);
    A_Punch(world, p);
    expect(z.health).toBe(20 - ((dmg! % 10) + 1) * 2);
    expect(p.mo.angle).toBe(pointToAngle2(p.mo.x, p.mo.y, z.x, z.y));
  });

  it('berserk hits 10× as hard', () => {
    const p = ready(wp_fist);
    p.powers[pw_strength] = 1;
    const z = zombie(104, 64);
    z.health = 1000;
    const [dmg] = nextRolls(1);
    A_Punch(world, p);
    expect(z.health).toBe(1000 - ((dmg! % 10) + 1) * 20);
  });

  it('out of reach: nothing; a wall within reach gets a dull puff (S_PUFF3)', () => {
    let p = ready(wp_fist);
    const z = zombie(192, 64);
    A_Punch(world, p);
    expect(z.health).toBe(20);
    expect(all('MT_PUFF')).toEqual([]);
    p = ready(wp_fist);
    p.mo.x = toFixed(40); // (only the trace's start: a line trace doesn't read the block lists)
    p.mo.angle = ANG180; // the west wall, 40 units away
    A_Punch(world, p);
    expect(all('MT_PUFF').map((t) => t.state)).toEqual([stateNum('S_PUFF3')]);
  });
});

describe('the projectile weapons: A_FireMissile, A_FirePlasma, A_FireBFG', () => {
  /** Every live missile of type `type` in the world. */
  const missiles = (type: string): Mobj[] =>
    [...world.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === type && !t.removed);

  it('A_FireMissile: a rocket spent, and a rocket in the world, fired by the player', () => {
    const p = ready(wp_missile, [0, 0, 0, 10]);
    A_FireMissile(world, p);
    expect(p.ammo[am_misl]).toBe(9);
    const [rocket, ...others] = missiles('MT_ROCKET');
    expect(others).toEqual([]);
    expect(rocket!.target).toBe(p.mo);
    expect(rocket!.z).toBe((p.mo.z + toFixed(32)) | 0);
  });

  it('holding fire with the launcher: the flash comes first (A_GunFlash), the rocket 8 tics later', () => {
    const p = ready(wp_missile, [0, 0, 0, 10]);
    const windup = hold(p, 8);
    expect(windup[0]).toBe('S_MISSILE1 S_MISSILEFLASH1 1');
    expect(missiles('MT_ROCKET')).toHaveLength(0);
    expect(hold(p, 1)[0]!.startsWith('S_MISSILE2 ')).toBe(true);
    expect(missiles('MT_ROCKET')).toHaveLength(1);
  });

  it('A_FirePlasma: a cell spent, one of the two flash frames by P_Random & 1, then the ball', () => {
    for (const start of [0, 1, 2, 3]) {
      const p = ready(wp_plasma, [0, 0, 20, 0]);
      for (let i = 0; i < start; i++) world.rng.pRandom();
      const twin = new Random();
      twin.state = world.rng.state;
      const flash = stateNum('S_PLASMAFLASH1') + (twin.pRandom() & 1);
      A_FirePlasma(world, p);
      expect(p.ammo[am_cell]).toBe(19);
      expect(p.psprites[ps_flash]!.state).toBe(flash);
      expect(missiles('MT_PLASMA')).toHaveLength(1);
    }
  });

  it('A_FireBFG: BFGCELLS spent, and the big green ball', () => {
    const p = ready(wp_bfg, [0, 0, 100, 0]);
    A_FireBFG(world, p);
    expect(p.ammo[am_cell]).toBe(100 - BFGCELLS);
    expect(missiles('MT_BFG')).toHaveLength(1);
  });

  it('A_BFGsound is only a sound: no ammo, no missile, no roll', () => {
    const p = ready(wp_bfg, [0, 0, 100, 0]);
    const before = world.rng.state;
    world.sounds.length = 0;
    A_BFGsound(world, p);
    expect(world.sounds).toEqual([{ sfx: 'bfg', origin: p.mo }]);
    expect(p.ammo[am_cell]).toBe(100);
    expect(world.rng.state).toEqual(before);
  });

  it('no weapon action is a stub any more', () => {
    expect(STUBBED_WEAPON_ACTIONS).toEqual([]);
  });
});

describe('A_Saw: the chainsaw', () => {
  /** ANG90/20 and ANG90/21 (C's unsigned division, rounded down): the saw's step and its snap margin. */
  const STEP = Math.floor(ANG90 / 20);
  const MARGIN = Math.floor(ANG90 / 21);

  it('(P_Random % 10 + 1) × 2 damage, rolled before the spread; no kickback', () => {
    const p = ready(wp_chainsaw);
    const z = zombie(104, 64); // 40 straight ahead
    z.health = 100;
    const [dmg] = nextRolls(1);
    A_Saw(world, p);
    expect(z.health).toBe(100 - ((dmg! % 10) + 1) * 2);
    expect([z.momx, z.momy]).toEqual([0, 0]); // a pushed victim would slip out of reach
  });

  it('dead ahead: nudged a step past the target (ANG90/20), the start of the wobble; MF_JUSTATTACKED set', () => {
    const p = ready(wp_chainsaw);
    zombie(104, 64).health = 100;
    A_Saw(world, p);
    expect(p.mo.angle).toBe(STEP);
    expect(p.mo.flags & MF_JUSTATTACKED).toBe(MF_JUSTATTACKED);
  });

  it('a little to the right (under a step): nudged a step right, past it (−ANG90/20)', () => {
    const p = ready(wp_chainsaw);
    zombie(104, 62).health = 100; // 2.9° to the right
    A_Saw(world, p);
    expect(p.mo.angle).toBe((0 - STEP) >>> 0);
  });

  it('well off to one side: snapped to ANG90/21 short of the target, on that side', () => {
    let p = ready(wp_chainsaw);
    let z = zombie(104, 80); // 21.8° to the left
    z.health = 100;
    A_Saw(world, p);
    expect(p.mo.angle).toBe((pointToAngle2(p.mo.x, p.mo.y, z.x, z.y) - MARGIN) >>> 0);

    p = ready(wp_chainsaw);
    z = zombie(104, 48); // 21.8° to the right
    z.health = 100;
    A_Saw(world, p);
    expect(p.mo.angle).toBe((pointToAngle2(p.mo.x, p.mo.y, z.x, z.y) + MARGIN) >>> 0);
  });

  it('reaches MELEERANGE + 1, so its puff on a wall sparks (S_PUFF1), where the fist’s doesn’t', () => {
    const p = ready(wp_chainsaw);
    p.mo.x = toFixed(40);
    p.mo.angle = ANG180; // the west wall, 40 units away
    A_Saw(world, p);
    expect(all('MT_PUFF').map((t) => t.state)).toEqual([stateNum('S_PUFF1')]);
  });

  it('a miss: no turn and no flag', () => {
    const p = ready(wp_chainsaw);
    const z = zombie(192, 64); // 128 away
    A_Saw(world, p);
    expect(z.health).toBe(20);
    expect(p.mo.angle).toBe(0);
    expect(p.mo.flags & MF_JUSTATTACKED).toBe(0);
  });

  it('holding fire cuts every 4 tics: S_SAW1 and S_SAW2 both cut, and S_SAW3 (0 tics) refires at once', () => {
    const p = ready(wp_chainsaw);
    const z = zombie(104, 64);
    z.health = 1000;
    const health: number[] = [];
    const trail = Array.from({ length: 12 }, () => {
      const [state] = hold(p, 1)[0]!.split(' ');
      health.push(z.health);
      return state;
    });
    // The trigger is read only as a ready frame (4 tics) starts: the cutting starts on the next one.
    const first = trail.indexOf('S_SAW1');
    expect(trail.slice(first, first + 9)).toEqual(['S_SAW1', 'S_SAW1', 'S_SAW1', 'S_SAW1', 'S_SAW2', 'S_SAW2', 'S_SAW2', 'S_SAW2', 'S_SAW1']);
    const cutOn = health.flatMap((h, i) => (h < (i ? health[i - 1]! : 1000) ? [i - first] : []));
    expect(cutOn).toEqual([0, 4, 8]);
  });
});

describe('the weapons’ sounds (S_StartSound)', () => {
  /** The sounds of `n` tics with fire held, as "tic sfx", from a silent start. */
  function heard(weapon: WeaponType, n: number, fire = true, ammo = [50, 50, 50, 300]): string[] {
    const p = ready(weapon, ammo);
    world.sounds.length = 0;
    p.cmd = { ...emptyTicCmd(), buttons: fire ? BT_ATTACK : 0 };
    const out: string[] = [];
    for (let tic = 1; tic <= n; tic++) {
      movePsprites(world, p);
      for (const { sfx } of world.sounds.splice(0)) out.push(`${tic} ${sfx}`);
    }
    return out;
  }

  it('a pistol shot is one event, from the player (printed: a second of holding fire)', () => {
    const p = ready();
    world.sounds.length = 0;
    p.cmd = { ...emptyTicCmd(), buttons: BT_ATTACK };
    const rows: string[] = [];
    for (let tic = 1; tic <= 35; tic++) {
      movePsprites(world, p);
      for (const { sfx, origin } of world.sounds.splice(0)) {
        expect(origin).toBe(p.mo);
        rows.push(`tic ${String(tic).padStart(2)}  ${sfx}  from (${p.mo.x / FRACUNIT}, ${p.mo.y / FRACUNIT})`);
      }
    }
    console.log(rows.join('\n'));
    expect(rows).toEqual(['tic  5  pistol  from (64, 64)', 'tic 19  pistol  from (64, 64)', 'tic 33  pistol  from (64, 64)']);
  });

  it('each gun has its own; the super shotgun’s reload has three', () => {
    const names = (weapon: WeaponType, n: number): string[] => heard(weapon, n).map((s) => s.split(' ')[1]!);
    expect(names(wp_shotgun, 20)).toEqual(['shotgn']);
    expect(names(wp_supershotgun, 55).slice(0, 4)).toEqual(['dshtgn', 'dbopn', 'dbload', 'dbcls']);
    expect(names(wp_chaingun, 8)).toEqual(['pistol', 'pistol']); // a bullet every 4 tics
    // The plasma gun's sound is its ball's launch.
    expect(names(wp_missile, 12)).toEqual(['rlaunc']);
    expect(names(wp_plasma, 5)).toEqual(['plasma', 'plasma']);
    expect(names(wp_bfg, 35)).toEqual(['bfg']); // the charge: its ball has no launch sound
  });

  it('the chaingun’s last bullet sounds twice: it bangs before it looks for ammo', () => {
    expect(heard(wp_chaingun, 9, true, [1, 0, 0, 0]).map((s) => s.split(' ')[1])).toEqual(['pistol', 'pistol']);
  });

  it('the chainsaw starts up, idles every 8 tics, and changes its note on meat', () => {
    const p = ready(wp_chainsaw);
    expect(world.sounds.map(({ sfx }) => sfx)).toContain('sawup');
    expect(p.readyweapon).toBe(wp_chainsaw);
    const idle = heard(wp_chainsaw, 32, false).map((s) => s.split(' '));
    expect(new Set(idle.map(([, sfx]) => sfx))).toEqual(new Set(['sawidl']));
    expect(Number(idle[1]![0]) - Number(idle[0]![0])).toBe(8);
    const saw = ready(wp_chainsaw);
    world.sounds.length = 0;
    A_Saw(world, saw);
    spawnMobj(world, saw.mo.x + 40 * FRACUNIT, saw.mo.y, ONFLOORZ, mobjinfo[mobjType('MT_TROOP')]!);
    saw.mo.angle = 0;
    A_Saw(world, saw);
    expect(world.sounds.map(({ sfx }) => sfx)).toEqual(['sawful', 'sawhit']);
  });

  it('a punch only makes a sound if it lands', () => {
    const p = ready(wp_fist);
    world.sounds.length = 0;
    A_Punch(world, p);
    expect(world.sounds).toEqual([]);
    spawnMobj(world, p.mo.x + 40 * FRACUNIT, p.mo.y, ONFLOORZ, mobjinfo[mobjType('MT_TROOP')]!);
    p.mo.angle = 0;
    A_Punch(world, p);
    expect(world.sounds.map(({ sfx }) => sfx)).toEqual(['punch']);
  });
});
