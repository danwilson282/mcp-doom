/**
 * core/game: the game state machine. Our `G_` module (g_game.c) and the
 * pure half of d_main.c (`D_Display`'s "which drawer for this gamestate").
 *
 * Owns: time (`gametic`), the TicCmd type and how keys become one
 * (`G_BuildTiccmd`), `G_Ticker`, the gamestate (title, level,
 * intermission, finale), who gets a key press, level start and exit, and
 * skill, and playing demos. This is the `step(ticcmd) → observation` boundary that the
 * platforms (and the future MCP server) call.
 *
 * Built in: Lessons 14, 35a (skill levels), 47, 48a, 51a, 52b, 52c and 57.
 */

export { type Demo, loadDemo, parseDemo, type PlayableDemo } from './demo';
export { Game, type GameMusic, type GameState, type LevelSource, TICRATE } from './Game';
export { mapNumber, nextMap } from './mapOrder';
export { parTime } from './parTimes';
export { sk_baby, sk_easy, sk_hard, sk_medium, sk_nightmare, type Skill, SKILLS } from './skill';
export { BT_ATTACK, BT_USE, emptyTicCmd, type TicCmd } from './ticcmd';
export { firstDifference, stateHash, stateLines, type TicTrace, traceDemo } from './trace';
export {
  ANGLETURN,
  FORWARDMOVE,
  type GameKeys,
  MAXPLMOVE,
  type MouseMove,
  noKeys,
  scaleMouse,
  SIDEMOVE,
  SLOWTURNTICS,
  TicCmdBuilder,
} from './buildTicCmd';
