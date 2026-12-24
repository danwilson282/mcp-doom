import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { HeadlessGame, type Snapshot } from '../../../agent/HeadlessGame';
import type { HostMessage } from '../../../agent/host';
import { emptyTicCmd, sk_hard } from '../../../core/game';
import { openHost } from '../../mcp/server';
import { MemoryRunStore } from '../../../agent/runStore';
import { type CopyGame, LiveView, tempo } from './live';

const START: Snapshot = { map: 'MAP01', skill: 2, nomonsters: false, loadout: null, cmds: [], hash: 0 };
const attempt = (number: number, start = START): HostMessage => ({ type: 'attempt', start, attempts: [{ number, tics: start.cmds.length, state: 'playing' }] });
const turn = (tics: number, hash: number, state: 'playing' | 'died' = 'playing'): HostMessage => ({
  type: 'turn',
  slip: `wait ${tics}`,
  result: { tics, asked: tics, stopped: 'done' },
  cmds: Array.from({ length: tics }, emptyTicCmd),
  hash,
  attempts: [{ number: 1, tics, state }],
});

/** Counts tics; its "hash" is the count. */
function counter(): CopyGame & { tics: number } {
  return {
    tics: 0,
    tick() {
      this.tics++;
    },
    hash() {
      return this.tics;
    },
  };
}
function view(): { live: LiveView<ReturnType<typeof counter>>; run: (n: number) => void } {
  const live = new LiveView(({ cmds }) => Object.assign(counter(), { tics: cmds.length }));
  return {
    live,
    run: (n) => {
      for (let i = 0; i < n; i++) live.tick();
    },
  };
}

describe('LiveView', () => {
  it('plays a turn a tic at a time, and only then says how it ended', () => {
    const { live, run } = view();
    expect(live.state).toBe('choosing');
    live.receive(attempt(1));
    expect(live.state).toBe('playing');
    live.receive(turn(5, 5, 'died'));
    expect(live.backlog).toBe(5);
    run(4);
    expect(live).toMatchObject({ state: 'playing', turn: null, backlog: 1 });
    run(1);
    expect(live).toMatchObject({ state: 'died', turn: { slip: 'wait 5' }, backlog: 0, problem: null });
    run(3); // nothing more to play: it stands still
    expect(live.game!.tics).toBe(5);
  });

  it('the next attempt waits until this one has been shown', () => {
    const { live, run } = view();
    live.receive(attempt(1));
    live.receive(turn(5, 5, 'died'));
    live.receive(attempt(2));
    run(4);
    expect(live.attempts).toHaveLength(1);
    expect(live.attempts[0]!.number).toBe(1);
    run(1);
    expect(live).toMatchObject({ state: 'playing', attempts: [{ number: 2 }] });
    expect(live.game!.tics).toBe(0);
  });

  it('opened late, it starts from where the attempt stands', () => {
    const { live } = view();
    live.receive(attempt(1, { ...START, cmds: Array.from({ length: 99 }, emptyTicCmd) }));
    expect(live.game!.tics).toBe(99);
    expect(live.backlog).toBe(0);
  });

  it('says so if its game and the agent’s part ways, until the next attempt', () => {
    const { live, run } = view();
    live.receive(attempt(1));
    live.receive(turn(5, 1234));
    run(5);
    expect(live.problem).toMatch(/different/);
    live.receive(attempt(2));
    expect(live.problem).toBeNull();
  });

  it('a start that can’t be played is a problem, not a crash', () => {
    const live = new LiveView(() => {
      throw new Error('no such map');
    });
    live.receive(attempt(1));
    expect(live.problem).toBe('no such map');
    live.receive(turn(5, 5)); // nothing to play it on
    expect(live.backlog).toBe(0);
  });

  it('forgets everything when the server is a new one', () => {
    const { live } = view();
    live.receive(attempt(1));
    live.receive(turn(5, 5));
    live.reset();
    expect(live).toMatchObject({ state: 'choosing', game: null, backlog: 0, attempts: [] });
  });
});

it('tempo: normal speed, faster the further behind', () => {
  expect([0, 70, 104, 105, 210, 1050].map(tempo)).toEqual([1, 1, 1, 2, 3, 11]);
});

describeIfWad('freedoom2.wad', 'a real game, seen twice', (path) => {
  const wad = new Uint8Array(readFileSync(path)).buffer;
  /** As the page does it: one game, sent back to each start. */
  function copy(): LiveView<HeadlessGame> {
    let game: HeadlessGame | null = null;
    return new LiveView((start) => {
      game ??= new HeadlessGame({ wad, map: start.map, skill: start.skill, loadout: start.loadout });
      game.restore(start);
      return game;
    });
  }

  it('the page’s sim is the server’s after every turn, from the start or opened half way', async () => {
    const host = openHost({ wad, store: new MemoryRunStore() });
    const early = copy();
    const late = copy();
    // Through JSON, as it will be.
    const wire = (live: LiveView<HeadlessGame>) => (message: HostMessage) => live.receive(JSON.parse(JSON.stringify(message)) as HostMessage);
    host.watch(wire(early));
    await host.start('MAP10', sk_hard);
    for (let i = 0; i < 24 && host.state === 'playing'; i++) {
      await host.play(['forward 30', 'left 40 + fire', 'forward 20 + right 15'][i % 3]!);
      if (i === 12) host.watch(wire(late));
      for (const live of i >= 12 ? [early, late] : [early]) {
        while (live.backlog) live.tick();
        expect(live.problem).toBeNull();
        expect(live.attempts).toEqual(host.table!.run.attempts);
        expect(live.game!.hash()).toBe(host.table!.snapshot().hash);
        expect(live.game!.screenHash()).toBe(early.game!.screenHash());
      }
    }
  });
});
