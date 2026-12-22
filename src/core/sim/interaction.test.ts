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
import { damageMobj } from './interaction';
import type { Mobj } from './Mobj';
import { MF_CORPSE, MF_DROPOFF, MF_DROPPED, MF_FLOAT, MF_JUSTHIT, MF_NOGRAVITY, MF_SHOOTABLE } from './mobjFlags';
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
