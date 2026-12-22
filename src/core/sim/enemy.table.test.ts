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
 * Lessons 45 and 46a's printed outcome: a zombie asleep at the west end of
 * a corridor of four rooms (x 0–256, y 0–128) hears the player fire at the
 * east end, wakes on its next look frame and walks round a barrel in its
 * way; once it can see the player it stops now and then to shoot. One row
 * for every tic the zombie turned, stepped, changed its mind or hurt the
 * player.
 */

const DIRS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE', '-'];

const units = (v: number): string => (v / 65536).toFixed(1).padStart(6);
const degrees = (angle: number): string => `${Math.round((angle / 2 ** 32) * 360) % 360}°`.padStart(4);

function chase(tics: number): { rows: string[]; zombie: Mobj; target: Mobj; health: number } {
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
    const now = `${states[zombie.state]!.name.padEnd(12)} ${DIRS[zombie.movedir]!.padEnd(2)} ${units(zombie.x)} ${units(zombie.y)}  ${String(zombie.movecount).padStart(3)} ${degrees(zombie.angle)}  ${String(p.health).padStart(3)}`;
    if (now !== last) rows.push(`${String(tic).padStart(3)}  ${now}`);
    last = now;
  }
  return { rows, zombie, target: p.mo, health: p.health };
}

describe('a zombie hears a shot, chases and shoots (observable outcome)', () => {
  it('prints its walk: woken by the noise, round the barrel, then walk, shoot, walk', () => {
    const { rows, health } = chase(140);
    console.log(['tic  state        dir      x      y  movecount facing  player'].concat(rows).join('\n'));

    // Row 0 is where it starts. Woken on its first look frame (S_POSS_STND
    // lasts 10 tics), not before, and the walk's A_Chase steps at once.
    expect(rows[0]).toMatch(/^ {2}1 {2}S_POSS_STND/);
    expect(rows[1]).toMatch(/^ 10 {2}S_POSS_RUN1/);
    // The barrel (radius 10, at y = 64) is in the way: it leaves the corridor's middle line to get past.
    const ys = rows.map((r) => Number(r.slice(27, 33)));
    expect(ys.some((y) => Math.abs(y - 64) >= 20)).toBe(true);
    // It attacks: face (ATK1), fire (ATK2), face (ATK3), and the player is hurt.
    expect(rows.some((r) => r.includes('S_POSS_ATK2'))).toBe(true);
    expect(health).toBeLessThan(100);
    // The whole walk, pinned: any change to the AI or to the rolls shows here.
    expect(rows).toEqual([
      '  1  S_POSS_STND  E    32.0   64.0    0 180°  100',
      ' 10  S_POSS_RUN1  E    40.0   64.0    1 225°  100',
      ' 14  S_POSS_RUN2  E    48.0   64.0    0 270°  100',
      ' 18  S_POSS_RUN3  E    56.0   64.0    8 315°  100',
      ' 22  S_POSS_RUN4  E    64.0   64.0    7   0°  100',
      ' 26  S_POSS_RUN5  S    64.0   56.0   10   0°  100',
      ' 30  S_POSS_RUN6  S    64.0   48.0    9 315°  100',
      ' 34  S_POSS_RUN7  S    64.0   40.0    8 270°  100',
      ' 38  S_POSS_RUN8  S    64.0   32.0    7 270°  100',
      ' 42  S_POSS_RUN1  S    64.0   24.0    6 270°  100',
      ' 46  S_POSS_RUN2  NE   69.7   29.7   10 270°  100',
      ' 50  S_POSS_RUN3  E    77.7   29.7    0 315°  100',
      ' 54  S_POSS_ATK1  E    77.7   29.7    0  13°  100',
      ' 64  S_POSS_ATK2  E    77.7   29.7    0  13°   97',
      ' 72  S_POSS_ATK3  E    77.7   29.7    0  13°   97',
      ' 80  S_POSS_RUN1  E    85.7   29.7    9   0°   97',
      ' 84  S_POSS_RUN2  E    93.7   29.7    8   0°   97',
      ' 88  S_POSS_RUN3  E   101.7   29.7    7   0°   97',
      ' 92  S_POSS_RUN4  E   109.7   29.7    6   0°   97',
      ' 96  S_POSS_RUN5  E   117.7   29.7    5   0°   97',
      '100  S_POSS_RUN6  E   125.7   29.7    4   0°   97',
      '104  S_POSS_RUN7  E   133.7   29.7    3   0°   97',
      '108  S_POSS_RUN8  E   141.7   29.7    2   0°   97',
      '112  S_POSS_RUN1  E   149.7   29.7    1   0°   97',
      '116  S_POSS_RUN2  E   157.7   29.7    0   0°   97',
      '120  S_POSS_ATK1  E   157.7   29.7    0  27°   97',
      '130  S_POSS_ATK2  E   157.7   29.7    0  27°   88',
      '138  S_POSS_ATK3  E   157.7   29.7    0  27°   88',
    ]);
  });
});
