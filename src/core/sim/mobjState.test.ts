import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { loadLevel } from '../map/Level';
import { FRACUNIT } from '../math/fixed';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { actions } from './actions';
import { infoForDoomednum, mobjinfo, mobjType, S_NULL, sprnames, stateNum, states } from './info';
import type { Mobj } from './Mobj';
import { setMobjState } from './mobjState';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';

const F = FRACUNIT;

/** The two-room fixture, with nothing in it yet. */
const emptyWorld = (): World => newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01'), sk_medium, new Random());

/** A thing of editor type `doomednum` in the west room, in the thinker list and its sector's thing list. */
function spawnAt(world: World, doomednum: number): Mobj {
  return spawnMobj(world, 64 * F, 64 * F, ONFLOORZ, infoForDoomednum(doomednum)!);
}

/** "TROO B" for a state's picture, with "*" if it is full bright. */
const picture = (mo: Mobj): string => `${sprnames[mo.sprite]} ${String.fromCharCode(65 + (mo.frame & 0x7fff))}${mo.frame & 0x8000 ? '*' : ''}`;

afterEach(() => {
  jest.restoreAllMocks();
});

describe('setMobjState (P_SetMobjState)', () => {
  it("puts the thing in the state: the state's number, tics and picture", () => {
    const mo = spawnAt(emptyWorld(), 3001); // an imp, standing
    // Its flinch: a state with no action (its walk's A_Chase would send it straight back to standing, with no one to chase).
    expect(setMobjState(mo, stateNum('S_TROO_PAIN'))).toBe(true);
    expect([mo.state, mo.tics, picture(mo)]).toEqual([stateNum('S_TROO_PAIN'), 2, 'TROO H']);
  });

  it("runs the state's action once, with the thing", () => {
    const look = jest.spyOn(actions, 'A_Look');
    const mo = spawnAt(emptyWorld(), 3001);
    setMobjState(mo, stateNum('S_TROO_STND2'));
    expect(look).toHaveBeenCalledTimes(1);
    expect(look).toHaveBeenCalledWith(mo);
  });

  it('carries on through zero-tic states in the same call, running each one’s action in order', () => {
    // A revenant's punch: S_SKEL_FIST1 (0 tics, A_FaceTarget) → S_SKEL_FIST2 (6 tics, A_SkelWhoosh).
    const calls: string[] = [];
    jest.spyOn(actions, 'A_FaceTarget').mockImplementation(() => calls.push('A_FaceTarget'));
    jest.spyOn(actions, 'A_SkelWhoosh').mockImplementation(() => calls.push('A_SkelWhoosh'));
    const mo = spawnAt(emptyWorld(), 66);
    expect(setMobjState(mo, stateNum('S_SKEL_FIST1'))).toBe(true);
    expect([states[mo.state]!.name, mo.tics]).toEqual(['S_SKEL_FIST2', 6]);
    expect(calls).toEqual(['A_FaceTarget', 'A_SkelWhoosh']);
  });

  it('S_NULL removes the thing: false, out of its sector list, marked for the thinker list to drop', () => {
    const world = emptyWorld();
    const mo = spawnAt(world, 2035);
    const sector = mo.subsector.sector;
    expect(setMobjState(mo, S_NULL)).toBe(false);
    expect(sector.thinglist).toBeNull();
    expect(mo.removed).toBe(true);
    world.thinkers.run();
    expect([...world.thinkers]).toEqual([]);
  });
});

describe('the state machine, a tic at a time (P_MobjThinker)', () => {
  it('prints an imp and a red torch over 24 tics: the imp swaps every 10, the torch every 4', () => {
    const world = emptyWorld();
    const imp = spawnAt(world, 3001);
    const torch = spawnAt(world, 46);
    const rows: string[] = [];
    const seen = { imp: new Set<string>(), torch: new Set<string>() };
    for (let tic = 0; tic <= 24; tic++) {
      if (tic > 0) world.thinkers.run();
      rows.push(
        `${String(tic).padStart(3)}  ${states[imp.state]!.name.padEnd(13)} ${picture(imp).padEnd(7)} ${String(imp.tics).padStart(2)}   ` +
          `${states[torch.state]!.name.padEnd(13)} ${picture(torch).padEnd(7)} ${String(torch.tics).padStart(2)}`,
      );
      seen.imp.add(picture(imp));
      seen.torch.add(picture(torch));
    }
    console.log(['tic  imp (3001)            tics   red torch (46)        tics'].concat(rows).join('\n'));

    // Spawned straight in (no random start: that's spawnMapThing's), so both start at the top.
    expect(rows[0]).toBe('  0  S_TROO_STND   TROO A  10   S_REDTORCH    TRED A*  4');
    expect(rows[10]).toBe(' 10  S_TROO_STND2  TROO B  10   S_REDTORCH3   TRED C*  2');
    expect(rows[16]).toBe(' 16  S_TROO_STND2  TROO B   4   S_REDTORCH    TRED A*  4');
    expect([...seen.imp]).toEqual(['TROO A', 'TROO B']);
    expect([...seen.torch]).toEqual(['TRED A*', 'TRED B*', 'TRED C*', 'TRED D*']);
  });

  it('a thing whose state lasts forever (-1) never moves on', () => {
    const world = emptyWorld();
    const column = spawnAt(world, 33); // a short red column
    for (let tic = 0; tic < 100; tic++) world.thinkers.run();
    expect([states[column.state]!.name, column.tics]).toEqual(['S_SHRTREDCOL', -1]);
  });

  it('a thing whose animation ends in S_NULL is gone after its last tic: a teleport flash lasts 12 × 6 tics', () => {
    const world = emptyWorld();
    const fog = spawnMobj(world, 64 * F, 64 * F, ONFLOORZ, mobjinfo[mobjType('MT_TFOG')]!);
    for (let tic = 0; tic < 71; tic++) world.thinkers.run();
    expect(states[fog.state]!.name).toBe('S_TFOG10');
    world.thinkers.run(); // its last tic: S_TFOG10 → S_NULL
    world.thinkers.run(); // the next run unlinks it
    expect([...world.thinkers]).toEqual([]);
  });
});
