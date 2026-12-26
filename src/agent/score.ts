// What a finished run comes to: the figures a player is told at the end of a
// level, a mark out of 100 for how they played, and a score that also counts
// how hard the level was. The original only gives the figures
// (`WI_Start`, wi_stuff.c), and leaves it to the player to decide what
// counts as playing well. The marking scheme is in config/scoring.ts.
import { type Game, parTime, type Skill, TICRATE } from '../core/game';
import type { Tally } from '../core/ui';
import { DEATH_FACTOR, DEFAULT_PAR, DIFFICULTY_FACTORS, FULL_HEALTH, LAST_LEVEL_FACTOR, SLOWEST, WEIGHTS } from './config/scoring';
import { GAME_MAPS, mapDepth } from './loadout';
import type { Run } from './run';

/** Time is in tics, and par in seconds, or null if the map has none. */
export interface Figures extends Pick<Tally, 'kills' | 'maxkills' | 'items' | 'maxitems' | 'secrets' | 'maxsecrets' | 'time' | 'par'> {
  readonly health: number;
}

export interface Score {
  /** The mark, times how hard it was: a whole number, which can pass 100. */
  readonly total: number;
  /** How well they played, whatever they played: out of 100, a whole number. */
  readonly mark: number;
  /** The points each part earned, before the deaths are counted. */
  readonly kills: number;
  readonly time: number;
  readonly health: number;
  /** Attempts before this one: lives lost, or attempts the user abandoned. */
  readonly deaths: number;
  /** What the difficulty and the level multiply the mark by. */
  readonly difficulty: number;
  readonly level: number;
}

/** A finished run. Plain JSON. */
export interface Results {
  readonly map: string;
  readonly skill: Skill;
  /** The winning attempt's. */
  readonly figures: Figures;
  readonly score: Score;
  // What it took, all attempts together. Not part of the score.
  readonly attempts: number;
  readonly tics: number;
  readonly calls: number;
}

/**
 * The level's figures as they stand. Read them as the level ends, before the
 * game moves on: `G_DoCompleted` hands the same ones to the intermission, but
 * the last level of an episode has no intermission to read them from.
 */
export function figuresOf({ player, world, map }: Game): Figures {
  if (!player || !world || map === null) throw new Error('there are no figures without a level');
  return {
    kills: player.killcount,
    maxkills: world.totalkills,
    items: player.itemcount,
    maxitems: world.totalitems,
    secrets: player.secretcount,
    maxsecrets: world.totalsecret,
    time: world.leveltime,
    par: parTime(map),
    health: Math.max(0, player.health),
  };
}

const clamp = (share: number): number => Math.min(Math.max(share, 0), 1);

/** The score for a level finished with these figures, after this many attempts that didn't. */
export function scoreOf({ kills, maxkills, time, par, health }: Figures, deaths: number, { map, skill }: { map: string; skill: Skill }): Score {
  const pars = time / TICRATE / (par ?? DEFAULT_PAR);
  const points = {
    // Nobody to kill is nobody missed. And it can pass 100%: a monster brought back to life counts again.
    kills: WEIGHTS.kills * (maxkills > 0 ? clamp(kills / maxkills) : 1),
    time: WEIGHTS.time * clamp((SLOWEST - pars) / (SLOWEST - 1)),
    health: WEIGHTS.health * clamp(health / FULL_HEALTH),
  };
  const mark = (points.kills + points.time + points.health) * DEATH_FACTOR ** deaths;
  const difficulty = DIFFICULTY_FACTORS[skill];
  const level = 1 + ((LAST_LEVEL_FACTOR - 1) * (mapDepth(map) - 1)) / (GAME_MAPS - 1);
  return { total: Math.round(mark * difficulty * level), mark: Math.round(mark), ...points, deaths, difficulty, level };
}

/** What `run` came to, or null if it hasn't finished the level. `calls` is how many tool calls it took. */
export function resultsOf({ state, game, attempts }: Run, calls: number): Results | null {
  if (state !== 'completed') return null;
  const figures = figuresOf(game);
  const where = { map: game.map!, skill: game.skill }; // `figuresOf` checked the map
  return {
    ...where,
    figures,
    score: scoreOf(figures, attempts.length - 1, where),
    attempts: attempts.length,
    tics: attempts.reduce((sum, { tics }) => sum + tics, 0),
    calls,
  };
}

/** Minutes and seconds: 1:05. */
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

const times = (factor: number): string => `x ${factor.toFixed(2)}`;

/** The mark, and what it was multiplied by. */
export const markText = ({ mark, difficulty, level }: Score): string => `${mark} out of 100 for how you played, ${times(difficulty * level)} for how hard it was`;

/** The results in words: what, how much, and what it earned. */
export function resultRows({ map, skill, figures, score, attempts, tics, calls }: Results): (readonly [what: string, how: string, points: string])[] {
  const { par } = figures;
  const points = (part: keyof typeof WEIGHTS): string => `${Math.round(score[part])} of ${WEIGHTS[part]}`;
  return [
    ['kills', `${figures.kills} of ${figures.maxkills}`, points('kills')],
    ['time', `${clock(figures.time / TICRATE)}, ${par === null ? 'no par' : `par ${clock(par)}`}`, points('time')],
    ['health', `${figures.health}`, points('health')],
    ['restarts', `${score.deaths}`, score.deaths ? times(DEATH_FACTOR ** score.deaths) : ''],
    ['difficulty', `${skill + 1} of 5`, times(score.difficulty)],
    ['level', map, times(score.level)],
    ['items', `${figures.items} of ${figures.maxitems}`, ''],
    ['secrets', `${figures.secrets} of ${figures.maxsecrets}`, ''],
    ['attempts', `${attempts}`, ''],
    ['played', clock(tics / TICRATE), ''],
    ['tool calls', `${calls}`, ''],
  ];
}
