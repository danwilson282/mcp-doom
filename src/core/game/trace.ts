// Finding a desync: the tools for "these two runs should be the same game,
// and aren't". No vanilla equivalent; source ports have tools like it.
//
// A desync shows long after it happens: a roll goes astray, and a minute
// later the player walks into a wall. So we boil the whole sim down to one
// number each tic. The first tic whose number differs is where to look, and
// `stateLines` at that tic says which thing it was.
import { Mobj } from '../sim/Mobj';
import type { PlayableDemo } from './demo';
import { Game, type GameState, type LevelSource } from './Game';

/** The game after one tic of a demo. */
export interface TicTrace {
  /** Which of the demo's tics, from 0. */
  readonly tic: number;
  readonly state: GameState;
  readonly map: string;
  /** Where the player is (fixed), and which way they face (BAM). */
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly health: number;
  readonly kills: number;
  /** How far P_Random has got in its table. */
  readonly rng: number;
  readonly hash: number;
}

/** A thing's own numbers, by name. What it's doing, not how it's linked to its neighbours. */
const THING_FIELDS = [
  'type', 'x', 'y', 'z', 'angle', 'momx', 'momy', 'momz', 'health', 'flags', 'state', 'tics',
  'floorz', 'ceilingz', 'movedir', 'movecount', 'reactiontime', 'threshold', 'lastlook',
] as const satisfies readonly (keyof Mobj)[];

/** Adds `n` to an FNV-1a style hash, a whole int32 at a time. The shift lets high bits reach the low ones. */
function mix(hash: number, n: number): number {
  const h = Math.imul(hash ^ n, 0x01000193);
  return h ^ (h >>> 15);
}

/**
 * Everything that decides what happens next, as one number: the random
 * numbers' place, the player, every thinker and every sector. The cosmetic
 * random stream is left out: the melt and the status bar's face use it.
 */
export function stateHash(game: Game): number {
  const { world, player, level } = game;
  let h = mix(0x811c9dc5, game.rng.state.prndindex);
  const add = (n: number): void => {
    h = mix(h, n);
  };
  add(game.gamestate.length);
  add(game.leveltime);
  if (player) {
    for (const n of [player.playerstate, player.health, player.armorpoints, player.armortype, player.readyweapon, player.pendingweapon, player.refire, player.viewz, player.viewheight, player.deltaviewheight, player.killcount, player.itemcount, player.secretcount]) add(n);
    for (const list of [player.ammo, player.powers, player.weaponowned, player.cards]) for (const n of list) add(Number(n));
    for (const { state, tics } of player.psprites) {
      add(state ?? -1);
      add(tics);
    }
  }
  for (const thinker of world?.thinkers ?? []) {
    if (thinker instanceof Mobj) {
      for (const field of THING_FIELDS) add(thinker[field]);
      for (const other of [thinker.target, thinker.tracer]) {
        add(other ? other.type : -1);
        if (other) {
          add(other.x);
          add(other.y);
        }
      }
    } else {
      // A door, a lift, a light: whatever numbers it has.
      for (const value of Object.values(thinker) as unknown[]) if (typeof value === 'number') add(value);
    }
  }
  for (const { floorheight, ceilingheight, lightlevel, special } of level?.sectors ?? []) {
    add(floorheight);
    add(ceilingheight);
    add(lightlevel);
    add(special);
  }
  for (const { special } of level?.lines ?? []) add(special);
  return h >>> 0;
}

/**
 * The same state as text, a line per thing: save it from two runs, and
 * `diff` names the thing that went its own way.
 */
export function stateLines(game: Game): string[] {
  const lines = [`rng ${game.rng.state.prndindex} leveltime ${game.leveltime}`];
  let i = 0;
  for (const thinker of game.world?.thinkers ?? []) {
    if (thinker instanceof Mobj) lines.push(`${i} ${thinker.info.name} ${THING_FIELDS.slice(1).map((f) => `${f}=${thinker[f]}`).join(' ')}`);
    else lines.push(`${i} ${thinker.constructor.name}`);
    i++;
  }
  game.level?.sectors.forEach((s, n) => lines.push(`sector ${n} floor=${s.floorheight} ceiling=${s.ceilingheight} light=${s.lightlevel} special=${s.special}`));
  return lines;
}

/** Plays `demo` from start to end in a new game, stopping after each tic. */
export function* traceDemo(levels: LevelSource, demo: PlayableDemo): Generator<{ trace: TicTrace; game: Game }, void> {
  const game = new Game();
  game.levels = levels;
  game.playDemo(demo);
  for (let tic = 0; tic < demo.cmds.length; tic++) {
    game.tick(demo.cmds[tic]!); // the game reads its own copy
    const { player } = game;
    yield {
      game,
      trace: {
        tic,
        state: game.gamestate,
        map: game.map ?? '',
        x: player?.mo.x ?? 0,
        y: player?.mo.y ?? 0,
        angle: player?.mo.angle ?? 0,
        health: player?.health ?? 0,
        kills: player?.killcount ?? 0,
        rng: game.rng.state.prndindex,
        hash: stateHash(game),
      },
    };
  }
}

/** The first tic where two runs differ (or that only one has), or null if they're the same. */
export function firstDifference(a: readonly TicTrace[], b: readonly TicTrace[]): number | null {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i]?.hash !== b[i]?.hash) return i;
  return null;
}
