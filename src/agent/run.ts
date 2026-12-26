// A run: one map at one skill, played until it's finished, in as many
// attempts as that takes. An attempt is one life.
//
// The game has no such idea. When a player dies it waits for them to press
// use, then starts the level again (`G_DoReborn`), with a pistol; after an
// exit it goes on to the next map (`G_DoCompleted`). Both happen on the tic
// *after*, so the run looks at the game after every tic, and once the
// attempt is over, runs no more.
import type { Game, TicCmd } from '../core/game';
import { PST_LIVE } from '../core/sim';

/** How the game itself says the attempt stands. */
type GameState = 'playing' | 'died' | 'completed';
/** Whether the attempt is still going, and if not, how it ended. The game knows nothing of one that's `abandoned`: the user stopped it. */
export type RunState = GameState | 'abandoned';

export interface Attempt {
  /** 1 for the first. */
  readonly number: number;
  /** How many tics it lasted, or has so far. */
  readonly tics: number;
  readonly state: RunState;
}

/** What a run needs of a game. A `HeadlessGame` is one. */
export interface Playable {
  /** The game being played. A different object after a restart. */
  readonly game: Game;
  tick(cmd: TicCmd): void;
  /** Starts again from the same start, loadout included. */
  restart(): void;
}

/**
 * How the attempt stands. Leaving comes first: a player can die on the very
 * tic their body crosses the exit, and the game still ends the level.
 */
function stateOf({ world, player }: Game): GameState {
  if (world?.exit) return 'completed';
  return player?.playerstate === PST_LIVE ? 'playing' : 'died';
}

export class Run {
  private readonly ended: Attempt[] = [];
  private tics = 0;
  private abandoned = false;

  /** `playable` must be at its start. */
  constructor(private readonly playable: Playable) {}

  /** For looking at, not for ticking. Ask again after a restart. */
  get game(): Game {
    return this.playable.game;
  }

  get state(): RunState {
    return this.abandoned ? 'abandoned' : stateOf(this.game);
  }

  /** Every attempt, the current one last. */
  get attempts(): readonly Attempt[] {
    return [...this.ended, { number: this.ended.length + 1, tics: this.tics, state: this.state }];
  }

  /** Runs one tic, and returns how the attempt stands. Throws if it's over. */
  tick(cmd: TicCmd): GameState {
    if (this.state !== 'playing') throw new Error(`the attempt is over: ${this.state}`);
    this.playable.tick(cmd);
    this.tics++;
    return stateOf(this.game);
  }

  /** Ends the attempt where it stands. The user's choice too. Throws if it's over already. */
  abandon(): void {
    if (this.state !== 'playing') throw new Error(`the attempt is over: ${this.state}`);
    this.abandoned = true;
  }

  /** The next attempt, after a death or an abandoned one. Throws at any other time. Whether to is the user's choice, so no tool of the agent's calls this. */
  restart(): void {
    if (this.state !== 'died' && this.state !== 'abandoned') throw new Error(`only a death or an abandoned attempt can be restarted, and the run is ${this.state}`);
    this.ended.push(this.attempts.at(-1)!);
    this.playable.restart();
    this.abandoned = false;
    this.tics = 0;
  }
}
