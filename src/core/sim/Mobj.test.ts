import { describe, expect, it } from '@jest/globals';
import { MAP_THING_INFO } from './mapThingInfo';
import { Mobj } from './Mobj';
import { Thinker } from './thinkers';

describe('Mobj (mobj_t)', () => {
  it("is a thinker that starts with its type's body and picture, unlinked and still", () => {
    const info = MAP_THING_INFO.get(3001)!; // an imp
    const mo = new Mobj(info);
    expect(mo).toBeInstanceOf(Thinker);
    expect([mo.radius, mo.height, mo.flags, mo.sprite, mo.frame]).toEqual([info.radius, info.height, info.flags, info.sprite, info.frame]);
    expect([mo.momx, mo.momy, mo.momz, mo.snext, mo.sprev, mo.bnext, mo.bprev, mo.spawnpoint]).toEqual([0, 0, 0, null, null, null, null, null]);
    expect(mo.info).toBe(info);
  });

  it('copies the flags, so changing its own (MF_AMBUSH) leaves the type alone', () => {
    const info = MAP_THING_INFO.get(3001)!;
    const mo = new Mobj(info);
    mo.flags |= 0x20;
    expect(info.flags & 0x20).toBe(0);
  });
});
