import { describe, expect, it } from '@jest/globals';
import { demoLump } from '../test/helpers/demoBuilder';
import { mapLumps } from '../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../test/helpers/twoRoomMap';
import { buildWad } from '../test/helpers/wadBuilder';
import { Wad } from '../src/core/wad';
import { demoTrace, parseArgs } from './demo-trace';

const cmds = Array.from({ length: 80 }, () => [50, 0, 0, 0]);
const wad = Wad.fromBuffer(buildWad([...mapLumps('MAP01', TWO_ROOM_MAP), { name: 'DEMO1', data: demoLump(cmds) }]));

describe('demoTrace', () => {
  it('a line a second, and always the last tic', () => {
    const lines = demoTrace(wad, 'demo1', { every: 35, state: null }).split('\n');
    expect(lines[0]).toBe('DEMO1: MAP01, skill 3, 80 tics (2 s)');
    expect(lines[1]).toMatch(/tic +x +y +angle +health +kills +rng +hash/);
    expect(lines.slice(2).map((line) => line.trim().split(/ +/)[0])).toEqual(['0', '35', '70', '79']);
    expect(lines[2]).toMatch(/^ +0 +64\.0 +65\.6 +90 +100 +0 +\d+ +[0-9a-f]{8}$/);
  });

  it('--state: everything there is after one tic, for diff', () => {
    const text = demoTrace(wad, 'DEMO1', { every: 35, state: 10 });
    expect(text).toMatch(/^rng \d+ leveltime 11\n/);
    expect(text).toMatch(/^\d+ MT_PLAYER x=\d+ y=\d+/m);
    expect(text).toMatch(/^sector 0 floor=/m);
    expect(() => demoTrace(wad, 'DEMO1', { every: 35, state: 80 })).toThrow(/80 tics/);
  });
});

describe('parseArgs', () => {
  it('a WAD, a demo and the two options', () => {
    expect(parseArgs(['a.wad'])).toEqual({ file: 'a.wad', name: 'DEMO1', every: 35, state: null });
    expect(parseArgs(['a.wad', 'DEMO3', '--every', '1', '--state', '400'])).toEqual({ file: 'a.wad', name: 'DEMO3', every: 1, state: 400 });
  });
  it('is an error for a bad number, an unknown option or no WAD', () => {
    expect(() => parseArgs(['a.wad', '--every', '0'])).toThrow(/--every/);
    expect(() => parseArgs(['a.wad', '--state'])).toThrow(/--state/);
    expect(() => parseArgs(['a.wad', '--what'])).toThrow(/--what/);
    expect(() => parseArgs([])).toThrow(/usage/);
  });
});
