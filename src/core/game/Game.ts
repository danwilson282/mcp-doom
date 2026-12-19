// The game: owns time (gametic) and, in later lessons, the level, players and
// thinkers. Our g_game.c. Platforms call `tick` once per tic; they decide when
// a tic is due, the game never asks the clock.
import { emptyTicCmd, type TicCmd } from './ticcmd';

/** Tics per second (doomdef.h). Every duration in the sim is a count of these. */
export const TICRATE = 35;

export class Game {
  /** Tics run since the game started: the sim's only clock (`gametic`). */
  gametic = 0;
  /**
   * The cmd the last tic ran with. Vanilla's G_Ticker copies each tic's cmd
   * into `players[i].cmd`; with no player yet (Lesson 15) the game holds it.
   */
  cmd: TicCmd = emptyTicCmd();

  /** Runs one tic with this input (`G_Ticker`). */
  tick(cmd: TicCmd): void {
    this.cmd = { ...cmd }; // a copy: the caller may reuse its object next tic
    this.gametic++;
  }
}
