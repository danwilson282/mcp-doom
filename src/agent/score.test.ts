import { describe, expect, it } from '@jest/globals';
import { specRun } from '../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { emptyTicCmd, sk_baby, sk_hard, sk_medium, sk_nightmare, SKILLS } from '../core/game';
import type { Tally } from '../core/ui';
import { loadoutFor } from './loadout';
import { type Figures, figuresOf, resultRows, resultsOf, scoreOf } from './score';
import { playTurn } from './turn';

const PAR = 60;
/** A run that did everything, at par. */
const PERFECT: Figures = { kills: 10, maxkills: 10, items: 4, maxitems: 4, secrets: 1, maxsecrets: 1, time: PAR * 35, par: PAR, health: 100 };
const run = (over: Partial<Figures>): Figures => ({ ...PERFECT, ...over });
/** `n` times par. */
const pars = (n: number): Partial<Figures> => ({ time: n * PAR * 35 });
/** Where nothing is added or taken away for how hard it is. */
const BASE = { map: 'MAP01', skill: sk_medium } as const;
const mark = (figures: Figures, deaths = 0): number => scoreOf(figures, deaths, BASE).mark;

describe('scoreOf', () => {
  it('the requirements’ worked example: 75, or 64 after a death', () => {
    const example = run({ kills: 8, health: 60, ...pars(2) });
    expect(scoreOf(example, 0, BASE)).toEqual({ mark: 75, kills: 36, time: 24, health: 15, deaths: 0, difficulty: 1, level: 1, total: 75 });
    expect(mark(example, 1)).toBe(64);
  });

  it('from 0 to 100, and never outside', () => {
    expect(mark(PERFECT)).toBe(100);
    expect(mark(run({ time: 1, health: 200, kills: 12 }))).toBe(100); // a monster brought back to life counts again
    expect(mark(run({ kills: 0, health: 0, ...pars(50) }))).toBe(0);
    expect(mark(run({ kills: 0, health: -20, ...pars(6) }))).toBe(0); // dead, but over the line
  });

  it('time: all of it up to par, none from 6 × par, and a straight line between', () => {
    expect([0.5, 1, 2, 3.5, 6, 7].map((n) => scoreOf(run(pars(n)), 0, BASE).time)).toEqual([30, 30, 24, 15, 0, 0]);
  });

  it('a map with no par counts as 3 minutes', () => {
    const time = (seconds: number) => scoreOf(run({ par: null, time: seconds * 35 }), 0, BASE).time;
    expect([time(180), time(360)]).toEqual([30, 24]);
  });

  it('a map with nobody to kill gives those points away: nobody was missed', () => {
    expect(scoreOf(run({ kills: 0, maxkills: 0 }), 0, BASE).kills).toBe(45);
  });

  it('what it rewards: made-up runs, side by side', () => {
    const runs: [string, Figures, number][] = [
      ['kills all, at par, unhurt', PERFECT, 0],
      ['kills all, 3 x par, health 50', run({ health: 50, ...pars(3) }), 0],
      ['the same, after 1 death', run({ health: 50, ...pars(3) }), 1],
      ['the same, after 5 deaths', run({ health: 50, ...pars(3) }), 5],
      ['kills 80%, 3 x par, health 30', run({ kills: 8, health: 30, ...pars(3) }), 0],
      ['runs past them all, at par', run({ kills: 0 }), 0],
      ['kills half, 3 x par, health 50', run({ kills: 5, health: 50, ...pars(3) }), 0],
      ['hides, then walks out', run({ kills: 0, ...pars(6) }), 0],
    ];
    const table = runs.map(([name, figures, deaths]) => {
      const { kills, time, health, mark: all } = scoreOf(figures, deaths, BASE);
      return [name.padEnd(32), ...[kills, time, health, all].map((n) => String(Math.round(n)).padStart(6))].join('');
    });
    expect([`${' '.repeat(33)}kills  time health  mark`, ...table].join('\n')).toBe(
      [
        '                                 kills  time health  mark',
        'kills all, at par, unhurt           45    30    25   100',
        'kills all, 3 x par, health 50       45    18    13    76',
        'the same, after 1 death             45    18    13    64',
        'the same, after 5 deaths            45    18    13    33',
        'kills 80%, 3 x par, health 30       36    18     8    62',
        'runs past them all, at par           0    30    25    55',
        'kills half, 3 x par, health 50      23    18    13    53',
        'hides, then walks out                0     0    25    25',
      ].join('\n'),
    );
  });
});

describe('how hard it was', () => {
  const total = (map: string, skill: (typeof SKILLS)[number], figures = PERFECT): number => scoreOf(figures, 0, { map, skill }).total;

  it('a harder difficulty is worth more, and so is a later level', () => {
    expect(SKILLS.map((skill) => total('MAP01', skill))).toEqual([50, 75, 100, 150, 200]);
    expect(['MAP01', 'MAP10', 'MAP20', 'MAP30'].map((map) => total(map, sk_medium))).toEqual([100, 131, 166, 200]);
    expect(total('MAP30', sk_nightmare)).toBe(400);
  });

  it('an episode is a whole game in eight maps, and a secret level counts as the one it comes back to', () => {
    expect(['E1M1', 'E2M1', 'E1M4', 'E1M8'].map((map) => total(map, sk_medium))).toEqual([100, 100, 141, 197]);
    expect(total('MAP31', sk_medium)).toBe(total('MAP16', sk_medium));
    expect(total('MYMAP', sk_medium)).toBe(100); // no telling, so no bonus
  });

  it('it scales the mark, and leaves it to be seen', () => {
    const example = run({ kills: 8, health: 60, ...pars(2) });
    expect(scoreOf(example, 1, { map: 'MAP10', skill: sk_hard })).toMatchObject({ mark: 64, difficulty: 1.5, total: 125 }); // 63.75 x 1.5 x 1.31, rounded once
  });

  it('playing badly on hard is worth less than playing well on medium', () => {
    expect(total('MAP01', sk_hard, run({ kills: 3, health: 20, ...pars(4) }))).toBeLessThan(total('MAP01', sk_medium, run({ kills: 9, health: 70, ...pars(2) })));
    expect(total('MAP01', sk_baby)).toBeLessThan(total('MAP01', sk_medium, run({ kills: 8, health: 30, ...pars(3) }))); // all of it on the easiest is only half marks
  });
});

/** An agent on the two rooms, with the way between them made an exit, and monsters, a clip and a secret to find. */
const leaver = () =>
  specRun(
    {
      ...TWO_ROOM_MAP,
      sectors: [{ ...TWO_ROOM_MAP.sectors[0]!, special: 9 }, { ...TWO_ROOM_MAP.sectors[1]!, floor: 0 }],
      linedefs: TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, special: 52 } : l)),
      things: [{ x: 64, y: 64, angle: 0, type: 1 }, { x: 64, y: 64, angle: 0, type: 2007 }, { x: 200, y: 100, angle: 0, type: 3001 }],
    },
    loadoutFor('MAP01', sk_medium),
  );

describe('figuresOf', () => {
  it('the same as the level’s own screen shows, before it gets to show them', () => {
    const agent = leaver();
    for (let i = 0; agent.state === 'playing' && i < 10; i++) playTurn(agent, 'forward 30');
    expect(agent.state).toBe('completed');
    const { health, ...figures } = figuresOf(agent.game);
    expect(figures).toMatchObject({ maxkills: 1, items: 0, secrets: 1, maxsecrets: 1, par: 30 });
    expect(health).toBe(agent.game.player!.health);

    let shown: Tally | null = null;
    agent.game.intermission.start = (tally) => void (shown = tally);
    agent.game.tick(emptyTicCmd()); // the game moves on
    expect(shown).toMatchObject(figures);
  });
});

describe('resultsOf', () => {
  it('nothing until the level’s finished', () => {
    expect(resultsOf(leaver(), 5)).toBeNull();
  });

  it('the figures, the score, and what it all took', () => {
    const agent = leaver();
    while (agent.state === 'playing') playTurn(agent, 'forward 30');
    const figures = figuresOf(agent.game);
    const results = resultsOf(agent, 12)!;
    expect(results).toEqual({ map: 'MAP01', skill: sk_medium, figures, score: scoreOf(figures, 0, BASE), attempts: 1, tics: agent.attempts[0]!.tics, calls: 12 });
    expect(JSON.parse(JSON.stringify(results))).toEqual(results);
  });

  it('an attempt the user abandoned costs what a death does: there was as much to learn from it', () => {
    const agent = leaver();
    agent.abandon();
    agent.restart();
    while (agent.state === 'playing') playTurn(agent, 'forward 30');
    expect(resultsOf(agent, 1)!.score).toEqual(scoreOf(figuresOf(agent.game), 1, BASE));
  });

  it('in words, for the agent and the page alike', () => {
    const figures = run({ kills: 8, items: 1, health: 60, ...pars(2) });
    expect(resultRows({ map: 'MAP10', skill: sk_hard, figures, score: scoreOf(figures, 2, { map: 'MAP10', skill: sk_hard }), attempts: 3, tics: 9000, calls: 140 })).toEqual([
      ['kills', '8 of 10', '36 of 45'],
      ['time', '2:00, par 1:00', '24 of 30'],
      ['health', '60', '15 of 25'],
      ['restarts', '2', 'x 0.72'],
      ['difficulty', '4 of 5', 'x 1.50'],
      ['level', 'MAP10', 'x 1.31'],
      ['items', '1 of 4', ''],
      ['secrets', '1 of 1', ''],
      ['attempts', '3', ''],
      ['played', '4:17', ''],
      ['tool calls', '140', ''],
    ]);
    const clean = { ...PERFECT, par: null };
    const rows = resultRows({ map: 'E4M1', skill: sk_medium, figures: clean, score: scoreOf(clean, 0, BASE), attempts: 1, tics: 2100, calls: 9 });
    expect(rows).toContainEqual(['time', '1:00, no par', '30 of 30']);
    expect(rows).toContainEqual(['restarts', '0', '']);
  });
});
