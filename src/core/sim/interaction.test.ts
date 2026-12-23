import { describe, expect, it } from '@jest/globals';
import { doorMap } from '../../../test/helpers/doorMap';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_baby, sk_easy, sk_hard, sk_medium, sk_nightmare, type Skill } from '../game/skill';
import { loadLevel } from '../map/Level';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { finecosine } from '../math/tables';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { mobjinfo, mobjType, sprnames, states } from './info';
import { BASETHRESHOLD, damageMobj, giveAmmo, giveCard, givePower, giveWeapon, touchSpecialThing } from './interaction';
import {
  am_cell,
  am_clip,
  am_misl,
  am_noammo,
  am_shell,
  type AmmoType,
  type CardType,
  INFRATICS,
  it_bluecard,
  it_blueskull,
  it_redcard,
  it_redskull,
  it_yellowcard,
  it_yellowskull,
  INVISTICS,
  INVULNTICS,
  IRONTICS,
  type PowerType,
  pw_allmap,
  pw_infrared,
  pw_invisibility,
  pw_invulnerability,
  pw_ironfeet,
  pw_strength, type WeaponType, wp_bfg, wp_chaingun, wp_chainsaw, wp_fist, wp_missile, wp_pistol, wp_plasma, wp_shotgun, wp_supershotgun } from './items';
import type { Mobj } from './Mobj';
import { tryMove } from './map';
import { setMobjState } from './mobjState';
import { MF_CORPSE, MF_COUNTITEM, MF_DROPOFF, MF_DROPPED, MF_FLOAT, MF_JUSTHIT, MF_NOGRAVITY, MF_SHADOW, MF_SHOOTABLE, MF_SOLID, MF_SPECIAL } from './mobjFlags';
import { CF_GODMODE, type Player, PST_DEAD, PST_LIVE } from './player';
import { playerAt } from '../../../test/helpers/thingAt';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';

const world = (skill: Skill = sk_medium, netgame = false, deathmatch = false): World =>
  newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), skill, new Random(), netgame, deathmatch);
const spawn = (w: World, name: string): Mobj => spawnMobj(w, toFixed(64), toFixed(64), ONFLOORZ, mobjinfo[mobjType(name)]!);
const stateName = (mo: Mobj): string => states[mo.state]!.name;
const things = (w: World): Mobj[] => [...w.thinkers].filter((t): t is Mobj => 'info' in t);

/** A P_Random stream as far along as `w`'s: what the next rolls will be. */
function rollsAfter(w: World, n: number): number[] {
  const probe = new Random();
  probe.state = w.rng.state;
  return Array.from({ length: n }, () => probe.pRandom());
}

describe('health', () => {
  it('starts at the type’s spawnhealth', () => {
    const w = world();
    expect(spawn(w, 'MT_POSSESSED').health).toBe(20);
    expect(spawn(w, 'MT_BARREL').health).toBe(20);
    expect(spawn(w, 'MT_PLAYER').health).toBe(100);
  });
});

describe('damageMobj (P_DamageMobj, the parts a crusher uses)', () => {
  it('takes the damage off health, and rolls P_Random once for pain', () => {
    const w = world();
    const mo = spawn(w, 'MT_TROOP'); // imp: 60 health, painchance 200
    const [roll] = rollsAfter(w, 1);
    const [, next] = rollsAfter(w, 2);
    damageMobj(w, mo, 10);
    expect(mo.health).toBe(50);
    expect(rollsAfter(w, 1)).toEqual([next]); // one roll used
    const flinched = roll! < 200;
    expect(stateName(mo)).toBe(flinched ? 'S_TROO_PAIN' : 'S_TROO_STND');
    expect(!!(mo.flags & MF_JUSTHIT)).toBe(flinched);
  });

  it('the player (painchance 255) flinches on almost every roll', () => {
    const w = world();
    const mo = spawn(w, 'MT_PLAYER');
    damageMobj(w, mo, 10);
    expect(stateName(mo)).toBe('S_PLAY_PAIN');
  });

  it('ignores things that can’t be hurt, and the dead, without rolling', () => {
    const w = world();
    const lamp = spawn(w, 'MT_TROOP');
    lamp.flags &= ~MF_SHOOTABLE;
    const dead = spawn(w, 'MT_TROOP');
    dead.health = 0;
    const before = w.rng.state;
    damageMobj(w, lamp, 10);
    damageMobj(w, dead, 10);
    expect([lamp.health, dead.health]).toEqual([60, 0]);
    expect(w.rng.state).toEqual(before);
  });

  it('kills at 0: a corpse, a quarter the height, in its death state, the first frame shortened by P_Random & 3', () => {
    const w = world();
    const mo = spawn(w, 'MT_TROOP');
    mo.flags |= MF_FLOAT | MF_NOGRAVITY;
    mo.health = 10;
    damageMobj(w, mo, 10);
    expect(mo.health).toBe(0);
    expect(mo.flags & (MF_SHOOTABLE | MF_FLOAT | MF_NOGRAVITY)).toBe(0);
    expect(mo.flags & (MF_CORPSE | MF_DROPOFF)).toBe(MF_CORPSE | MF_DROPOFF);
    expect(mo.height).toBe(toFixed(56) >> 2);
    expect(stateName(mo)).toBe('S_TROO_DIE1');
    expect(mo.tics).toBeGreaterThanOrEqual(1);
    expect(mo.tics).toBeLessThanOrEqual(states[mo.state]!.tics);
  });

  it('dies in its gibbed death (xdeathstate) when health goes below −spawnhealth', () => {
    const w = world();
    const mo = spawn(w, 'MT_TROOP');
    damageMobj(w, mo, 121); // 60 − 121 = −61 < −60
    expect(stateName(mo)).toBe('S_TROO_XDIE1');
  });

  it('a dead zombieman drops a clip, marked MF_DROPPED', () => {
    const w = world();
    const mo = spawn(w, 'MT_POSSESSED');
    damageMobj(w, mo, 20);
    const clip = things(w).find((t) => t.info.name === 'MT_CLIP');
    expect(clip).toBeDefined();
    expect(clip!.flags & MF_DROPPED).toBe(MF_DROPPED);
    expect([clip!.x, clip!.y]).toEqual([mo.x, mo.y]);
  });
});

describe('touchSpecialThing (P_TouchSpecialThing): health and armour', () => {
  /** A world, a player at (64, 64) in it, and an item of type `name` spawned on the player's spot. */
  function pickup(name: string, stats: Partial<Pick<Player, 'health' | 'armorpoints' | 'armortype'>> = {}) {
    const w = world();
    const player = playerAt(w.level, 64, 64);
    Object.assign(player, stats);
    player.mo.health = player.health;
    const item = spawn(w, name);
    return { w, player, item, touch: () => touchSpecialThing(w, item, player.mo) };
  }
  const stats = (p: Player) => ({ health: p.health, body: p.mo.health, armorpoints: p.armorpoints, armortype: p.armortype });

  it.each([
    // [item, its sprite, health before, health after]
    ['MT_MISC10', 'STIM', 50, 60],
    ['MT_MISC10', 'STIM', 95, 100], // giveBody: capped at MAXHEALTH (100)
    ['MT_MISC11', 'MEDI', 50, 75],
    ['MT_MISC11', 'MEDI', 90, 100],
    ['MT_MISC2', 'BON1', 100, 101], // health bonus: past 100...
    ['MT_MISC2', 'BON1', 200, 200], // ...up to 200, and still picked up at 200
    ['MT_MISC12', 'SOUL', 50, 150], // soulsphere: +100...
    ['MT_MISC12', 'SOUL', 150, 200], // ...up to 200
  ])('%s (%s) takes health from %i to %i, on the body too', (name, _sprite, before, after) => {
    const { player, item, touch } = pickup(name, { health: before });
    touch();
    expect([player.health, player.mo.health]).toEqual([after, after]);
    expect(item.removed).toBe(true);
  });

  it('a stimpack or medikit at full health is left on the floor: no bonus, not removed', () => {
    for (const name of ['MT_MISC10', 'MT_MISC11']) {
      const { player, item, touch } = pickup(name, { health: 100 });
      touch();
      expect([player.health, player.bonuscount, item.removed]).toEqual([100, 0, false]);
    }
  });

  it('green armour (ARM1) gives 100 points of type 1, blue (ARM2) 200 of type 2', () => {
    const green = pickup('MT_MISC0');
    green.touch();
    expect(stats(green.player)).toMatchObject({ armorpoints: 100, armortype: 1 });
    const blue = pickup('MT_MISC1');
    blue.touch();
    expect(stats(blue.player)).toMatchObject({ armorpoints: 200, armortype: 2 });
  });

  it('armour is refused if you already have as many points as it gives, whatever its type', () => {
    const green = pickup('MT_MISC0', { armorpoints: 100, armortype: 1 });
    green.touch();
    expect(green.item.removed).toBe(false);
    const greenOverBlue = pickup('MT_MISC0', { armorpoints: 150, armortype: 2 });
    greenOverBlue.touch();
    expect([greenOverBlue.item.removed, greenOverBlue.player.armortype]).toEqual([false, 2]);
    // But green over 99 points of blue swaps you down to green 100.
    const swap = pickup('MT_MISC0', { armorpoints: 99, armortype: 2 });
    swap.touch();
    expect(stats(swap.player)).toMatchObject({ armorpoints: 100, armortype: 1 });
  });

  it('an armour bonus (BON2) adds 1 point up to 200, and makes the type green only if there was none', () => {
    const none = pickup('MT_MISC3');
    none.touch();
    expect(stats(none.player)).toMatchObject({ armorpoints: 1, armortype: 1 });
    const blue = pickup('MT_MISC3', { armorpoints: 200, armortype: 2 });
    blue.touch();
    expect(stats(blue.player)).toMatchObject({ armorpoints: 200, armortype: 2 });
    expect(blue.item.removed).toBe(true);
  });

  it('a megasphere (MEGA) sets health to 200 and gives blue armour', () => {
    const { player, touch } = pickup('MT_MEGA', { health: 30, armorpoints: 10, armortype: 1 });
    touch();
    expect(stats(player)).toEqual({ health: 200, body: 200, armorpoints: 200, armortype: 2 });
  });

  it('every pickup adds BONUSADD (6) to the bonus flash; an MF_COUNTITEM item adds to the item count', () => {
    const w = world();
    const player = playerAt(w.level, 64, 64);
    player.health = player.mo.health = 50;
    touchSpecialThing(w, spawn(w, 'MT_MISC10'), player.mo); // stimpack: not counted
    expect([player.bonuscount, player.itemcount]).toEqual([6, 0]);
    touchSpecialThing(w, spawn(w, 'MT_MISC2'), player.mo); // health bonus: MF_COUNTITEM
    expect([player.bonuscount, player.itemcount]).toEqual([12, 1]);
  });

  it('takes the item out of the world: out of its block, and dropped from the thinkers', () => {
    const { w, item, touch } = pickup('MT_MISC2');
    touch();
    expect(w.level.blocklinks.includes(item)).toBe(false);
    w.thinkers.run();
    expect(things(w)).not.toContain(item);
  });

  it.each([
    // [item z above the player's feet, picked up?]
    [56, true], // level with the top of the head (height 56)
    [57, false], // above it
    [-8, true], // 8 below the feet
    [-9, false],
  ])('reaches an item %i units above the feet: %s', (dz, reached) => {
    const { player, item, touch } = pickup('MT_MISC2');
    item.z = (player.mo.z + toFixed(dz)) | 0;
    touch();
    expect(item.removed).toBe(reached);
  });

  it('the dead pick up nothing', () => {
    const { player, item, touch } = pickup('MT_MISC2', { health: 0 });
    touch();
    expect([item.removed, player.health]).toEqual([false, 0]);
  });

  it('a thing that isn’t an item is an error', () => {
    const w = world();
    const p = playerAt(w.level, 64, 64);
    expect(() => touchSpecialThing(w, spawn(w, 'MT_BARREL'), p.mo)).toThrow('P_SpecialThing: Unknown gettable thing');
  });

  it('a world wires it up: walking onto an item picks it up', () => {
    const w = world();
    const player = playerAt(w.level, 64, 64, { flags: MF_DROPOFF | mobjinfo[mobjType('MT_PLAYER')]!.flags });
    const item = spawnMobj(w, toFixed(100), toFixed(64), ONFLOORZ, mobjinfo[mobjType('MT_MISC3')]!);
    expect(tryMove(w.level, player.mo, toFixed(70), toFixed(64))).toBe(true); // 30 apart: within reach
    expect([item.removed, player.armorpoints]).toEqual([true, 1]);
  });
});

describe('damageMobj with an attacker (P_DamageMobj’s kickback)', () => {
  /** A zombieman (mass 100) at (64, 64), shot by a player-sized shooter `dx` units west of it and `dz` below. */
  function shot(w: World, dx = 64, dz = 0): { target: Mobj; shooter: Mobj } {
    const target = spawn(w, 'MT_POSSESSED');
    const shooter = spawn(w, 'MT_PLAYER');
    shooter.x = (target.x - toFixed(dx)) | 0;
    shooter.z = (target.z - toFixed(dz)) | 0;
    return { target, shooter };
  }

  it('pushes the target straight away from the inflictor, by damage × 100 / mass (in 1/8 units)', () => {
    const w = world();
    const { target, shooter } = shot(w);
    damageMobj(w, target, 10, shooter, shooter);
    // 10 × (FRACUNIT >> 3) × 100 / 100 = 1.25 units a tic, due east (cos of half a fine step).
    expect(target.momx).toBe(FixedMul(10 * (FRACUNIT >> 3), finecosine[0]!));
    expect(Math.abs(target.momy)).toBeLessThan(FRACUNIT / 64);
    expect(target.health).toBe(10);
  });

  it('a heavy thing moves less: a baron (mass 1000) a tenth as far', () => {
    const w = world();
    const baron = spawnMobj(w, toFixed(64), toFixed(64), ONFLOORZ, mobjinfo[mobjType('MT_BRUISER')]!);
    const shooter = spawn(w, 'MT_PLAYER');
    shooter.x = toFixed(0);
    damageMobj(w, baron, 10, shooter, shooter);
    expect(baron.momx).toBe(FixedMul(8192, finecosine[0]!));
  });

  it("no kickback from a player's chainsaw, or without an inflictor", () => {
    const w = world();
    const { target, shooter } = shot(w);
    const player = playerAt(w.level, 0, 64); // the shooter's player, holding the saw
    player.readyweapon = wp_chainsaw;
    shooter.player = player;
    damageMobj(w, target, 4, shooter, shooter);
    damageMobj(w, target, 4);
    expect([target.momx, target.momy]).toEqual([0, 0]);
  });

  it('a killing blow from far below may throw it towards the attacker, 4× as hard: one more P_Random roll', () => {
    const w = world();
    const { target, shooter } = shot(w, 64, 65); // 65 units below: more than 64
    const [roll] = rollsAfter(w, 1);
    const before = w.rng.state.prndindex;
    damageMobj(w, target, 30, shooter, shooter); // 30 < 40, and > its 20 health
    const away = FixedMul(30 * (FRACUNIT >> 3), finecosine[0]!);
    expect(target.momx).toBe(roll! & 1 ? FixedMul(4 * 30 * (FRACUNIT >> 3), finecosine[4096]!) : away);
    // The fall roll, killMobj's tics roll, then the dropped clip's spawn: 3 rolls.
    expect(w.rng.state.prndindex).toBe(before + 3);
  });

  it('a hit that doesn’t kill wakes it up: reactiontime 0', () => {
    const w = world();
    const { target, shooter } = shot(w);
    expect(target.reactiontime).toBe(8);
    damageMobj(w, target, 1, shooter, shooter);
    expect(target.reactiontime).toBe(0);
  });
});

// Compared with ===, not toBe(mobj): a failure would have Jest print the whole linked world.
describe('damageMobj’s grudge (P_DamageMobj): a hurt monster turns on whoever hurt it', () => {
  /** P_Random's next roll: 8 (under any painchance that isn't 0) or 241 (over every monster's). */
  const flinchNext = (w: World): void => void (w.rng.state = { ...w.rng.state, prndindex: 0 });
  const noFlinchNext = (w: World): void => void (w.rng.state = { ...w.rng.state, prndindex: 4 });

  it('its attacker becomes its target, with a grudge (threshold) of BASETHRESHOLD (100)', () => {
    const w = world();
    const [imp, zombie] = [spawn(w, 'MT_TROOP'), spawn(w, 'MT_POSSESSED')];
    expect([imp.target, imp.threshold]).toEqual([null, 0]);
    setMobjState(imp, states[imp.info.spawnstate]!.nextstate); // not in its spawn state: nothing to wake
    damageMobj(w, imp, 3, zombie, zombie);
    expect(imp.target === zombie).toBe(true);
    expect([imp.threshold, BASETHRESHOLD]).toEqual([100, 100]);
  });

  it('a missile’s shooter gets the blame, not the missile', () => {
    const w = world();
    const [imp, baron, ball] = [spawn(w, 'MT_TROOP'), spawn(w, 'MT_BRUISER'), spawn(w, 'MT_BRUISERSHOT')];
    damageMobj(w, imp, 3, ball, baron);
    expect(imp.target === baron).toBe(true);
  });

  it('asleep and it doesn’t flinch: it wakes to its see state, whose A_Chase runs at once', () => {
    const w = world();
    const [demon, near, far] = [spawn(w, 'MT_SERGEANT'), spawn(w, 'MT_POSSESSED'), spawn(w, 'MT_POSSESSED')];
    const demon2 = spawn(w, 'MT_SERGEANT');
    far.x = toFixed(-1000); // out of a demon's reach
    noFlinchNext(w);
    damageMobj(w, demon, 3, far, far);
    expect(stateName(demon)).toBe('S_SARG_RUN1');
    expect(demon.threshold).toBe(BASETHRESHOLD - 1); // …and uses up the first step of the grudge
    noFlinchNext(w);
    damageMobj(w, demon2, 3, near, near); // in reach: that first A_Chase bites back already
    expect(stateName(demon2)).toBe('S_SARG_ATK1');
  });

  it('asleep and it flinches: the pain state wins (which leads on to its walk)', () => {
    const w = world();
    const [imp, zombie] = [spawn(w, 'MT_TROOP'), spawn(w, 'MT_POSSESSED')];
    flinchNext(w);
    damageMobj(w, imp, 3, zombie, zombie);
    expect(stateName(imp)).toBe('S_TROO_PAIN');
    expect(imp.target === zombie).toBe(true);
  });

  it('VANILLA QUIRK: only the first frame of the idle state counts as asleep: on the second it stays put, target set', () => {
    const w = world();
    const [imp, zombie] = [spawn(w, 'MT_TROOP'), spawn(w, 'MT_POSSESSED')];
    setMobjState(imp, states[imp.info.spawnstate]!.nextstate);
    noFlinchNext(w);
    damageMobj(w, imp, 3, zombie, zombie);
    expect(stateName(imp)).toBe('S_TROO_STND2');
    expect(imp.target === zombie).toBe(true);
  });

  it('while the grudge lasts, a second attacker is ignored; once it’s 0, it switches', () => {
    const w = world();
    const [imp, zombie, demon] = [spawn(w, 'MT_TROOP'), spawn(w, 'MT_POSSESSED'), spawn(w, 'MT_SERGEANT')];
    damageMobj(w, imp, 3, zombie, zombie);
    imp.threshold = 1;
    damageMobj(w, imp, 3, demon, demon);
    expect([imp.target === zombie, imp.threshold]).toEqual([true, 1]);
    imp.threshold = 0;
    damageMobj(w, imp, 3, demon, demon);
    expect([imp.target === demon, imp.threshold]).toEqual([true, 100]);
  });

  it('an arch-vile always switches; and nothing ever turns on an arch-vile', () => {
    const w = world();
    const [vile, zombie, imp] = [spawn(w, 'MT_VILE'), spawn(w, 'MT_POSSESSED'), spawn(w, 'MT_TROOP')];
    damageMobj(w, vile, 3, zombie, zombie);
    damageMobj(w, vile, 3, imp, imp);
    expect(vile.target === imp).toBe(true);
    damageMobj(w, imp, 3, vile, vile);
    expect([imp.target, imp.threshold]).toEqual([null, 0]);
  });

  it('no attacker (a crusher, slime), or itself (its own rocket): no grudge', () => {
    const w = world();
    const cyborg = spawn(w, 'MT_CYBORG');
    damageMobj(w, cyborg, 10);
    damageMobj(w, cyborg, 10, cyborg, cyborg);
    expect([cyborg.target, cyborg.threshold]).toEqual([null, 0]);
  });

  it('a barrel remembers too, so its blast is blamed on whoever hurt it; but the blow that kills sets nothing', () => {
    const w = world();
    const [barrel, fresh, zombie] = [spawn(w, 'MT_BARREL'), spawn(w, 'MT_BARREL'), spawn(w, 'MT_POSSESSED')];
    damageMobj(w, barrel, 10, zombie, zombie);
    expect([barrel.target === zombie, stateName(barrel)]).toEqual([true, 'S_BAR1']); // no see state to go to
    damageMobj(w, fresh, 20, zombie, zombie);
    expect(fresh.target === null).toBe(true);
  });
});

describe('killMobj with a killer (P_KillMobj): who gets the kill (killcount)', () => {
  /** Player 1, in the world's slot. */
  function player1(w: World): Player {
    const p = playerAt(w.level, 64, 64, { flags: mobjinfo[mobjType('MT_PLAYER')]!.flags });
    w.players[0] = p;
    return p;
  }

  it('a player’s kill counts for them; only MF_COUNTKILL things count (a barrel doesn’t)', () => {
    const w = world();
    const p = player1(w);
    p.mo.player = p;
    damageMobj(w, spawn(w, 'MT_POSSESSED'), 20, p.mo, p.mo);
    expect(p.killcount).toBe(1);
    damageMobj(w, spawn(w, 'MT_BARREL'), 20, p.mo, p.mo);
    expect(p.killcount).toBe(1);
  });

  it('in single player a monster killed by another monster, or by a crusher, counts for player 1 too', () => {
    const w = world();
    const p = player1(w);
    const imp = spawn(w, 'MT_TROOP');
    damageMobj(w, spawn(w, 'MT_POSSESSED'), 20, imp, imp);
    damageMobj(w, spawn(w, 'MT_POSSESSED'), 20);
    expect(p.killcount).toBe(2);
  });

  it('in a netgame only a player’s own kills count', () => {
    const w = world(sk_medium, true);
    const p = player1(w);
    damageMobj(w, spawn(w, 'MT_POSSESSED'), 20);
    expect(p.killcount).toBe(0);
    p.mo.player = p;
    damageMobj(w, spawn(w, 'MT_POSSESSED'), 20, p.mo, p.mo);
    expect(p.killcount).toBe(1);
  });
});

describe('damageMobj keeps the player’s health in step with the body', () => {
  it('takes the damage off both, the player’s never below 0', () => {
    const w = world();
    const player = playerAt(w.level, 64, 64, { flags: mobjinfo[mobjType('MT_PLAYER')]!.flags });
    damageMobj(w, player.mo, 30);
    expect([player.health, player.mo.health]).toEqual([70, 70]);
    damageMobj(w, player.mo, 100);
    expect([player.health, player.mo.health]).toEqual([0, -30]);
  });
});

/** A player standing in `w` with a real body's flags, so it can be hurt. */
const victim = (w: World): Player => {
  const player = playerAt(w.level, 64, 64, { flags: mobjinfo[mobjType('MT_PLAYER')]!.flags });
  w.players[0] = player;
  return player;
};

describe('damageMobj on a player: armour (P_DamageMobj)', () => {
  it.each([
    // [type, points, damage, health after, points after, type after]
    [0, 0, 30, 70, 0, 0],
    [1, 100, 30, 80, 90, 1], // green: a third
    [2, 200, 30, 85, 185, 2], // blue: half
    [1, 100, 20, 86, 94, 1], // 20 / 3 rounds down to 6
    [1, 100, 2, 98, 100, 1], // too small to share
    [2, 5, 30, 75, 0, 0], // used up: it saves only what's left
    [1, 10, 30, 80, 0, 0], // exactly enough also uses it up
  ])('type %i with %i points, hit for %i: health %i, armour %i (type %i)', (type, points, damage, health, left, typeLeft) => {
    const w = world();
    const p = victim(w);
    Object.assign(p, { armortype: type, armorpoints: points });
    damageMobj(w, p.mo, damage);
    expect([p.health, p.mo.health, p.armorpoints, p.armortype]).toEqual([health, health, left, typeLeft]);
  });

  it('the kickback comes from the whole hit, before the armour', () => {
    const push = (armortype: number): number => {
      const w = world();
      const p = victim(w);
      Object.assign(p, { armortype, armorpoints: 100 * armortype });
      const shooter = spawn(w, 'MT_POSSESSED');
      shooter.x = toFixed(0);
      damageMobj(w, p.mo, 20, shooter, shooter);
      return p.mo.momx;
    };
    expect(push(0)).toBe(FixedMul(20 * (FRACUNIT >> 3), finecosine[0]!)); // the player's mass is 100
    expect(push(2)).toBe(push(0));
  });
});

describe('damageMobj on a player: the skill, the cheat and the power', () => {
  it('half damage on the easiest skill, rounded down, for players only', () => {
    const w = world(sk_baby);
    const p = victim(w);
    damageMobj(w, p.mo, 15);
    expect(p.health).toBe(93);
    const imp = spawn(w, 'MT_TROOP');
    damageMobj(w, imp, 15);
    expect(imp.health).toBe(45);
  });

  it.each(['god mode', 'invulnerability'])('%s ignores a hit under 1000: no flash and no pain roll, but it still pushes', (how) => {
    const w = world();
    const p = victim(w);
    if (how === 'god mode') p.cheats = CF_GODMODE;
    else p.powers[pw_invulnerability] = 100;
    const shooter = spawn(w, 'MT_POSSESSED');
    shooter.x = toFixed(0);
    const before = w.rng.state.prndindex;
    damageMobj(w, p.mo, 999, shooter, shooter);
    expect([p.health, p.mo.health, p.damagecount]).toEqual([100, 100, 0]);
    expect(p.mo.momx).toBeGreaterThan(0);
    expect(w.rng.state.prndindex).toBe(before);
    damageMobj(w, p.mo, 1000); // a telefrag does 10000
    expect(p.health).toBe(0);
  });

  it('the episode finale’s floor (special 11) always leaves the last health point', () => {
    const w = world();
    const p = victim(w);
    p.mo.subsector.sector.special = 11;
    damageMobj(w, p.mo, 500);
    expect([p.health, p.mo.health, p.playerstate]).toEqual([1, 1, PST_LIVE]);
  });
});

describe('damageMobj on a player: the red flash and who did it', () => {
  it('damagecount adds up what got through the armour, at most 100', () => {
    const w = world();
    const p = victim(w);
    Object.assign(p, { armortype: 2, armorpoints: 200, health: 200 });
    p.mo.health = 200;
    damageMobj(w, p.mo, 20);
    expect(p.damagecount).toBe(10);
    damageMobj(w, p.mo, 8);
    expect(p.damagecount).toBe(14);
    damageMobj(w, p.mo, 190);
    expect(p.damagecount).toBe(100);
  });

  it('attacker is whoever did it: the thrower, not the missile; null for slime', () => {
    const w = world();
    const p = victim(w);
    const imp = spawn(w, 'MT_TROOP');
    const ball = spawn(w, 'MT_TROOPSHOT');
    damageMobj(w, p.mo, 5, ball, imp);
    expect(p.attacker === imp).toBe(true);
    damageMobj(w, p.mo, 5);
    expect(p.attacker).toBeNull();
  });
});

describe('killMobj on a player (P_KillMobj)', () => {
  it('is dead: PST_DEAD, not solid, falling over, and the weapon starts going down', () => {
    const w = world();
    const p = victim(w);
    damageMobj(w, p.mo, 110);
    expect(p.playerstate).toBe(PST_DEAD);
    expect(p.mo.flags & MF_SOLID).toBe(0);
    expect(stateName(p.mo)).toBe('S_PLAY_DIE1');
    expect(states[p.psprites[0]!.state]!.name).toBe('S_PISTOLDOWN');
  });

  it('is gibbed when hit past −100', () => {
    const w = world();
    const p = victim(w);
    damageMobj(w, p.mo, 201);
    expect(stateName(p.mo)).toBe('S_PLAY_XDIE1');
  });

  it('a monster that dies is solid until A_Fall, and changes nobody’s playerstate', () => {
    const w = world();
    const p = victim(w);
    const imp = spawn(w, 'MT_TROOP');
    damageMobj(w, imp, 100);
    expect(imp.flags & MF_SOLID).toBe(MF_SOLID);
    expect(p.playerstate).toBe(PST_LIVE);
  });
});

describe('giveAmmo (P_GiveAmmo)', () => {
  const fresh = (skill: Skill = sk_medium) => {
    const w = world(skill);
    return { w, player: playerAt(w.level, 64, 64) };
  };

  it.each<[AmmoType, number, number, number]>([
    // [ammo, clips, before, after]
    [am_clip, 1, 50, 60], // a clip of bullets is 10
    [am_clip, 5, 50, 100], // a box is 5 clips
    [am_shell, 1, 0, 4],
    [am_shell, 5, 0, 20],
    [am_cell, 1, 0, 20],
    [am_misl, 1, 0, 1],
    [am_misl, 5, 0, 5],
    [am_clip, 0, 50, 55], // 0 clips means "dropped by a monster": half a clip
    [am_shell, 0, 0, 2],
  ])('ammo %i × %i clips: %i → %i', (ammo, clips, before, after) => {
    const { w, player } = fresh();
    player.ammo[ammo] = before;
    expect(giveAmmo(w, player, ammo, clips)).toBe(true);
    expect(player.ammo[ammo]).toBe(after);
  });

  it.each<[Skill, number]>([
    [sk_baby, 20],
    [sk_easy, 10],
    [sk_medium, 10],
    [sk_hard, 10],
    [sk_nightmare, 20],
  ])('on skill %i a clip of bullets gives %i: double on the easiest and the hardest', (skill, got) => {
    const { w, player } = fresh(skill);
    player.ammo[am_clip] = 0;
    giveAmmo(w, player, am_clip, 1);
    expect(player.ammo[am_clip]).toBe(got);
  });

  it('caps at the maximum, and refuses if already full', () => {
    const { w, player } = fresh();
    player.ammo[am_shell] = 48;
    expect(giveAmmo(w, player, am_shell, 5)).toBe(true);
    expect(player.ammo[am_shell]).toBe(50);
    expect(giveAmmo(w, player, am_shell, 1)).toBe(false);
    expect(player.ammo[am_shell]).toBe(50);
  });

  it('gives nothing for "no ammo" (the fist, the chainsaw)', () => {
    const { w, player } = fresh();
    expect(giveAmmo(w, player, am_noammo, 2)).toBe(false);
  });

  it.each<[AmmoType, WeaponType, WeaponType, WeaponType]>([
    // [ammo, weapon owned, weapon in hand, switches to]
    [am_clip, wp_chaingun, wp_fist, wp_chaingun],
    [am_clip, wp_pistol, wp_fist, wp_pistol], // no chaingun: the pistol
    [am_shell, wp_shotgun, wp_pistol, wp_shotgun],
    [am_shell, wp_shotgun, wp_fist, wp_shotgun],
    [am_cell, wp_plasma, wp_pistol, wp_plasma],
    [am_misl, wp_missile, wp_fist, wp_missile],
    [am_misl, wp_missile, wp_pistol, wp_pistol], // rockets only take over from the fist
    [am_shell, wp_shotgun, wp_chaingun, wp_chaingun], // already on another gun: no switch
  ])('out of ammo %i, owning weapon %i, holding %i: switches to %i', (ammo, owned, ready, pending) => {
    const { w, player } = fresh();
    player.ammo[ammo] = 0;
    player.weaponowned[owned] = true;
    player.readyweapon = player.pendingweapon = ready;
    giveAmmo(w, player, ammo, 1);
    expect(player.pendingweapon).toBe(pending);
  });

  it('with some ammo left, never switches: the player chose to be on that gun', () => {
    const { w, player } = fresh();
    player.ammo[am_clip] = 1;
    player.weaponowned[wp_chaingun] = true;
    player.readyweapon = player.pendingweapon = wp_fist;
    giveAmmo(w, player, am_clip, 1);
    expect(player.pendingweapon).toBe(wp_fist);
  });
});

describe('touchSpecialThing: ammo and the backpack', () => {
  function pickup(name: string, skill: Skill = sk_medium) {
    const w = world(skill);
    const player = playerAt(w.level, 64, 64);
    const item = spawn(w, name);
    return { w, player, item, touch: () => touchSpecialThing(w, item, player.mo) };
  }

  it.each<[string, string, AmmoType, number]>([
    // [item, sprite, ammo, gained]
    ['MT_CLIP', 'CLIP', am_clip, 10],
    ['MT_MISC17', 'AMMO', am_clip, 50],
    ['MT_MISC22', 'SHEL', am_shell, 4],
    ['MT_MISC23', 'SBOX', am_shell, 20],
    ['MT_MISC18', 'ROCK', am_misl, 1],
    ['MT_MISC19', 'BROK', am_misl, 5],
    ['MT_MISC20', 'CELL', am_cell, 20],
    ['MT_MISC21', 'CELP', am_cell, 100],
  ])('%s (%s) gives ammo %i: +%i, and is taken', (name, _sprite, ammo, gained) => {
    const { player, item, touch } = pickup(name);
    const before = player.ammo[ammo]!;
    touch();
    expect(player.ammo[ammo]! - before).toBe(gained);
    expect([item.removed, player.bonuscount]).toEqual([true, 6]);
  });

  it('a clip a monster dropped (MF_DROPPED) gives half: 5 bullets, 10 on skill 0', () => {
    for (const [skill, got] of [[sk_medium, 5], [sk_baby, 10]] as const) {
      const { player, item, touch } = pickup('MT_CLIP', skill);
      item.flags |= MF_DROPPED;
      touch();
      expect(player.ammo[am_clip]).toBe(50 + got);
    }
  });

  it('ammo you have no room for stays on the floor', () => {
    const { player, item, touch } = pickup('MT_MISC22');
    player.ammo[am_shell] = 50;
    touch();
    expect([item.removed, player.bonuscount]).toEqual([false, 0]);
  });

  it('the first backpack doubles every maximum; every backpack gives a clip of each', () => {
    const { w, player, touch } = pickup('MT_MISC24');
    touch();
    expect(player.backpack).toBe(true);
    expect(player.maxammo).toEqual([400, 100, 600, 100]);
    expect(player.ammo).toEqual([60, 4, 20, 1]);
    // A second one: more ammo, the same maximums.
    touchSpecialThing(w, spawn(w, 'MT_MISC24'), player.mo);
    expect(player.maxammo).toEqual([400, 100, 600, 100]);
    expect(player.ammo).toEqual([70, 8, 40, 2]);
  });

  it('a backpack is always taken, even with every pocket full', () => {
    const { player, item, touch } = pickup('MT_MISC24');
    player.backpack = true;
    player.maxammo = [400, 100, 600, 100];
    player.ammo = [400, 100, 600, 100];
    touch();
    expect(item.removed).toBe(true);
  });
});

describe('giveWeapon (P_GiveWeapon)', () => {
  const fresh = (netgame = false, deathmatch = false) => {
    const w = world(sk_medium, netgame, deathmatch);
    return { w, player: playerAt(w.level, 64, 64) };
  };

  it('a new weapon is owned, switched to, and comes with two clips of its ammo', () => {
    const { w, player } = fresh();
    expect(giveWeapon(w, player, wp_shotgun, false)).toBe(true);
    expect([player.weaponowned[wp_shotgun], player.pendingweapon, player.ammo[am_shell]]).toEqual([true, wp_shotgun, 8]);
  });

  it('a dropped weapon comes with one clip', () => {
    const { w, player } = fresh();
    giveWeapon(w, player, wp_shotgun, true);
    expect(player.ammo[am_shell]).toBe(4);
  });

  it('one you have already still gives its ammo, but doesn’t switch', () => {
    const { w, player } = fresh();
    player.weaponowned[wp_shotgun] = true;
    player.ammo[am_shell] = 1;
    expect(giveWeapon(w, player, wp_shotgun, false)).toBe(true);
    expect([player.pendingweapon, player.ammo[am_shell]]).toEqual([wp_pistol, 9]);
  });

  it('…unless you were out of its ammo: then giveAmmo switches to it', () => {
    const { w, player } = fresh();
    player.weaponowned[wp_shotgun] = true;
    giveWeapon(w, player, wp_shotgun, false);
    expect(player.pendingweapon).toBe(wp_shotgun);
  });

  it('is refused only if it gives neither the weapon nor any ammo', () => {
    const { w, player } = fresh();
    player.weaponowned[wp_shotgun] = true;
    player.ammo[am_shell] = 50;
    expect(giveWeapon(w, player, wp_shotgun, false)).toBe(false);
    // The chainsaw fires no ammo: refused once owned.
    expect(giveWeapon(w, player, wp_chainsaw, false)).toBe(true);
    expect(giveWeapon(w, player, wp_chainsaw, false)).toBe(false);
  });

  it('in co-op a placed weapon stays on the floor (false), but still gives the weapon, two clips and a flash', () => {
    const { w, player } = fresh(true);
    expect(giveWeapon(w, player, wp_shotgun, false)).toBe(false);
    expect([player.weaponowned[wp_shotgun], player.pendingweapon, player.ammo[am_shell], player.bonuscount]).toEqual([true, wp_shotgun, 8, 6]);
    // Once owned, it gives nothing more: not even ammo.
    expect(giveWeapon(w, player, wp_shotgun, false)).toBe(false);
    expect([player.ammo[am_shell], player.bonuscount]).toEqual([8, 6]);
  });

  it('in deathmatch, five clips; a dropped weapon in a net game is picked up as usual', () => {
    const dm = fresh(true, true);
    giveWeapon(dm.w, dm.player, wp_shotgun, false);
    expect(dm.player.ammo[am_shell]).toBe(20);
    const coop = fresh(true);
    expect(giveWeapon(coop.w, coop.player, wp_shotgun, true)).toBe(true);
    expect(coop.player.ammo[am_shell]).toBe(4);
  });
});

describe('touchSpecialThing: weapons', () => {
  function pickup(name: string, netgame = false) {
    const w = world(sk_medium, netgame);
    const player = playerAt(w.level, 64, 64);
    const item = spawn(w, name);
    return { w, player, item, touch: () => touchSpecialThing(w, item, player.mo) };
  }

  it.each<[string, string, WeaponType, AmmoType | typeof am_noammo, number]>([
    // [item, sprite, weapon, its ammo, ammo after]
    ['MT_SHOTGUN', 'SHOT', wp_shotgun, am_shell, 8],
    ['MT_SUPERSHOTGUN', 'SGN2', wp_supershotgun, am_shell, 8],
    ['MT_CHAINGUN', 'MGUN', wp_chaingun, am_clip, 70],
    ['MT_MISC27', 'LAUN', wp_missile, am_misl, 2],
    ['MT_MISC28', 'PLAS', wp_plasma, am_cell, 40],
    ['MT_MISC25', 'BFUG', wp_bfg, am_cell, 40],
    ['MT_MISC26', 'CSAW', wp_chainsaw, am_noammo, 0],
  ])('%s (%s) gives weapon %i and its ammo', (name, _sprite, weapon, ammo, after) => {
    const { player, item, touch } = pickup(name);
    touch();
    expect([player.weaponowned[weapon], player.pendingweapon, item.removed, player.bonuscount]).toEqual([true, weapon, true, 6]);
    if (ammo !== am_noammo) expect(player.ammo[ammo]).toBe(after);
  });

  it('a shotgun a sergeant dropped gives one clip of shells; a placed one two', () => {
    const { player, item, touch } = pickup('MT_SHOTGUN');
    item.flags |= MF_DROPPED;
    touch();
    expect(player.ammo[am_shell]).toBe(4);
  });

  it('only the weapons monsters can drop (the shotguns, the chaingun) look at MF_DROPPED: a rocket launcher always gives two', () => {
    const { player, item, touch } = pickup('MT_MISC27');
    item.flags |= MF_DROPPED;
    touch();
    expect(player.ammo[am_misl]).toBe(2);
  });

  it('in co-op a weapon stays on the floor for the other players, but the toucher gets it', () => {
    const { player, item, touch } = pickup('MT_SHOTGUN', true);
    touch();
    expect([item.removed, player.weaponowned[wp_shotgun], player.bonuscount]).toEqual([false, true, 6]);
  });
});

describe('givePower (P_GivePower)', () => {
  const fresh = () => playerAt(world().level, 64, 64);

  it.each<[PowerType, number]>([
    [pw_invulnerability, INVULNTICS],
    [pw_invisibility, INVISTICS],
    [pw_ironfeet, IRONTICS],
    [pw_infrared, INFRATICS],
  ])('timer %i starts at %i tics, and another one starts it again from the top', (power, tics) => {
    const player = fresh();
    expect(givePower(player, power)).toBe(true);
    expect(player.powers[power]).toBe(tics);
    player.powers[power] = 5;
    expect(givePower(player, power)).toBe(true);
    expect(player.powers[power]).toBe(tics);
  });

  it('invisibility makes the body MF_SHADOW', () => {
    const player = fresh();
    givePower(player, pw_invisibility);
    expect(player.mo.flags & MF_SHADOW).toBe(MF_SHADOW);
  });

  it('berserk heals to 100 (only up, like a medikit) and starts counting at 1; always taken', () => {
    const player = fresh();
    player.health = player.mo.health = 30;
    expect(givePower(player, pw_strength)).toBe(true);
    expect([player.health, player.mo.health, player.powers[pw_strength]]).toEqual([100, 100, 1]);
    player.powers[pw_strength] = 500;
    expect(givePower(player, pw_strength)).toBe(true);
    expect(player.powers[pw_strength]).toBe(1);
  });

  it('the computer map turns on (1), and a second one is refused', () => {
    const player = fresh();
    expect(givePower(player, pw_allmap)).toBe(true);
    expect(player.powers[pw_allmap]).toBe(1);
    expect(givePower(player, pw_allmap)).toBe(false);
  });
});

describe('touchSpecialThing: power-ups', () => {
  function pickup(name: string) {
    const w = world();
    const player = playerAt(w.level, 64, 64);
    const item = spawn(w, name);
    return { w, player, item, touch: () => touchSpecialThing(w, item, player.mo) };
  }

  it.each<[string, string, PowerType, number]>([
    // [item, sprite, power, its counter after]
    ['MT_INV', 'PINV', pw_invulnerability, INVULNTICS],
    ['MT_MISC13', 'PSTR', pw_strength, 1],
    ['MT_INS', 'PINS', pw_invisibility, INVISTICS],
    ['MT_MISC14', 'SUIT', pw_ironfeet, IRONTICS],
    ['MT_MISC15', 'PMAP', pw_allmap, 1],
    ['MT_MISC16', 'PVIS', pw_infrared, INFRATICS],
  ])('%s (%s) turns on power %i', (name, _sprite, power, counter) => {
    const { player, item, touch } = pickup(name);
    touch();
    expect([player.powers[power], item.removed, player.bonuscount]).toEqual([counter, true, 6]);
  });

  it('berserk switches to the fist', () => {
    const { player, touch } = pickup('MT_MISC13');
    touch();
    expect(player.pendingweapon).toBe(wp_fist);
  });

  it('a second computer map stays on the floor', () => {
    const { w, player, touch } = pickup('MT_MISC15');
    touch();
    const second = spawn(w, 'MT_MISC15');
    touchSpecialThing(w, second, player.mo);
    expect(second.removed).toBe(false);
  });

});

describe('giveCard (P_GiveCard)', () => {
  it('turns the key on and *sets* the flash to BONUSADD', () => {
    const player = playerAt(world().level, 64, 64);
    player.bonuscount = 3;
    giveCard(player, it_redskull);
    expect(player.cards).toEqual([false, false, false, false, false, true]);
    expect(player.bonuscount).toBe(6); // set, not added to
  });

  it('a key already held changes nothing', () => {
    const player = playerAt(world().level, 64, 64);
    player.cards[it_bluecard] = true;
    player.bonuscount = 3;
    giveCard(player, it_bluecard);
    expect(player.bonuscount).toBe(3);
  });
});

describe('touchSpecialThing: keys', () => {
  function pickup(name: string, netgame = false) {
    const w = world(sk_medium, netgame);
    const player = playerAt(w.level, 64, 64);
    const item = spawn(w, name);
    return { w, player, item, touch: () => touchSpecialThing(w, item, player.mo) };
  }

  const KEYS: [string, string, CardType][] = [
    ['MT_MISC4', 'blue keycard', it_bluecard],
    ['MT_MISC6', 'yellow keycard', it_yellowcard],
    ['MT_MISC5', 'red keycard', it_redcard],
    ['MT_MISC9', 'blue skull key', it_blueskull],
    ['MT_MISC7', 'yellow skull key', it_yellowskull],
    ['MT_MISC8', 'red skull key', it_redskull],
  ];

  it.each(KEYS)('%s (%s) gives its key and is taken', (name, _what, card) => {
    const { player, item, touch } = pickup(name);
    touch();
    expect(player.cards.map((c, i) => c === (i === card))).toEqual([true, true, true, true, true, true]);
    expect(item.removed).toBe(true);
  });

  it('a new key flashes 12 tics, not 6: giveCard sets 6, then the pickup adds 6', () => {
    const { player, touch } = pickup('MT_MISC4');
    touch();
    expect(player.bonuscount).toBe(12);
  });

  it('a second copy of a key you hold is still taken, with the usual 6', () => {
    const { w, player, touch } = pickup('MT_MISC4');
    touch();
    player.bonuscount = 0;
    const second = spawn(w, 'MT_MISC4');
    touchSpecialThing(w, second, player.mo);
    expect([second.removed, player.bonuscount]).toEqual([true, 6]);
  });

  it('in a net game a key gives the key but stays on the floor for the others, and doesn’t count', () => {
    const { player, item, touch } = pickup('MT_MISC4', true);
    item.flags |= MF_COUNTITEM;
    touch();
    expect(player.cards[it_bluecard]).toBe(true);
    expect([item.removed, player.itemcount, player.bonuscount]).toEqual([false, 0, 6]);
  });
});

describe('touchSpecialThing: what it tells the player', () => {
  /** Touches a new item whose picture is `sprite`; what the player is told, or null. */
  function told(sprite: string, player: Partial<Player> = {}, netgame = false): string | null {
    const w = world(sk_medium, netgame);
    const p = playerAt(w.level, 64, 64);
    Object.assign(p, { health: 50, ...player });
    p.mo.health = p.health;
    const type = mobjinfo.find((info) => info.flags & MF_SPECIAL && sprnames[states[info.spawnstate]!.sprite] === sprite)!;
    touchSpecialThing(w, spawn(w, type.name), p.mo);
    return p.message;
  }

  it('every item has its sentence (d_englsh.h)', () => {
    const sprites = [...new Set(mobjinfo.filter((info) => info.flags & MF_SPECIAL).map((info) => sprnames[states[info.spawnstate]!.sprite]!))];
    const lines = sprites.map((sprite) => [sprite, told(sprite)] as const);
    expect(lines).toHaveLength(36);
    expect(lines.filter(([, text]) => !text)).toEqual([]);
    expect(Object.fromEntries(lines)).toMatchObject({
      ARM1: 'Picked up the armor.',
      BON1: 'Picked up a health bonus.',
      MEDI: 'Picked up a medikit.',
      SHEL: 'Picked up 4 shotgun shells.',
      CSAW: 'A chainsaw!  Find some meat!',
      RSKU: 'Picked up a red skull key.',
    });
  });

  it('says nothing about an item it leaves on the floor', () => {
    expect(told('STIM', { health: 100 })).toBeNull();
  });

  it('says nothing about a key the player already has, though it still takes it', () => {
    expect(told('BKEY', { cards: [true, false, false, false, false, false] })).toBeNull();
  });
});

describe('pickups’ sounds', () => {
  it.each([
    ['MT_MISC2', 'itemup'], // a health bonus
    ['MT_CLIP', 'itemup'],
    ['MT_MISC4', 'itemup'], // a key
    ['MT_MISC12', 'getpow'], // a soulsphere
    ['MT_MEGA', 'getpow'],
    ['MT_INS', 'getpow'],
    ['MT_SHOTGUN', 'wpnup'],
  ])('%s: %s, in your head', (name, sfx) => {
    const w = world();
    const player = playerAt(w.level, 64, 64);
    w.sounds.length = 0;
    touchSpecialThing(w, spawn(w, name), player.mo);
    expect(w.sounds).toEqual([{ sfx, origin: null }]);
  });

  it('nothing for one left on the floor', () => {
    const w = world();
    const player = playerAt(w.level, 64, 64); // in full health
    touchSpecialThing(w, spawn(w, 'MT_MISC10'), player.mo);
    expect(w.sounds).toEqual([]);
  });
});
