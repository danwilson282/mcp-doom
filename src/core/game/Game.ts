// The game: owns time (gametic), the level and the player, and in later
// lessons the thinkers. Our g_game.c. Platforms call `tick` once per tic; they
// decide when a tic is due, the game never asks the clock.
import type { Level } from '../map/Level';
import { type Player, playerThink, spawnPlayer } from '../sim/player';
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
  /** The level being played, or null before one is loaded. */
  level: Level | null = null;
  /** Player 1, spawned when a level loads. */
  player: Player | null = null;
  /** Tics run in this level (`leveltime`): restarts at 0 for each level. The view bob's clock. */
  leveltime = 0;

  /** Starts a level: our `G_DoLoadLevel` → `P_SetupLevel`, which spawns the player from THINGS. */
  loadLevel(level: Level): void {
    this.level = level;
    this.player = spawnPlayer(level);
    this.leveltime = 0;
  }

  /** Runs one tic with this input (`G_Ticker` → `P_Ticker`). */
  tick(cmd: TicCmd): void {
    this.cmd = { ...cmd }; // a copy: the caller may reuse its object next tic
    if (this.level && this.player) {
      playerThink(this.level, this.player, this.cmd, this.leveltime);
      this.leveltime++; // P_Ticker, after the thinkers
    }
    this.gametic++;
  }
}
