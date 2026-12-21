import { describe, expect, it } from '@jest/globals';
import { FF_FULLBRIGHT } from '../render/sprites';
import { infoForDoomednum, sprnames, stateNum, states } from './info';
import { Mobj } from './Mobj';
import { Thinker } from './thinkers';

describe('Mobj (mobj_t)', () => {
  it("is a thinker that starts with its type's body, unlinked and still", () => {
    const info = infoForDoomednum(3001)!; // an imp
    const mo = new Mobj(info);
    expect(mo).toBeInstanceOf(Thinker);
    expect([mo.radius, mo.height, mo.flags]).toEqual([info.radius, info.height, info.flags]);
    expect([mo.momx, mo.momy, mo.momz, mo.snext, mo.sprev, mo.bnext, mo.bprev, mo.spawnpoint]).toEqual([0, 0, 0, null, null, null, null, null]);
    expect([mo.info, mo.type]).toEqual([info, info.type]);
  });

  it("starts in its type's spawn state, showing that state's picture for that state's tics", () => {
    const mo = new Mobj(infoForDoomednum(3001)!);
    expect(mo.state).toBe(stateNum('S_TROO_STND'));
    expect([mo.tics, mo.sprite, mo.frame]).toEqual([10, sprnames.indexOf('TROO'), 0]);
  });

  it("a corpse is a monster's last death frame, forever: a dead imp (20) is TROO M, -1 tics", () => {
    const mo = new Mobj(infoForDoomednum(20)!);
    expect([states[mo.state]!.name, mo.sprite, mo.frame, mo.tics]).toEqual(['S_TROO_DIE5', sprnames.indexOf('TROO'), 12, -1]);
  });

  it('a floor lamp (2028) glows: its frame carries FF_FULLBRIGHT', () => {
    expect(new Mobj(infoForDoomednum(2028)!).frame).toBe(FF_FULLBRIGHT);
  });

  it('copies the flags, so changing its own (MF_AMBUSH) leaves the type alone', () => {
    const info = infoForDoomednum(3001)!;
    const mo = new Mobj(info);
    mo.flags |= 0x20;
    expect(info.flags & 0x20).toBe(0);
  });
});
