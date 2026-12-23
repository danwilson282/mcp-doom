import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_hard, sk_nightmare, type Skill } from '../game/skill';
import { loadLevel } from '../map/Level';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { flyingSpeed, stateTics } from './fast';
import { mobjinfo, mobjType, stateNum, states } from './info';
import { spawnMissile } from './missiles';
import { setMobjState } from './mobjState';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';

const world = (skill: Skill): World => newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01'), skill, new Random());
const info = (name: string) => mobjinfo[mobjType(name)]!;

describe('fast monsters (the tables G_InitNew edits)', () => {
  it('nightmare halves the demon’s walk, bite and flinch (S_SARG_RUN1 to S_SARG_PAIN2), and nothing else’s states', () => {
    const night = world(sk_nightmare);
    const changed = states.filter((st, n) => stateTics(night, n) !== st.tics).map((st) => st.name);
    expect([changed[0], changed.at(-1), changed.length]).toEqual(['S_SARG_RUN1', 'S_SARG_PAIN2', 13]);
    expect(stateTics(night, stateNum('S_SARG_ATK1'))).toBe(4);
    const hard = world(sk_hard);
    expect(states.every((st, n) => stateTics(hard, n) === st.tics)).toBe(true);
  });

  it('three missiles fly at 20 instead of 15 or 10: the baron’s, the cacodemon’s and the imp’s', () => {
    const speeds = (w: World) => ['MT_BRUISERSHOT', 'MT_HEADSHOT', 'MT_TROOPSHOT', 'MT_FATSHOT'].map((n) => flyingSpeed(w, info(n)) / FRACUNIT);
    expect(speeds(world(sk_hard))).toEqual([15, 10, 10, 20]);
    expect(speeds(world(sk_nightmare))).toEqual([20, 20, 20, 20]);
  });

  it('two games side by side don’t affect each other: an imp’s fireball and a demon’s step in each', () => {
    const night = world(sk_nightmare);
    const hard = world(sk_hard);
    const step = (w: World): number => {
      const demon = spawnMobj(w, toFixed(64), toFixed(64), ONFLOORZ, info('MT_SERGEANT'));
      setMobjState(demon, stateNum('S_SARG_PAIN')); // no action: just the tics
      return demon.tics;
    };
    const throwAt = (w: World): number => {
      const imp = spawnMobj(w, toFixed(40), toFixed(64), ONFLOORZ, info('MT_TROOP'));
      const target = spawnMobj(w, toFixed(110), toFixed(64), ONFLOORZ, info('MT_PLAYER'));
      return Math.round(spawnMissile(w, imp, target, info('MT_TROOPSHOT')).momx / FRACUNIT);
    };
    expect([throwAt(night), throwAt(hard), step(night), step(hard)]).toEqual([20, 10, 1, 2]);
  });
});
