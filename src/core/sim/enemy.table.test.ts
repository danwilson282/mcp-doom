import { describe, expect, it } from '@jest/globals';
import { corridor } from '../../../test/helpers/rowMap';
import { playerAt } from '../../../test/helpers/thingAt';
import { sk_medium } from '../game/skill';
import { ANG180 } from '../math/angle';
import { toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { noiseAlert } from './enemy';
import { MT_PLAYER, mobjinfo, mobjType, states } from './info';
import type { Mobj } from './Mobj';
import { newWorld, ONFLOORZ, spawnMobj } from './spawn';

/**
 * Lesson 45's printed outcome: a zombie asleep at the west end of a
 * corridor of four rooms (x 0–256, y 0–128) hears the player fire at the
 * east end, wakes on its next look frame, and walks round a barrel in its
 * way. One row for every tic the zombie turned, stepped or changed its mind.
 */

const DIRS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE', '-'];

const units = (v: number): string => (v / 65536).toFixed(1).padStart(6);

function chase(tics: number): { rows: string[]; zombie: Mobj; target: Mobj } {
  const world = newWorld(corridor([{}, {}, {}, {}]), sk_medium, new Random());
  const p = playerAt(world.level, 224, 64, { flags: mobjinfo[MT_PLAYER]!.flags, ceiling: 128, angle: ANG180 });
  world.players[0] = p;
  spawnMobj(world, toFixed(96), toFixed(64), ONFLOORZ, mobjinfo[mobjType('MT_BARREL')]!);
  const zombie = spawnMobj(world, toFixed(32), toFixed(64), ONFLOORZ, mobjinfo[mobjType('MT_POSSESSED')]!);
  zombie.angle = ANG180; // facing the west wall: it can't see the player, only hear them

  noiseAlert(world.level, p.mo, p.mo); // the shot

  const rows: string[] = [];
  let last = '';
  for (let tic = 1; tic <= tics; tic++) {
    world.thinkers.run();
    const now = `${states[zombie.state]!.name.padEnd(12)} ${DIRS[zombie.movedir]!.padEnd(2)} ${units(zombie.x)} ${units(zombie.y)}  ${String(zombie.movecount).padStart(3)} ${String((zombie.angle / 0x20000000) * 45).padStart(4)}°`;
    if (now.slice(13) !== last) rows.push(`${String(tic).padStart(3)}  ${now}`);
    last = now.slice(13);
  }
  return { rows, zombie, target: p.mo };
}

describe('a zombie hears a shot and chases (observable outcome)', () => {
  it('prints its walk: woken by the noise, round the barrel, up to the player', () => {
    const { rows, zombie, target } = chase(120);
    console.log(['tic  state        dir      x      y  movecount facing'].concat(rows).join('\n'));

    // Row 0 is where it starts. Woken on its first look frame (S_POSS_STND
    // lasts 10 tics), not before, and the walk's A_Chase steps at once.
    expect(rows[0]).toMatch(/^ {2}1 {2}S_POSS_STND/);
    expect(rows[1]).toMatch(/^ 10 {2}S_POSS_RUN1/);
    // The barrel (radius 10, at y = 64) is in the way: it leaves the corridor's middle line to get past.
    const ys = rows.map((r) => Number(r.slice(27, 33)));
    expect(ys.some((y) => Math.abs(y - 64) >= 20)).toBe(true);
    // And ends up close to the player, east of the barrel.
    expect(zombie.x).toBeGreaterThan(toFixed(96));
    expect(Math.abs(zombie.x - target.x)).toBeLessThan(toFixed(80));
    // The whole walk, pinned: any change to the AI or to the rolls shows here.
    expect(rows).toEqual([
      '  1  S_POSS_STND  E    32.0   64.0    0  180°',
      ' 10  S_POSS_RUN1  E    40.0   64.0    1  225°',
      ' 14  S_POSS_RUN2  E    48.0   64.0    0  270°',
      ' 18  S_POSS_RUN3  E    56.0   64.0    8  315°',
      ' 22  S_POSS_RUN4  E    64.0   64.0    7    0°',
      ' 26  S_POSS_RUN5  S    64.0   56.0   10    0°',
      ' 30  S_POSS_RUN6  S    64.0   48.0    9  315°',
      ' 34  S_POSS_RUN7  S    64.0   40.0    8  270°',
      ' 38  S_POSS_RUN8  S    64.0   32.0    7  270°',
      ' 42  S_POSS_RUN1  S    64.0   24.0    6  270°',
      ' 46  S_POSS_RUN2  NE   69.7   29.7   10  270°',
      ' 50  S_POSS_RUN3  E    77.7   29.7    0  315°',
      ' 54  S_POSS_RUN4  E    85.7   29.7   13    0°',
      ' 58  S_POSS_RUN5  E    93.7   29.7   12    0°',
      ' 62  S_POSS_RUN6  E   101.7   29.7   11    0°',
      ' 66  S_POSS_RUN7  E   109.7   29.7   10    0°',
      ' 70  S_POSS_RUN8  E   117.7   29.7    9    0°',
      ' 74  S_POSS_RUN1  E   125.7   29.7    8    0°',
      ' 78  S_POSS_RUN2  E   133.7   29.7    7    0°',
      ' 82  S_POSS_RUN3  E   141.7   29.7    6    0°',
      ' 86  S_POSS_RUN4  E   149.7   29.7    5    0°',
      ' 90  S_POSS_RUN5  E   157.7   29.7    4    0°',
      ' 94  S_POSS_RUN6  E   165.7   29.7    3    0°',
      ' 98  S_POSS_RUN7  E   173.7   29.7    2    0°',
      '102  S_POSS_RUN8  E   181.7   29.7    1    0°',
      '106  S_POSS_RUN1  NE  187.5   35.5   12    0°',
      '110  S_POSS_RUN2  N   187.5   43.5   12   45°',
      '114  S_POSS_RUN3  N   187.5   51.5   11   90°',
      '118  S_POSS_RUN4  N   187.5   59.5   10   90°',
    ]);
  });
});
