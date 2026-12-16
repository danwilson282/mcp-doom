/**
 * core/game: the game state machine. Our `G_` module (g_game.c) and the
 * pure half of d_main.c (`D_Display`'s "which drawer for this gamestate").
 *
 * Will own: gamestate (level, intermission, finale, demo screen), `G_Ticker`,
 * the TicCmd type, level start and exit, skill, and demo playback. This is the
 * `step(ticcmd) → observation` boundary that the platforms (and the future
 * MCP server) call.
 *
 * Built in: Lessons 14, 48 and 57.
 */

export {};
