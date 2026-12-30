import { describe, expect, it } from '@jest/globals';
import { specRun } from '../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { type Skill, sk_easy, sk_medium, stateHash } from '../core/game';
import { FREEDOOM_LOOKS } from './config/looks';
import type { AgentName } from './agentName';
import { Host, type HostMessage, type Table } from './host';
import { Journal } from './journal';
import { loadoutFor } from './loadout';
import { mapPicture } from './pictures';
import type { Results } from './score';

/** A game on the two rooms. MAP01's floor kills in a few seconds. The way between the rooms is an exit. */
async function open(map: string, skill: Skill): Promise<Table> {
  if (map === 'MAP99') throw new Error('the WAD has no MAP99');
  const loadout = { ...loadoutFor(map, skill), armor: { type: 0, points: 0 } } as const;
  const run = specRun({ ...TWO_ROOM_MAP, sectors: TWO_ROOM_MAP.sectors.map((s) => ({ ...s, special: map === 'MAP01' ? 16 : 0 })), linedefs: TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, special: 52 } : l)), things: [{ x: 64, y: 64, angle: 90, type: 1 }] }, loadout, skill);
  return {
    run,
    journal: new Journal(run, FREEDOOM_LOOKS),
    look: () => 'the view',
    screenshot: () => ({ width: 0, height: 0, pixels: new Uint8Array(), palette: new Uint8Array(768) }),
    mapPicture: () => mapPicture(run.game, new Uint8Array(768)),
    snapshot: () => ({ map, skill, nomonsters: false, loadout, cmds: [], hash: stateHash(run.game) }),
    map,
    skill,
    save: async () => {},
  };
}
function watched(host: Host): HostMessage[] {
  const heard: HostMessage[] = [];
  host.watch((message) => heard.push(message));
  return heard;
}
async function die(host: Host): Promise<void> {
  while (host.state === 'playing') await host.play('wait 70');
}

describe('whose move it is', () => {
  it('the user picks, the agent plays, and after a death the user decides', async () => {
    const host = new Host({ open });
    expect(host.state).toBe('choosing');
    await expect(host.play('wait 5')).rejects.toThrow(/no game/);
    await expect(host.restart()).rejects.toThrow(/only a death/);

    await host.start('MAP01', sk_easy);
    expect(host.state).toBe('playing');
    expect(host.table).toMatchObject({ map: 'MAP01', skill: sk_easy });
    await expect(host.start('MAP02', sk_easy)).rejects.toThrow(/still playing/);
    await expect(host.restart()).rejects.toThrow(/only a death/);

    await die(host);
    expect(host.state).toBe('died');
    await host.restart();
    expect(host.table!.run.attempts).toMatchObject([{ state: 'died' }, { number: 2, tics: 0, state: 'playing' }]);
    await die(host);
    await host.start('MAP02', sk_medium); // or another map altogether
    expect(host.table).toMatchObject({ map: 'MAP02', skill: sk_medium });
  });

  it('the user can abandon an attempt, and then decides as after a death', async () => {
    const saves: string[] = [];
    const host = new Host({ open: async (map, skill) => {
      const table = await open(map, skill);
      return { ...table, save: async () => void saves.push(table.run.state) };
    } });
    await expect(host.abandon()).rejects.toThrow(/no attempt/);
    await host.start('MAP02', sk_easy);
    await host.play('wait 5');
    const heard = watched(host);
    await host.abandon();
    expect(host.state).toBe('abandoned');
    const attempts = [{ number: 1, tics: 5, state: 'abandoned' }];
    expect(heard.at(-1)).toEqual({ type: 'end', attempts, hash: stateHash(host.table!.run.game) });
    expect(host.table!.journal.events.at(-1)).toMatchObject({ kind: 'end', state: 'abandoned', by: null, tic: 5 });
    expect(saves.at(-1)).toBe('abandoned');
    await expect(host.play('wait 5')).rejects.toThrow(/over/);
    await expect(host.abandon()).rejects.toThrow(/no attempt/);
    await host.restart();
    expect(host.table!.run.attempts).toMatchObject([...attempts, { number: 2, state: 'playing' }]);
    await host.abandon();
    await host.start('MAP01', sk_easy); // or another level
    expect(host.state).toBe('playing');
  });

  it('two clicks at once start one game, and a bad map leaves things as they were', async () => {
    const host = new Host({ open });
    const [first, second] = await Promise.allSettled([host.start('MAP01', sk_easy), host.start('MAP02', sk_easy)]);
    expect([first.status, second.status]).toEqual(['fulfilled', 'rejected']);
    expect(host.table!.map).toBe('MAP01');
    const other = new Host({ open });
    await expect(other.start('MAP99', sk_easy)).rejects.toThrow(/no MAP99/);
    expect(other.state).toBe('choosing');
    await other.start('MAP01', sk_easy);
  });
});

describe('watching', () => {
  it('hears each start, and each turn’s inputs, with a hash to check by', async () => {
    const host = new Host({ open });
    const heard = watched(host);
    await host.start('MAP02', sk_medium);
    await host.play('forward 3, wait 2');
    expect(heard).toEqual([
      { type: 'attempt', start: expect.objectContaining({ map: 'MAP02', cmds: [] }), attempts: [{ number: 1, tics: 0, state: 'playing' }] },
      { type: 'turn', slip: 'forward 3, wait 2', result: { tics: 5, asked: 5, stopped: 'done' }, cmds: expect.any(Array), hash: stateHash(host.table!.run.game), attempts: [{ number: 1, tics: 5, state: 'playing' }] },
    ]);
    expect(heard[1]).toMatchObject({ cmds: [{ forwardmove: 50 }, { forwardmove: 50 }, { forwardmove: 50 }, { forwardmove: 0 }, { forwardmove: 0 }] });
  });

  it('only the inputs that ran: a turn can stop early', async () => {
    const host = new Host({ open });
    const heard = watched(host);
    await host.start('MAP01', sk_medium);
    await host.play('wait 70');
    const turn = heard.at(-1)!;
    if (turn.type !== 'turn') throw new Error('not a turn');
    expect(turn.result.stopped).toBe('hurt');
    expect(turn.cmds).toHaveLength(turn.result.tics);
  });

  it('late, starts with the attempt as it stands; before a game, with nothing', async () => {
    const host = new Host({ open });
    expect(watched(host)).toEqual([]);
    await host.start('MAP02', sk_medium);
    await host.play('wait 5');
    expect(watched(host)).toEqual([{ type: 'attempt', start: host.table!.snapshot(), attempts: [{ number: 1, tics: 5, state: 'playing' }] }]);
  });

  it('until it stops', async () => {
    const host = new Host({ open });
    const heard: HostMessage[] = [];
    host.watch((message) => heard.push(message))();
    await host.start('MAP01', sk_medium);
    expect(heard).toEqual([]);
  });
});

describe('comments', () => {
  const comments = (heard: readonly HostMessage[]) => heard.flatMap((m): (string | [number, string])[] => (m.type === 'turn' ? ['turn'] : m.type === 'comment' ? [[m.tic, m.text]] : []));

  it('with a turn, comes before it, at the tic it starts on', async () => {
    const host = new Host({ open });
    const heard = watched(host);
    await host.start('MAP02', sk_medium);
    await host.play('wait 5', { say: 'first' });
    await host.play('wait 5', { say: '  second\nline ', learned: 'a note' });
    await host.play('wait 5', { say: '   ' });
    expect(comments(heard)).toEqual([[0, 'first'], 'turn', [5, 'second line'], 'turn', 'turn']);
  });

  it('with a slip that makes no sense, isn’t said', async () => {
    const host = new Host({ open });
    const heard = watched(host);
    await host.start('MAP02', sk_medium);
    await expect(host.play('jump', { say: 'whee' })).rejects.toThrow(/jump/);
    expect(comments(heard)).toEqual([]);
  });

  it('on its own, at any time there’s a game, even after a death', async () => {
    const host = new Host({ open });
    const heard = watched(host);
    await expect(host.note({ say: 'hello?' })).rejects.toThrow(/no game/);
    await host.start('MAP01', sk_medium);
    await die(host);
    const { tics } = host.table!.run.attempts[0]!;
    await host.note({ say: 'oh no', learned: 'that floor hurts' });
    expect(comments(heard).at(-1)).toEqual([tics, 'oh no']);
    expect(host.table!.journal.events.slice(-2)).toMatchObject([{ kind: 'said', text: 'oh no' }, { kind: 'learned', text: 'that floor hurts' }]);
  });
});

describe('the results', () => {
  it('come with the turn that finishes the level, and to anyone who looks later; a new run starts without', async () => {
    const saved: (Results | null)[] = [];
    const host = new Host({ open: async (map, skill) => ({ ...(await open(map, skill)), save: async (results) => void saved.push(results) }) });
    const heard = watched(host);
    await host.start('MAP01', sk_medium);
    host.called(); // once, in a life that came to nothing: it still counts
    await die(host);
    expect(host.results).toBeNull();
    await host.restart();
    await host.play('right 90');
    for (let i = 0; host.state === 'playing' && i < 10; i++) await host.play('forward 20'); // the way out is on the right
    expect(host.state).toBe('completed');

    const { results } = host;
    expect(results).toMatchObject({ map: 'MAP01', attempts: 2, calls: 1, score: { deaths: 1 }, figures: { health: host.table!.run.game.player!.health } });
    host.called(); // too late to matter
    expect(heard.filter((message) => 'results' in message)).toEqual([heard.at(-1)]);
    expect(heard.at(-1)).toMatchObject({ type: 'turn', results });
    expect(watched(host)).toMatchObject([{ type: 'attempt', results }]);
    expect(saved.at(-1)).toEqual(results);

    await host.start('MAP02', sk_medium);
    expect(host.results).toBeNull();
    expect(heard.at(-1)).not.toHaveProperty('results');
  });
});

describe('waiting for the user', () => {
  it('lasts until they decide, or until `hold` gives up', async () => {
    const patient = new Host({ open, hold: (decided) => decided });
    let waited = false;
    const wait = patient.wait().then(() => (waited = true));
    await Promise.resolve();
    expect(waited).toBe(false);
    await patient.start('MAP01', sk_medium);
    await wait;
    await patient.wait(); // it's the agent's move: no waiting

    await new Host({ open }).wait(); // no `hold`, no waiting
  });
});

describe('who’s playing', () => {
  it('the agent says, the user can put it right, and it’s kept with the run', async () => {
    const saved: AgentName[] = [];
    const host = new Host({ open: async (map, skill) => ({ ...(await open(map, skill)), save: async (_, agent) => void saved.push(agent) }) });
    const heard = watched(host);
    expect(host.agent).toEqual({ model: null, effort: null });
    await host.identify('agent', { model: 'claude-opus-5-6' });
    expect(heard).toEqual([{ type: 'agent', agent: { model: 'Opus 5.6', effort: null } }]);
    await host.start('MAP02', sk_medium); // the next run is the same agent's
    expect(saved).toEqual([{ model: 'Opus 5.6', effort: null }]);

    await host.identify('user', { model: '', effort: 'high' }); // a blank isn't an answer
    expect(host.agent).toEqual({ model: 'Opus 5.6', effort: 'high' });
    expect(saved.at(-1)).toEqual(host.agent);
    await host.identify('user', { model: 'Opus 5.5', effort: 'high' });
    await host.identify('agent', { model: 'claude-opus-5-6', effort: 'low' });
    expect(host.agent).toEqual({ model: 'Opus 5.5', effort: 'high' });
    expect(watched(host)[0]).toEqual({ type: 'agent', agent: host.agent }); // for a page opened late
  });

  it('the user agreeing with the agent doesn’t pin it: the agent may change model', async () => {
    const host = new Host({ open });
    await host.identify('agent', { model: 'opus 5.6' });
    await host.identify('user', { model: 'Opus 5.6', effort: 'high' }); // the page sends both boxes
    await host.identify('agent', { model: 'haiku 5.5' });
    expect(host.agent).toEqual({ model: 'Haiku 5.5', effort: 'high' });
  });

  it('a run that’s over stays with whoever played it: a new name is for the next one', async () => {
    const saved: { run: string; agent: AgentName }[] = [];
    const host = new Host({ open: async (map, skill) => ({ ...(await open(map, skill)), save: async (_, agent) => void saved.push({ run: map, agent }) }) });
    const last = (run: string) => saved.filter((save) => save.run === run).at(-1)?.agent.model;
    await host.identify('agent', { model: 'opus 5.6' });
    await host.start('MAP02', sk_medium);
    await host.play('right 90');
    for (let i = 0; host.state === 'playing' && i < 10; i++) await host.play('forward 20');
    expect(host.state).toBe('completed');

    await host.identify('agent', { model: 'haiku 5.5' });
    await host.note({ say: 'was that me?' });
    await host.identify('user', { model: 'Sonnet 5.6', effort: '' });
    expect(last('MAP02')).toBe('Opus 5.6');
    expect(watched(host)).toMatchObject([{ type: 'agent', agent: { model: 'Sonnet 5.6' } }, { type: 'attempt', player: { model: 'Opus 5.6' } }]);
    await host.identify('user', { model: '', effort: '' });

    await host.start('MAP01', sk_medium);
    expect(last('MAP01')).toBe('Haiku 5.5');
    await die(host);
    await host.identify('agent', { model: 'opus 5.6' });
    expect(last('MAP01')).toBe('Haiku 5.5');
    await host.restart(); // now it's playing this one
    expect(last('MAP01')).toBe('Opus 5.6');
    expect(last('MAP02')).toBe('Opus 5.6');
  });

  it('saying the same again is no news', async () => {
    const host = new Host({ open });
    const heard = watched(host);
    await host.identify('agent', { model: 'opus 5.6' });
    await host.identify('agent', { model: 'claude-opus-5-6' });
    await host.identify('agent', {});
    expect(heard).toHaveLength(1);
  });
});
