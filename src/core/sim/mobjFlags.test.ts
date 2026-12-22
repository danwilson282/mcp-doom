import { describe, expect, it } from '@jest/globals';
import * as flags from './mobjFlags';

describe('mobj flags (p_mobj.h)', () => {
  it('keeps vanilla’s bit values', () => {
    expect({ ...flags }).toEqual({
      MF_SPECIAL: 0x1,
      MF_SOLID: 0x2,
      MF_SHOOTABLE: 0x4,
      MF_NOSECTOR: 0x8,
      MF_NOBLOCKMAP: 0x10,
      MF_AMBUSH: 0x20,
      MF_JUSTATTACKED: 0x40,
      MF_JUSTHIT: 0x80,
      MF_SPAWNCEILING: 0x100,
      MF_NOGRAVITY: 0x200,
      MF_DROPOFF: 0x400,
      MF_PICKUP: 0x800,
      MF_NOCLIP: 0x1000,
      MF_FLOAT: 0x4000,
      MF_MISSILE: 0x10000,
      MF_DROPPED: 0x20000,
      MF_SHADOW: 0x40000,
      MF_NOBLOOD: 0x80000,
      MF_CORPSE: 0x100000,
      MF_INFLOAT: 0x200000,
      MF_COUNTKILL: 0x400000,
      MF_COUNTITEM: 0x800000,
      MF_SKULLFLY: 0x1000000,
      MF_NOTDMATCH: 0x2000000,
    });
  });
});
