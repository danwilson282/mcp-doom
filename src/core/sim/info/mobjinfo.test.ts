import { describe, expect, it } from '@jest/globals';
import { FRACUNIT } from '../../math/fixed';
import { MF_COUNTKILL, MF_DROPOFF, MF_MISSILE, MF_NOBLOOD, MF_NOTDMATCH, MF_PICKUP, MF_SHOOTABLE, MF_SOLID } from '../mobjFlags';
import { infoForDoomednum, MT_PLAYER, mobjinfo, mobjType, NUMMOBJTYPES } from './mobjinfo';
import { NUMSTATES, S_NULL, S_PLAY, S_PLAY_RUN1, stateNum } from './states';

const F = FRACUNIT;
const STATE_FIELDS = ['spawnstate', 'seestate', 'painstate', 'meleestate', 'missilestate', 'deathstate', 'xdeathstate', 'raisestate'] as const;

describe('mobjinfo: the thing types of info.c', () => {
  it('has NUMMOBJTYPES (137) types, numbered as mobjtype_t (info.h) numbers them', () => {
    expect(mobjinfo).toHaveLength(NUMMOBJTYPES);
    expect(NUMMOBJTYPES).toBe(137);
    expect(MT_PLAYER).toBe(0);
    expect(mobjType('MT_TROOP')).toBe(11);
    expect(mobjType('MT_MISC86')).toBe(NUMMOBJTYPES - 1);
    mobjinfo.forEach((info, n) => expect(info.type).toBe(n));
    expect(() => mobjType('MT_NOPE')).toThrow(/MT_NOPE/);
  });

  it('every state it names is a real state', () => {
    for (const info of mobjinfo) {
      for (const field of STATE_FIELDS) {
        expect(info[field]).toBeGreaterThanOrEqual(0);
        expect(info[field]).toBeLessThan(NUMSTATES);
      }
    }
  });

  it('the player: no editor number, spawns in S_PLAY, runs in S_PLAY_RUN1, 16 × 56, 100 health', () => {
    expect(mobjinfo[MT_PLAYER]).toMatchObject({
      name: 'MT_PLAYER',
      doomednum: -1,
      spawnstate: S_PLAY,
      seestate: S_PLAY_RUN1,
      spawnhealth: 100,
      painsound: 'plpain',
      meleestate: S_NULL,
      radius: 16 * F,
      height: 56 * F,
      flags: MF_SOLID | MF_SHOOTABLE | MF_DROPOFF | MF_PICKUP | MF_NOTDMATCH,
    });
  });

  it('an imp (3001) is found by its editor number', () => {
    expect(infoForDoomednum(3001)).toMatchObject({
      name: 'MT_TROOP',
      spawnstate: stateNum('S_TROO_STND'),
      seestate: stateNum('S_TROO_RUN1'),
      seesound: 'bgsit1',
      spawnhealth: 60,
      speed: 8,
      painchance: 200,
      radius: 20 * F,
      height: 56 * F,
      flags: MF_SOLID | MF_SHOOTABLE | MF_COUNTKILL,
    });
    expect(infoForDoomednum(1)).toBeUndefined(); // player starts are not types
  });

  it("a zombieman's meleestate is written 0 in info.c: that's S_NULL", () => {
    expect(mobjinfo[mobjType('MT_POSSESSED')]!.meleestate).toBe(S_NULL);
  });

  it('a rocket has no editor number and its speed is fixed point; a barrel bleeds no blood', () => {
    expect(mobjinfo[mobjType('MT_ROCKET')]).toMatchObject({ doomednum: -1, speed: 20 * F, damage: 20 });
    expect(mobjinfo[mobjType('MT_ROCKET')]!.flags & MF_MISSILE).toBeTruthy();
    expect(infoForDoomednum(2035)).toMatchObject({ name: 'MT_BARREL', spawnhealth: 20, flags: MF_SOLID | MF_SHOOTABLE | MF_NOBLOOD });
  });

  it('118 types can be placed in a map, each editor number once', () => {
    const placeable = mobjinfo.filter((info) => info.doomednum !== -1);
    expect(placeable).toHaveLength(118);
    expect(new Set(placeable.map((info) => info.doomednum)).size).toBe(118);
    for (const info of placeable) expect(infoForDoomednum(info.doomednum)).toBe(info);
  });
});
