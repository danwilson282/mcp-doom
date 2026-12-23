import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { loadLevel } from '../map/Level';
import { loadTextures } from '../render';
import { listMaps } from '../wad';
import { Wad } from '../wad/Wad';
import { loadDemo } from './demo';
import type { Game, LevelSource } from './Game';
import { firstDifference, stateHash, type TicTrace, traceDemo } from './trace';

const row = (tic: number, hash: number): TicTrace => ({ tic, state: 'level', map: 'MAP01', x: 0, y: 0, angle: 0, health: 100, kills: 0, rng: 0, hash });

describe('firstDifference', () => {
  it('finds the first tic whose hash differs, or that only one run has', () => {
    const a = [row(0, 1), row(1, 2), row(2, 3)];
    expect(firstDifference(a, a)).toBeNull();
    expect(firstDifference(a, [row(0, 1), row(1, 9), row(2, 8)])).toBe(1);
    expect(firstDifference(a, a.slice(0, 2))).toBe(2);
  });
});

describeIfWad('freedoom2.wad', 'Freedoom 2’s demos', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const textures = loadTextures(wad);
  const levels: LevelSource = { maps: listMaps(wad), load: (map) => loadLevel(wad, map), textureheight: (name) => textures.heightOf(name) };
  /** Plays a demo, with something done to the game on the way. */
  function play(name: string, meddle?: (game: Game, tic: number) => void): TicTrace[] {
    const rows: TicTrace[] = [];
    for (const { trace, game } of traceDemo(levels, loadDemo(wad, name))) {
      rows.push(trace);
      meddle?.(game, trace.tic);
    }
    return rows;
  }
  const demo1 = play('DEMO1');

  it('play to the end, the same as ever: each stops a second or two after its player dies (printed)', () => {
    const summary = [['DEMO1', demo1] as const, ['DEMO3', play('DEMO3')] as const].map(([name, rows]) => {
      const { map, kills, health, rng, hash } = rows.at(-1)!;
      return `${name} ${map}: ${rows.length} tics, died at ${rows.findIndex((r) => r.health <= 0)}, ${kills} kills, health ${health}, rng ${rng}, hash ${hash.toString(16)}`;
    });
    console.log(summary.join('\n'));
    expect(summary.map((s) => s.replace(/, hash.*/, ''))).toEqual([
      'DEMO1 MAP03: 2664 tics, died at 2601, 33 kills, health 0, rng 51',
      'DEMO3 MAP22: 2743 tics, died at 2608, 28 kills, health 0, rng 195',
    ]);
  });

  it('the same demo twice is the same game, tic for tic', () => {
    expect(firstDifference(demo1, play('DEMO1'))).toBeNull();
  });

  it('one dice roll too many, and the run falls apart (printed)', () => {
    const other = play('DEMO1', (game, tic) => {
      if (tic === 400) game.rng.pRandom();
    });
    const show = (r: TicTrace): string => `${(r.x / 65536).toFixed(0)},${(r.y / 65536).toFixed(0)}`.padEnd(11) + `health ${String(r.health).padStart(3)}  kills ${r.kills}`;
    const at = [400, 401, 500, 1000, 2000, 2663];
    console.log(at.map((t) => `${String(t).padStart(4)}  ${show(demo1[t]!)}   |  ${show(other[t]!)}`).join('\n'));
    expect(firstDifference(demo1, other)).toBe(401);
    expect(other.at(-1)!.kills).not.toBe(demo1.at(-1)!.kills);
  });

  it('the hash notices a thing moved by the smallest amount there is', () => {
    for (const { game } of traceDemo(levels, loadDemo(wad, 'DEMO1'))) {
      const before = stateHash(game);
      expect(stateHash(game)).toBe(before);
      game.player!.mo.x += 1;
      expect(stateHash(game)).not.toBe(before);
      break;
    }
  });
});
