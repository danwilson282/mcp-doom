import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../test/helpers/describeIfWad';
import type { MapSpec } from '../../test/helpers/mapBuilder';
import { specRun } from '../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { BT_ATTACK, BT_USE, emptyTicCmd, sk_hard, sk_medium, stateHash, type TicCmd } from '../core/game';
import { HeadlessGame } from './HeadlessGame';
import { type Loadout, loadoutFor, loadoutLine } from './loadout';
import { Run } from './run';

const cmd = (c: Partial<TicCmd>): TicCmd => ({ ...emptyTicCmd(), ...c });
const WAIT = cmd({});
const USE = cmd({ buttons: BT_USE });
const RIGHT = cmd({ sidemove: 50 });

/** The two rooms, starting in the west one, with no step between: on its edge, the floor's damage would miss. */
const rooms = (west: number, line: number): MapSpec => ({
  ...TWO_ROOM_MAP,
  sectors: [{ ...TWO_ROOM_MAP.sectors[0], special: west }, { ...TWO_ROOM_MAP.sectors[1], floor: 0 }],
  linedefs: TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, special: line } : l)),
});
const EXIT_LINE = rooms(0, 52);
/** 20 damage every 32 tics. */
const DEADLY = rooms(16, 0);
/** Both: the exit is across a floor that kills. */
const DEADLY_EXIT = rooms(16, 52);

const KIT: Loadout = { ...loadoutFor('MAP04', sk_medium), armor: { type: 0, points: 0 } };

const play = (spec: MapSpec): Run => specRun(spec, KIT);

/** Plays until the attempt ends, and says how many tics that took. */
function until(run: Run, c: TicCmd, limit = 5000): number {
  let tics = 0;
  while (run.state === 'playing' && tics < limit) {
    run.tick(c);
    tics++;
  }
  return tics;
}

describe('Run', () => {
  it('starts playing its first attempt', () => {
    const run = play(EXIT_LINE);
    expect(run.state).toBe('playing');
    expect(run.attempts).toEqual([{ number: 1, tics: 0, state: 'playing' }]);
  });

  it('stops as completed on the tic the exit is used, before the game moves on', () => {
    const run = play(EXIT_LINE);
    const tics = until(run, RIGHT);
    expect(run.state).toBe('completed');
    expect(run.attempts).toEqual([{ number: 1, tics, state: 'completed' }]);
    expect(run.game.map).toBe('MAP01');
    expect(run.game.gamestate).toBe('level');
    expect(run.game.player!.health).toBe(100);
  });

  it('stops as died on the tic health reaches 0', () => {
    const run = play(DEADLY);
    const tics = until(run, WAIT);
    expect(run.state).toBe('died');
    expect(run.game.player!.health).toBe(0);
    expect(tics).toBe(4 * 32 + 1); // hurt on tics 1, 33, 65, 97 and 129
  });

  it('a dead player can’t bring themselves back: the original restarts the level when they press use', () => {
    const run = play(DEADLY);
    until(run, USE);
    const hash = stateHash(run.game);
    expect(() => run.tick(USE)).toThrow(/died/);
    expect(stateHash(run.game)).toBe(hash);
    expect(run.attempts).toHaveLength(1);
  });

  it('dying on the very tic of the exit is finishing, as it is in the original', () => {
    const crossing = until(play(EXIT_LINE), RIGHT); // how many tics it takes to get there
    const run = play(DEADLY_EXIT);
    const { player } = run.game;
    player!.health = player!.mo.health = 40; // the second bite, on tic 33, kills
    for (let i = crossing; i < 33; i++) run.tick(WAIT);
    expect(run.state).toBe('playing');
    until(run, RIGHT);
    expect(run.attempts).toEqual([{ number: 1, tics: 33, state: 'completed' }]);
    expect(run.game.player!.health).toBe(0);
  });

  it('a restart is a new attempt from the same start: loadout, level, random numbers', () => {
    const run = play(DEADLY);
    const start = stateHash(run.game);
    const { ammo } = run.game.player!;
    ammo[0] = 1;
    const tics = until(run, WAIT);
    const end = stateHash(run.game);
    run.restart();
    expect(run.state).toBe('playing');
    expect(stateHash(run.game)).toBe(start);
    expect(run.game.player!.ammo).toEqual([...KIT.ammo]);
    expect(until(run, WAIT)).toBe(tics);
    expect(stateHash(run.game)).not.toBe(end); // the first time, somebody had taken the bullets
    expect(run.attempts).toEqual([
      { number: 1, tics, state: 'died' },
      { number: 2, tics, state: 'died' },
    ]);
  });

  it('one that’s abandoned is over, there and then, and can be restarted', () => {
    const run = play(EXIT_LINE);
    run.tick(WAIT);
    run.abandon();
    expect(run.attempts).toEqual([{ number: 1, tics: 1, state: 'abandoned' }]);
    expect(() => run.tick(WAIT)).toThrow(/abandoned/);
    expect(() => run.abandon()).toThrow(/abandoned/);
    run.restart();
    expect(run.attempts).toEqual([{ number: 1, tics: 1, state: 'abandoned' }, { number: 2, tics: 0, state: 'playing' }]);
    until(run, RIGHT);
    expect(() => run.abandon()).toThrow(/completed/); // too late
  });

  it('only a death can be restarted: not a life still going, not a finished run', () => {
    const run = play(EXIT_LINE);
    expect(() => run.restart()).toThrow(/playing/);
    until(run, RIGHT);
    expect(() => run.restart()).toThrow(/completed/);
    expect(() => run.tick(WAIT)).toThrow(/completed/);
  });
});

describeIfWad('freedoom2.wad', 'a run on MAP10', (wadPath) => {
  it('dies, restarts and dies again', () => {
    const loadout = loadoutFor('MAP10', sk_hard);
    const run = new Run(new HeadlessGame({ wad: new Uint8Array(readFileSync(wadPath)).buffer, map: 'MAP10', skill: sk_hard, loadout }));
    const lines = [`MAP10, skill 4: ${loadoutLine(loadout)}`];
    const report = (): void => {
      const { number, tics, state } = run.attempts.at(-1)!;
      const { health, ammo } = run.game.player!;
      lines.push(`attempt ${number}  ${state.padEnd(9)} tic ${String(tics).padStart(4)}  health ${health}  shells ${ammo[1]}`);
    };
    for (const script of [cmd({ forwardmove: 50 }), cmd({ forwardmove: 50, buttons: BT_ATTACK })]) {
      if (run.state === 'died') run.restart();
      report();
      until(run, script, 35 * 60);
      report();
      expect(run.state).toBe('died');
    }
    console.log(lines.join('\n'));
    expect(run.attempts).toHaveLength(2);
    expect(run.attempts[0]!.tics).not.toBe(run.attempts[1]!.tics);
  });
});
