// The game: owns time (gametic), the level, the player and the world of
// thinkers. Our g_game.c. Platforms call `tick` once per tic; they decide
// when a tic is due, the game never asks the clock.
import type { Level } from '../map/Level';
import { Random } from '../math/random';
import { type Player, playerThink, spawnPlayer } from '../sim/player';
import { newWorld, spawnMapThings, type World } from '../sim/spawn';
import { type Skill, sk_medium } from './skill';
import { emptyTicCmd, type TicCmd } from './ticcmd';

/** Tics per second (doomdef.h). Every duration in the sim is a count of these. */
export const TICRATE = 35;

export class Game {
  /** Tics run since the game started: the sim's only clock (`gametic`). */
  gametic = 0;
  /**
   * The cmd the last tic ran with. Vanilla's G_Ticker copies each tic's cmd
   * into `players[i].cmd`; the game holds it, so it's there with no level too.
   */
  cmd: TicCmd = emptyTicCmd();
  /** How hard the game is (`gameskill`): which map things the next `loadLevel` spawns. */
  skill: Skill = sk_medium;
  /**
   * The sim's random numbers, one stream for the whole game. Vanilla clears
   * it only for a new game (`G_InitNew`), not per level.
   */
  readonly rng = new Random();
  /** The level being played, or null before one is loaded. */
  level: Level | null = null;
  /** The level's thinkers and spawned things, or null before a level is loaded. */
  world: World | null = null;
  /** Player 1, spawned when a level loads. */
  player: Player | null = null;
  /** Tics run in this level (`leveltime`): restarts at 0 for each level. The view bob's clock. */
  leveltime = 0;

  /**
   * Starts a level: our `G_DoLoadLevel` → `P_SetupLevel`, which empties the
   * thinker list and spawns the player and the map's things from THINGS.
   * `level` must be freshly loaded: spawning links things into its sectors.
   */
  loadLevel(level: Level): void {
    this.level = level;
    this.leveltime = 0;
    this.player = null; // nothing of the last level survives a failed spawn
    this.world = null;
    this.player = spawnPlayer(level);
    this.world = newWorld(level, this.skill, this.rng);
    spawnMapThings(this.world);
  }

  /**
   * Runs one tic with this input: `G_Ticker` → `P_Ticker`, which lets each
   * player think, then runs the thinker list.
   */
  tick(cmd: TicCmd): void {
    this.cmd = { ...cmd }; // a copy: the caller may reuse its object next tic
    if (this.level && this.player && this.world) {
      playerThink(this.level, this.player, this.cmd, this.leveltime);
      this.world.thinkers.run(); // P_RunThinkers
      this.leveltime++; // P_Ticker, after the thinkers
    }
    this.gametic++;
  }
}
