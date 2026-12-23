// The game: owns time (gametic), the level, the player and the world of
// thinkers. Our g_game.c. Platforms call `tick` once per tic; they decide
// when a tic is due, the game never asks the clock.
import type { Level } from '../map/Level';
import { Random } from '../math/random';
import { type Player, playerThink, PST_REBORN } from '../sim/player';
import { newWorld, spawnMapThings, type World } from '../sim/spawn';
import type { PicAnimation } from '../sim/specials/animations';
import { spawnSpecials, updateSpecials } from '../sim/specials/specials';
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
   * Leave the monsters out of the levels it loads (`nomonsters`, vanilla's
   * `-nomonsters` switch): for trying a map's mechanics without being chased.
   */
  nomonsters = false;
  /**
   * The sim's random numbers, one stream for the whole game. Vanilla clears
   * it only for a new game (`G_InitNew`), not per level.
   */
  readonly rng = new Random();
  /**
   * The WAD's animated pictures and the translation tables they rewrite
   * (`initPicAnims`, once per WAD: vanilla's P_Init), shared with the
   * renderer, which draws through the tables. Null animates nothing.
   */
  pics: PicAnimation | null = null;
  /**
   * Loads the current map from the WAD again, fresh: the platform sets it,
   * since the game doesn't hold the WAD. Needed to restart after a death;
   * without it, that's an error.
   */
  levelLoader: (() => Level) | null = null;
  /** The level being played, or null before one is loaded. */
  level: Level | null = null;
  /** The level's thinkers and spawned things, or null before a level is loaded. */
  world: World | null = null;
  /** Player 1, spawned when a level loads (its body is `player.mo`, in the world's thinker list). */
  player: Player | null = null;
  /** Tics run in this level (`leveltime`, kept by the world): restarts at 0 for each level. */
  get leveltime(): number {
    return this.world?.leveltime ?? 0;
  }

  /**
   * Starts a level: our `G_DoLoadLevel` → `P_SetupLevel`, which empties the
   * thinker list and spawns the map's things from THINGS, the player among
   * them, at their start, then starts the level's specials. `level` must be freshly loaded: spawning links
   * things into its sectors. Throws if the map has no player 1 start, or
   * (vanilla's error) a thing type it doesn't know; then `player` is
   * whatever was spawned before the error, maybe null.
   *
   * `textureheight` is the wall textures' heights by name (vanilla's
   * `textureheight[]`, e.g. `Textures#heightOf`), which raise-to-texture
   * floors measure. A platform that has none leaves it out; such a floor
   * is then an error.
   */
  loadLevel(level: Level, textureheight?: World['textureheight']): void {
    this.level = level;
    this.player = null; // nothing of the last level survives a failed spawn
    this.world = newWorld(level, this.skill, this.rng);
    this.world.nomonsters = this.nomonsters;
    if (textureheight) this.world.textureheight = textureheight;
    try {
      spawnMapThings(this.world);
    } finally {
      // P_SpawnSpecials, last in P_SetupLevel. A thing vanilla would quit
      // on leaves the level playable here, so its specials start anyway.
      spawnSpecials(this.world);
      this.player = this.world.players[0] ?? null;
    }
    if (!this.player) throw new Error('map has no player 1 start (THINGS type 1)');
  }

  /**
   * Starts the level again for a player who died and pressed use. Our
   * `G_DoReborn` (g_game.c), the single-player half: "reload the level from
   * scratch". A playing level is changed in place (doors, items, bodies), so
   * a fresh one has to come from the WAD. The random numbers and `gametic`
   * carry on: only `leveltime` starts again.
   *
   * Not built: in a netgame only the player comes back, at their start.
   */
  private doReborn(): void {
    if (!this.levelLoader) throw new Error('the player is reborn, but Game#levelLoader is not set: there is no level to restart');
    const textureheight = this.world?.textureheight;
    try {
      this.loadLevel(this.levelLoader(), textureheight);
    } catch (err) {
      // A thing type it doesn't know stopped the spawning, as it did the
      // first time, when the platform was told. The level is still playable.
      if (!this.player) throw err;
    }
  }

  /**
   * Runs one tic with this input: a player waiting to be reborn first gets
   * the level restarted. Then `G_Ticker`, which hands the player its
   * cmd, → `P_Ticker`, which lets each player think (turn, thrust, eyes, use),
   * then runs the thinker list, where every mobj moves: the player's body
   * in its turn among them. Then the level-wide specials: animated
   * pictures, scrolling walls, buttons.
   */
  tick(cmd: TicCmd): void {
    // Do player reborns if needed.
    if (this.player?.playerstate === PST_REBORN) this.doReborn();
    this.cmd = { ...cmd }; // a copy: the caller may reuse its object next tic
    if (this.player && this.world) {
      this.world.gametic = this.gametic; // the thinkers see this tic's number
      this.player.cmd = this.cmd;
      playerThink(this.world, this.player, this.world.leveltime);
      this.world.thinkers.run(); // P_RunThinkers
      updateSpecials(this.world, this.pics); // P_UpdateSpecials
      this.world.leveltime++; // P_Ticker, after the thinkers
    }
    this.gametic++;
  }
}
