// The game: owns time (gametic), the level, the player and the world of
// thinkers, and which level comes next. Our g_game.c. Platforms call `tick` once per tic; they decide
// when a tic is due, the game never asks the clock.
import type { Level } from '../map/Level';
import { Random } from '../math/random';
import { finishLevel, type Player, playerThink, PST_LIVE, PST_REBORN } from '../sim/player';
import { type LevelExit, newWorld, spawnMapThings, type World } from '../sim/spawn';
import type { PicAnimation } from '../sim/specials/animations';
import { spawnSpecials, updateSpecials } from '../sim/specials/specials';
import { Hud } from '../ui/hud';
import { StatusBar } from '../ui/statusbar';
import { endsEpisode, mapNumber, nextMap } from './mapOrder';
import { type Skill, sk_medium } from './skill';
import { BT_ATTACK, BT_USE, emptyTicCmd, type TicCmd } from './ticcmd';

/** Tics per second (doomdef.h). Every duration in the sim is a count of these. */
export const TICRATE = 35;

/**
 * What the game is showing (`gamestate_t`, doomdef.h), which decides what a
 * tic does: play the level (GS_LEVEL), wait between two (GS_INTERMISSION),
 * or sit at the end (GS_FINALE). The title screen comes with Lesson 51.
 */
export type GameState = 'level' | 'intermission' | 'finale';

/**
 * Where levels come from. The platform provides it, since the game doesn't
 * hold the WAD.
 */
export interface LevelSource {
  /** The names of the maps there are, in capitals (`listMaps`). */
  readonly maps: readonly string[];
  /** Loads a map, fresh from the WAD each time: playing a level changes it. */
  load(map: string): Level;
  /** The wall textures' heights by name (see `Game#loadLevel`). */
  readonly textureheight?: World['textureheight'];
}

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
  /** Where levels come from, set by the platform. Needed to change level or restart one; without it, that's an error. */
  levels: LevelSource | null = null;
  /** What the game is showing: a level, the wait between two, or the end. */
  gamestate: GameState = 'level';
  /** During an intermission, the map to play next, or null if the game ends here (`wminfo.next`). */
  next: string | null = null;
  /**
   * Why the level is missing some of its things, or null: the map has a
   * thing type the engine doesn't know. (Vanilla quits.)
   */
  problem: string | null = null;
  /** The intermission is over: the next tic starts `next` (`gameaction == ga_worlddone`). */
  private worldIsDone = false;
  /** The level being played, or null before one is loaded. */
  level: Level | null = null;
  /** The name of the map being played (or just finished), or null. */
  get map(): string | null {
    return this.level?.name ?? null;
  }
  /** The level's thinkers and spawned things, or null before a level is loaded. */
  world: World | null = null;
  /** Player 1, spawned when a level loads (its body is `player.mo`, in the world's thinker list). */
  player: Player | null = null;
  /** The message line and the automap's title. The game runs its clock; the platform draws it (`Hud#drawer`). */
  readonly hud = new Hud();
  /** The status bar's face, which has a clock of its own. The platform draws the bar (`StatusBar#drawer`). */
  readonly statusbar = new StatusBar();
  /** Tics run in this level (`leveltime`, kept by the world): restarts at 0 for each level. */
  get leveltime(): number {
    return this.world?.leveltime ?? 0;
  }

  /**
   * A new game: at `skill`, on `map`, with a fresh player and the random
   * numbers from the start. Our `G_InitNew` (g_game.c). (Vanilla also edits
   * its tables here for nightmare's fast monsters: see sim/fast.ts.)
   */
  initNew(skill: Skill, map: string): void {
    this.skill = skill;
    this.rng.clear(); // M_ClearRandom
    this.playMap(map, null);
  }

  /**
   * Loads `map` and starts it, with `carried` (still alive) in a new body or
   * a fresh player. A thing type the engine doesn't know stops the spawning
   * but leaves the level playable: that's noted in `problem`.
   */
  private playMap(map: string, carried: Player | null): void {
    if (!this.levels) throw new Error(`can't load ${map}: Game#levels is not set`);
    const level = this.levels.load(map);
    try {
      this.startLevel(level, this.levels.textureheight ?? this.world?.textureheight, carried);
    } catch (err) {
      if (!this.player) throw err;
      this.problem = err instanceof Error ? err.message : String(err);
    }
  }

  /**
   * Starts a level with a fresh player: our `G_DoLoadLevel` → `P_SetupLevel`, which empties the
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
    this.startLevel(level, textureheight, null);
  }

  private startLevel(level: Level, textureheight: World['textureheight'] | undefined, carried: Player | null): void {
    this.gamestate = 'level';
    this.next = null;
    this.worldIsDone = false;
    this.problem = null;
    this.level = level;
    this.hud.start(level.name);
    this.player = null; // nothing of the last level survives a failed spawn
    this.world = newWorld(level, this.skill, this.rng);
    this.world.gamemap = mapNumber(level.name);
    this.world.players[0] = carried; // spawnPlayer gives them a new body
    this.world.nomonsters = this.nomonsters;
    if (textureheight) this.world.textureheight = textureheight;
    try {
      spawnMapThings(this.world);
    } finally {
      // P_SpawnSpecials, last in P_SetupLevel. A thing vanilla would quit
      // on leaves the level playable here, so its specials start anyway.
      spawnSpecials(this.world);
      this.player = this.world.playerstarts[0] ? (this.world.players[0] ?? null) : null;
    }
    if (!this.player) throw new Error('map has no player 1 start (THINGS type 1)');
    this.statusbar.start(this.player); // ST_Start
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
    if (!this.map) return;
    this.playMap(this.map, null);
  }

  /**
   * An exit was used in the last tic: the level is over. Takes back what the
   * player can't keep, works out the next map, and shows the intermission,
   * or the finale after ExM8. Our `G_DoCompleted` (g_game.c).
   */
  private doCompleted(exit: LevelExit): void {
    if (!this.map || !this.player) return;
    finishLevel(this.player);
    if (endsEpisode(this.map)) {
      this.gamestate = 'finale'; // ga_victory
      return;
    }
    // A WAD with no MAP31 has no secret levels (vanilla's check for the
    // German release, which left them out).
    const maps = this.levels?.maps ?? [];
    const secret = exit === 'secret' && (!this.map.startsWith('MAP') || maps.includes('MAP31'));
    const next = nextMap(this.map, secret);
    // Not vanilla, which quits with an error: after the last map a WAD has, the finale.
    this.next = next && maps.includes(next) ? next : null;
    this.gamestate = 'intermission';
  }

  /**
   * One tic of the wait between levels: a new press of fire or use moves on
   * (`WI_checkForAccelerate`, wi_stuff.c). A placeholder: the screen of
   * kills, items and secrets is Lesson 52's.
   */
  private intermissionTicker(player: Player, { buttons }: TicCmd): void {
    const attack = (buttons & BT_ATTACK) !== 0;
    const use = (buttons & BT_USE) !== 0;
    if ((attack && !player.attackdown) || (use && !player.usedown)) this.worldIsDone = true; // G_WorldDone
    player.attackdown = attack;
    player.usedown = use;
  }

  /**
   * The intermission is over: on to the next map, with the player as they
   * are, or fresh if they died getting out. After the last map, the finale.
   * Our `G_DoWorldDone` (g_game.c). Not built: the story texts after some
   * maps (Lesson 52).
   */
  private doWorldDone(): void {
    this.worldIsDone = false;
    if (this.next) this.playMap(this.next, this.player?.playerstate === PST_LIVE ? this.player : null);
    else this.gamestate = 'finale';
  }

  /**
   * Runs one tic with this input. Our `G_Ticker` (g_game.c): first anything
   * the last tic asked for (restart after a death, end the level, start the
   * next), now that nothing is running; then, by `gamestate`:
   *
   * - in a level, `P_Ticker`: hand the player its cmd and let it think
   *   (turn, thrust, eyes, use), then run the thinker list, where every mobj
   *   moves, the player's body in its turn among them; then the level-wide
   *   specials: animated pictures, scrolling walls, buttons; then the status bar's
   *   face (`ST_Ticker`) and the HUD (`HU_Ticker`), so a message shows from the tic it's sent;
   * - in the intermission, wait for a press;
   * - in the finale, nothing yet (Lesson 52).
   */
  tick(cmd: TicCmd): void {
    // Do player reborns if needed. (Before an exit used in the same tic:
    // vanilla's reborn overwrites the `gameaction` the exit set.)
    if (this.gamestate === 'level' && this.player?.playerstate === PST_REBORN) this.doReborn();
    else if (this.gamestate === 'level' && this.world?.exit) this.doCompleted(this.world.exit);
    else if (this.worldIsDone) this.doWorldDone();

    this.cmd = { ...cmd }; // a copy: the caller may reuse its object next tic
    if (this.player && this.world) {
      if (this.gamestate === 'level') {
        this.world.gametic = this.gametic; // the thinkers see this tic's number
        this.player.cmd = this.cmd;
        playerThink(this.world, this.player, this.world.leveltime);
        this.world.thinkers.run(); // P_RunThinkers
        updateSpecials(this.world, this.pics); // P_UpdateSpecials
        this.world.leveltime++; // P_Ticker, after the thinkers
        this.statusbar.ticker(this.player, this.rng.mRandom()); // ST_Ticker
        this.hud.ticker(this.player); // HU_Ticker
      } else if (this.gamestate === 'intermission') this.intermissionTicker(this.player, this.cmd);
    }
    this.gametic++;
  }
}
