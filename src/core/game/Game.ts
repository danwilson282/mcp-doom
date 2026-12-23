// The game: owns time (gametic), the level, the player and the world of
// thinkers, and which level comes next. Our g_game.c. Platforms call `tick` once per tic; they decide
// when a tic is due, the game never asks the clock.
import { levelMusic } from '../audio/music';
import { type SoundEvent, startSound } from '../audio/sounds';
import type { Level } from '../map/Level';
import { Random } from '../math/random';
import { finishLevel, type Player, playerThink, PST_LIVE, PST_REBORN } from '../sim/player';
import { type LevelExit, newWorld, spawnMapThings, type World } from '../sim/spawn';
import type { PicAnimation } from '../sim/specials/animations';
import { spawnSpecials, updateSpecials } from '../sim/specials/specials';
import type { KeyEvent } from '../ui/events';
import { Finale, type Story, storyAfter } from '../ui/finale';
import { Hud } from '../ui/hud';
import { Intermission } from '../ui/intermission';
import { Menu } from '../ui/menu';
import { defaultOptions, type Options } from '../ui/options';
import { StatusBar } from '../ui/statusbar';
import { Title } from '../ui/title';
import type { PlayableDemo } from './demo';
import { endsEpisode, mapNumber, nextMap } from './mapOrder';
import { parTime } from './parTimes';
import { type Skill, sk_medium } from './skill';
import { BT_ATTACK, BT_USE, emptyTicCmd, type TicCmd } from './ticcmd';

/** Tics per second (doomdef.h). Every duration in the sim is a count of these. */
export const TICRATE = 35;

/**
 * What the game is showing (`gamestate_t`, doomdef.h), which decides what a
 * tic does: play the level (GS_LEVEL), wait between two (GS_INTERMISSION),
 * sit at the end (GS_FINALE), or show the title until somebody plays
 * (GS_DEMOSCREEN).
 */
export type GameState = 'level' | 'intermission' | 'finale' | 'demoscreen';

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
  /** The demo in lump `name`, or null if there isn't one we can play. The title plays them between its pages. */
  demo?(name: string): PlayableDemo | null;
}

/** A song the game wants playing: its lump, and whether it starts again at the end. */
export interface GameMusic {
  readonly lump: string;
  readonly looping: boolean;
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
  /**
   * The sounds the last tic asked for, in order. The platform plays them
   * after each `tick`; the next one starts the list again. Nobody has to: a
   * game with no speakers ignores them.
   */
  readonly sounds: SoundEvent[] = [];
  /**
   * The song that should be playing, or null for none (`mus_playing`). A
   * different object means start again; the same one, carry on. The platform
   * plays it, and like the sounds, nothing in the game depends on it.
   */
  music: GameMusic | null = null;
  /** The menu's sounds: keys come between tics, so these wait for the next. */
  private readonly waiting = { sounds: [] as SoundEvent[] };
  /** What the game is showing: a level, the wait between two, the end, or the title. */
  gamestate: GameState = 'level';
  /**
   * What the screen last showed, or null for a level that's been replaced
   * by another. Vanilla starts it at the title too, so the first picture
   * doesn't melt.
   */
  private wipegamestate: GameState | null = 'demoscreen';
  /** Whether the screen should melt to what the game is showing now. The platform, which draws, does it (`Wipe`), and then calls `wiped`. */
  get wipes(): boolean {
    return this.showsSomething && this.gamestate !== this.wipegamestate;
  }
  /** What the game is showing has been drawn. */
  wiped(): void {
    if (this.showsSomething) this.wipegamestate = this.gamestate;
  }
  /** Not vanilla, which always has a WAD: before one is loaded, there's no level to melt to or from. */
  private get showsSomething(): boolean {
    return this.gamestate !== 'level' || this.level !== null;
  }
  /** During an intermission, or the text after it, the map to play next, or null if the game ends here (`wminfo.next`). */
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
  /** The figures between levels, while the gamestate is `intermission`. The platform draws them (`Intermission#drawer`). */
  readonly intermission = new Intermission(this);
  /** The story's texts and closing pictures, while the gamestate is `finale`. The platform draws them (`Finale#drawer`). */
  readonly finale = new Finale();
  /** The text to show between this intermission and the next level, or null. */
  private story: Story | null = null;
  /** The title and the pages it takes turns with, while the gamestate is `demoscreen`. */
  readonly title = new Title();
  /** The player's settings. The platform reads the view's size and the mouse's sensitivity; the options menu changes them. */
  readonly options: Options = defaultOptions();
  /** The menus. The platform draws them over everything else (`Menu#drawer`). */
  readonly menu = new Menu({
    episodes: () => this.episodes(),
    newGame: (skill, episode) => this.deferInitNew(skill, this.firstMap(episode)),
    quit: () => this.startTitle(),
    options: this.options,
    playing: () => this.gamestate !== 'demoscreen' && !this.playback, // usergame
    endGame: () => this.startTitle(),
    toggleMessages: () => this.toggleMessages(),
    startSound: (sfx) => startSound(this.waiting, null, sfx),
  });
  /** The game the menu asked for, which the next tic starts (`d_skill`, `d_map`; `gameaction == ga_newgame`). */
  private newGame: { skill: Skill; map: string } | null = null;
  /** The demo the next tic starts (`defdemoname`; `gameaction == ga_playdemo`). */
  private newDemo: PlayableDemo | null = null;
  /** The demo playing (`demoplayback`), its next cmd (`demo_p`), and the player's settings, to put back after it. */
  private playback: { demo: PlayableDemo; tic: number; skill: Skill; nomonsters: boolean } | null = null;
  /** `gametic` when the demo playing started, or 0. */
  private basetic = 0;
  /** Whether the next tic starts a new game, or a demo. */
  get starting(): boolean {
    return this.newGame !== null || this.newDemo !== null;
  }
  /** How far the demo playing has got, or null if somebody's playing. */
  get demo(): { tic: number; length: number } | null {
    return this.playback && { tic: this.playback.tic, length: this.playback.demo.cmds.length };
  }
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
    this.stopDemo();
    this.newGame = null;
    this.skill = skill;
    this.rng.clear(); // M_ClearRandom
    this.playMap(map, null);
  }

  /**
   * Asks for a new game, which the next tic starts: "can be called by the
   * startup code or M_Responder", when a tic may be half run. Our
   * `G_DeferedInitNew` (g_game.c).
   */
  deferInitNew(skill: Skill, map: string): void {
    this.newGame = { skill, map };
    this.newDemo = null; // there's one gameaction: the last asked for wins
  }

  /** Asks for a demo, which the next tic starts. Until it ends, its cmds are played, not the ones `tick` is given. Our `G_DeferedPlayDemo` (g_game.c). */
  playDemo(demo: PlayableDemo): void {
    this.newDemo = demo;
    this.newGame = null;
  }

  /** Our `G_DoPlayDemo` (g_game.c). */
  private doPlayDemo(demo: PlayableDemo): void {
    this.stopDemo();
    const { skill, nomonsters } = this;
    this.nomonsters = demo.nomonsters;
    this.initNew(demo.skill, demo.mapName);
    this.playback = { demo, tic: 0, skill, nomonsters };
    this.basetic = this.gametic;
  }

  /** Stops the demo playing or asked for, if any, and puts the player's settings back. The level stays. The first half of `G_CheckDemoStatus` (g_game.c). */
  stopDemo(): void {
    this.newDemo = null;
    if (!this.playback) return;
    this.skill = this.playback.skill;
    this.nomonsters = this.playback.nomonsters;
    this.playback = null;
    this.basetic = 0;
  }

  /**
   * On from a page of the title, or from a demo that's over: to the next
   * page, or the next demo there is. Our `D_DoAdvanceDemo` (d_main.c).
   */
  private advanceTitle(): void {
    this.stopDemo();
    for (let lump = this.title.next(); lump !== null; lump = this.title.next()) {
      const demo = this.levels?.demo?.(lump);
      if (demo) return this.playDemo(demo);
    }
    this.gamestate = 'demoscreen';
    // VANILLA QUIRK: only the title has a tune, so the others keep the demo's level music.
    if (this.title.page === 'TITLEPIC') this.titleMusic();
  }

  private titleMusic(): void {
    this.changeMusic(this.episodes().length === 0 ? 'D_DM2TTL' : 'D_INTRO', false);
  }

  /** Shows the title, from its first page. A level that was being played stays behind it, stopped. Our `D_StartTitle` (d_main.c). */
  startTitle(): void {
    this.stopDemo();
    this.gamestate = 'demoscreen';
    this.newGame = null; // gameaction = ga_nothing
    this.worldIsDone = false;
    this.title.start(this.episodes().length === 0);
    this.titleMusic();
  }

  /**
   * Asks for another song. Asking for the one that's on does nothing, so it
   * carries on: dying and starting the level again doesn't restart its
   * music. Our `S_ChangeMusic` (s_sound.c), and `S_StartMusic`, which plays
   * a song once.
   */
  private changeMusic(lump: string | null, looping = true): void {
    if (lump !== (this.music?.lump ?? null)) this.music = lump === null ? null : { lump, looping };
  }

  /** Turns the messages off or back on, with a message that shows either way. The game half of `M_ChangeMessages` (m_menu.c). */
  private toggleMessages(): void {
    const { options, player } = this;
    options.showMessages = !options.showMessages;
    if (!player || this.gamestate !== 'level') return;
    player.message = options.showMessages ? 'Messages ON' : 'Messages OFF';
    this.hud.force();
  }

  /** The numbers of the WAD's episodes with a first map, or none if its maps are MAPxx. */
  private episodes(): number[] {
    return (this.levels?.maps ?? []).flatMap((map) => /^E(\d)M1$/.exec(map)?.[1] ?? []).map(Number);
  }

  /** Where a new game starts. Not vanilla: a WAD without that map starts at the first it has. */
  private firstMap(episode: number): string {
    const maps = this.levels?.maps ?? [];
    const first = this.episodes().length ? `E${episode}M1` : 'MAP01';
    return maps.includes(first) ? first : (maps[0] ?? first);
  }

  /**
   * Offers a key to each thing that might want it, in order, until one takes
   * it: the menu, the title, the HUD. Returns whether one did. If not, it's
   * the platform's: the automap (whose view it owns), then the held keys
   * that make the TicCmd. Our `D_ProcessEvents` (d_main.c) and
   * `G_Responder` (g_game.c).
   */
  responder(event: KeyEvent): boolean {
    if (this.menu.responder(event)) return true;
    if (this.gamestate === 'demoscreen' || this.playback) {
      // Any other key pops up the menu.
      if (event.type !== 'keydown') return false;
      this.menu.open();
      return true;
    }
    return this.gamestate === 'level' && this.hud.responder(event);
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
    this.wipegamestate = null; // "force a wipe", even from a level
    this.next = null;
    this.worldIsDone = false;
    this.problem = null;
    this.level = level;
    this.hud.start(level.name);
    this.changeMusic(levelMusic(level.name)); // S_Start
    this.player = null; // nothing of the last level survives a failed spawn
    this.world = newWorld(level, this.skill, this.rng);
    this.world.sounds = this.sounds;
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
   * player can't keep, works out the next map, and shows the intermission
   * with the level's figures, or the finale after ExM8. Our `G_DoCompleted` (g_game.c).
   */
  private doCompleted(exit: LevelExit): void {
    const { map, player, world } = this;
    if (!map || !player || !world) return;
    finishLevel(player);
    if (endsEpisode(map)) {
      const story = storyAfter(map, false);
      if (story) this.startFinale(story); // ga_victory
      else this.startTitle(); // an episode vanilla never had
      return;
    }
    if (/^E\dM9$/.test(map)) player.didsecret = true;
    // A WAD with no MAP31 has no secret levels (vanilla's check for the
    // German release, which left them out).
    const maps = this.levels?.maps ?? [];
    const secret = exit === 'secret' && (!map.startsWith('MAP') || maps.includes('MAP31'));
    const next = nextMap(map, secret);
    this.story = storyAfter(map, secret);
    // Not vanilla, which quits with an error: after the last map a WAD has, the title.
    this.next = next && maps.includes(next) ? next : null;
    this.gamestate = 'intermission';
    this.changeMusic(map.startsWith('MAP') ? 'D_DM2INT' : 'D_INTER'); // WI_Ticker's first tic
    this.intermission.start({
      last: map,
      next: this.next,
      didsecret: player.didsecret,
      kills: player.killcount,
      maxkills: world.totalkills,
      items: player.itemcount,
      maxitems: world.totalitems,
      secrets: player.secretcount,
      maxsecrets: world.totalsecret,
      time: world.leveltime,
      par: parTime(map),
    });
  }

  /**
   * One tic between levels: a new press of fire or use hurries it along.
   * Our `WI_checkForAccelerate` (wi_stuff.c).
   */
  private intermissionTicker(player: Player, { buttons }: TicCmd): void {
    const attack = (buttons & BT_ATTACK) !== 0;
    const use = (buttons & BT_USE) !== 0;
    const pressed = (attack && !player.attackdown) || (use && !player.usedown);
    if (this.intermission.ticker(pressed)) {
      // G_WorldDone
      if (this.story) this.startFinale(this.story);
      else this.worldIsDone = true;
    }
    player.attackdown = attack;
    player.usedown = use;
  }

  /**
   * The intermission, and any text after it, is over: on to the next map, with the player as they
   * are, or fresh if they died getting out. After the last map, the title.
   * Our `G_DoWorldDone` (g_game.c).
   */
  private doWorldDone(): void {
    this.worldIsDone = false;
    if (this.next) this.playMap(this.next, this.player?.playerstate === PST_LIVE ? this.player : null);
    else this.startTitle();
  }

  /** Our `F_StartFinale` (f_finale.c). */
  private startFinale(story: Story): void {
    this.gamestate = 'finale';
    this.finale.start(story);
    this.changeMusic(this.map?.startsWith('MAP') ? 'D_READ_M' : 'D_VICTOR');
  }

  /** One tic of the finale. */
  private finaleTicker({ buttons }: TicCmd): void {
    const event = this.finale.ticker(buttons !== 0);
    if (event === 'done') this.worldIsDone = true;
    if (event === 'picture') {
      this.wipegamestate = null; // "force a wipe"
      if (this.map?.startsWith('E3')) this.changeMusic('D_BUNNY', false);
    }
  }

  /** One tic of a level that isn't paused. Our `P_Ticker` (p_tick.c). */
  private levelTicker(world: World, player: Player): void {
    // The thinkers see this tic's number. Not vanilla: in a demo we count
    // from its start. A demo is recorded from gametic 0, but one the title
    // plays starts later, and vanilla's homing rockets, which steer on every
    // 4th gametic, could then steer on other tics than they did.
    world.gametic = this.gametic - this.basetic;
    player.cmd = this.cmd;
    playerThink(world, player, world.leveltime);
    world.thinkers.run(); // P_RunThinkers
    updateSpecials(world, this.pics); // P_UpdateSpecials
    world.leveltime++; // after the thinkers
  }

  /**
   * Runs one tic with this input. Our `G_Ticker` (g_game.c): first anything
   * the last tic asked for (a new game, restart after a death, end the level,
   * start the next), now that nothing is running; then, by `gamestate`:
   *
   * - in a level, `P_Ticker`: hand the player its cmd and let it think
   *   (turn, thrust, eyes, use), then run the thinker list, where every mobj
   *   moves, the player's body in its turn among them; then the level-wide
   *   specials: animated pictures, scrolling walls, buttons; then the status bar's
   *   face (`ST_Ticker`) and the HUD (`HU_Ticker`), so a message shows from the tic it's sent;
   * - in the intermission, `WI_Ticker`: count up the figures and wait for a press;
   * - in the finale, `F_Ticker`: type out the text, then show the picture;
   * - on the title, turn its pages.
   *
   * An open menu holds the level still, but not its face or messages; and
   * not a demo, which carries on behind it.
   *
   * While a demo plays, `cmd` is ignored and the demo's next one is used.
   */
  tick(cmd: TicCmd): void {
    this.sounds.length = 0;
    this.sounds.push(...this.waiting.sounds.splice(0));
    this.menu.ticker(); // M_Ticker
    if (this.playback && this.playback.tic >= this.playback.demo.cmds.length && !this.starting) this.advanceTitle();
    if (this.newDemo) this.doPlayDemo(this.newDemo); // G_DoPlayDemo
    else if (this.newGame) this.initNew(this.newGame.skill, this.newGame.map); // G_DoNewGame
    // Do player reborns if needed. (Before an exit used in the same tic:
    // vanilla's reborn overwrites the `gameaction` the exit set.)
    else if (this.gamestate === 'level' && this.player?.playerstate === PST_REBORN) this.doReborn();
    else if (this.gamestate === 'level' && this.world?.exit) this.doCompleted(this.world.exit);
    else if (this.worldIsDone) this.doWorldDone();

    const { playback } = this;
    this.cmd = { ...(playback ? playback.demo.cmds[playback.tic++]! : cmd) }; // a copy: the caller may reuse its object next tic
    if (this.gamestate === 'demoscreen') {
      if (this.title.ticker()) this.advanceTitle();
    } else if (this.gamestate === 'finale') this.finaleTicker(this.cmd);
    else if (this.player && this.world) {
      if (this.gamestate === 'level') {
        // "Pause if in menu and at least one tic has been run."
        if (!this.menu.active || playback || this.world.leveltime === 0) this.levelTicker(this.world, this.player);
        this.statusbar.ticker(this.player, this.rng.mRandom()); // ST_Ticker
        this.hud.ticker(this.player, this.options.showMessages); // HU_Ticker
      } else if (this.gamestate === 'intermission') this.intermissionTicker(this.player, this.cmd);
    }
    this.gametic++;
  }
}
