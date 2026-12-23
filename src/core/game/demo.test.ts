import { describe, expect, it } from '@jest/globals';
import { demoLump } from '../../../test/helpers/demoBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { Wad } from '../wad/Wad';
import { loadDemo, parseDemo } from './demo';
import { BT_ATTACK, BT_USE } from './ticcmd';

describe('parseDemo (G_DoPlayDemo, G_ReadDemoTiccmd)', () => {
  it('reads the header', () => {
    const demo = parseDemo(demoLump([], { skill: 3, episode: 2, map: 7, nomonsters: 1, players: [1, 1, 0, 0] }));
    expect(demo).toEqual({ skill: 3, episode: 2, map: 7, deathmatch: false, respawn: false, fast: false, nomonsters: true, consoleplayer: 0, players: [true, true, false, false], cmds: [] });
  });

  it('reads the cmds: moves are signed, and a turn is only its top half', () => {
    const { cmds } = parseDemo(demoLump([[50, -40 & 255, 5, BT_ATTACK], [-25 & 255, 0, 0xfb, BT_USE]]));
    expect(cmds).toEqual([
      { forwardmove: 50, sidemove: -40, angleturn: 1280, buttons: BT_ATTACK },
      { forwardmove: -25, sidemove: 0, angleturn: -1280, buttons: BT_USE }, // VANILLA QUIRK: turns are rounded to 256ths
    ]);
  });

  it('stops at the marker, whatever some recorders put after it', () => {
    const lump = demoLump([[1, 0, 0, 0]]);
    expect(parseDemo(Uint8Array.from([...lump, 67, 77, 68, 76, 73, 78, 69])).cmds).toHaveLength(1);
  });

  it('is an error for another version, or without its end', () => {
    expect(() => parseDemo(demoLump([], { version: 110 }))).toThrow(/version 110/);
    expect(() => parseDemo(demoLump([[1, 2, 3, 4]]).slice(0, -1))).toThrow(/cut short/);
    expect(() => parseDemo(Uint8Array.of(109, 2))).toThrow(/cut short/);
  });
});

describe('loadDemo', () => {
  const load = (header: Parameters<typeof demoLump>[1], cmds: number[][] = []) =>
    loadDemo(Wad.fromBuffer(buildWad([...mapLumps('MAP01', TWO_ROOM_MAP), { name: 'DEMO1', data: demoLump(cmds, header) }])), 'DEMO1');

  it('works out the map’s name from the kind of WAD', () => {
    expect(load({ map: 1 }).mapName).toBe('MAP01');
    const exmy = Wad.fromBuffer(buildWad([...mapLumps('E2M3', TWO_ROOM_MAP), { name: 'DEMO1', data: demoLump([], { episode: 2, map: 3 }) }]));
    expect(loadDemo(exmy, 'DEMO1').mapName).toBe('E2M3');
  });

  it('refuses what we couldn’t play in sync, and says why', () => {
    expect(() => load({ players: [1, 1, 0, 0] })).toThrow(/2 players/);
    expect(() => load({ deathmatch: 1 })).toThrow(/deathmatch/);
    expect(() => load({ fast: 1 })).toThrow(/-fast/);
    expect(() => load({ respawn: 1 })).toThrow(/-respawn/);
    expect(() => load({ map: 9 })).toThrow(/MAP09/);
    expect(() => load({ skill: 5 })).toThrow(/skill 5/);
    expect(() => load({}, [[0, 0, 0, 0x81]])).toThrow(/pauses/);
  });
});
