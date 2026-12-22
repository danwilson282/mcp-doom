import { describe, expect, it } from '@jest/globals';
import { doorMap } from '../../../test/helpers/doorMap';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { loadLevel } from '../map/Level';
import { toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { mobjinfo, mobjType, states } from './info';
import { damageMobj, touchSpecialThing } from './interaction';
import type { Mobj } from './Mobj';
import { tryMove } from './map';
import { MF_CORPSE, MF_DROPOFF, MF_DROPPED, MF_FLOAT, MF_JUSTHIT, MF_NOGRAVITY, MF_SHOOTABLE } from './mobjFlags';
import type { Player } from './player';
import { playerAt } from '../../../test/helpers/thingAt';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';

const world = (): World => newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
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
    return { w, player, item, touch: () => touchSpecialThing(item, player.mo) };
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
    touchSpecialThing(spawn(w, 'MT_MISC10'), player.mo); // stimpack: not counted
    expect([player.bonuscount, player.itemcount]).toEqual([6, 0]);
    touchSpecialThing(spawn(w, 'MT_MISC2'), player.mo); // health bonus: MF_COUNTITEM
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

  it('items not built yet (ammo, weapons, keys, power-ups) are left alone; a thing that isn’t an item is an error', () => {
    const { player, item, touch } = pickup('MT_CLIP');
    touch();
    expect([item.removed, player.bonuscount]).toEqual([false, 0]);
    const w = world();
    const p = playerAt(w.level, 64, 64);
    expect(() => touchSpecialThing(spawn(w, 'MT_BARREL'), p.mo)).toThrow('P_SpecialThing: Unknown gettable thing');
  });

  it('a world wires it up: walking onto an item picks it up', () => {
    const w = world();
    const player = playerAt(w.level, 64, 64, { flags: MF_DROPOFF | mobjinfo[mobjType('MT_PLAYER')]!.flags });
    const item = spawnMobj(w, toFixed(100), toFixed(64), ONFLOORZ, mobjinfo[mobjType('MT_MISC3')]!);
    expect(tryMove(w.level, player.mo, toFixed(70), toFixed(64))).toBe(true); // 30 apart: within reach
    expect([item.removed, player.armorpoints]).toEqual([true, 1]);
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
