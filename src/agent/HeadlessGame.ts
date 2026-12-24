// A game with no screen, speakers or keyboard: hand it input, get back what
// the player would see. An agent's run is played on one (run.ts).
//
// It does the browser shell's half of the job: loads the WAD's pictures,
// gives the game its levels, and draws the frame. The game itself is the
// same code, so the same input gives the same picture in both. It needs
// neither Node nor a browser: Node's `Session` adds PNG files to it.
import { Game, type GameState, MAXPLMOVE, type Skill, sk_medium, stateHash, type TicCmd } from '../core/game';
import { loadLevel } from '../core/map';
import { FRACUNIT, pointToAngle2 } from '../core/math';
import { STATUS_BAR_COLOR } from '../core/render/debugViews';
import { loadFlats } from '../core/render/flats';
import { Framebuffer } from '../core/render/Framebuffer';
import { loadColormap, loadPlaypal, type Playpal } from '../core/render/palette';
import { Renderer } from '../core/render/Renderer';
import { skyTextureNum } from '../core/render/sky';
import { initSprites } from '../core/render/sprites';
import { loadTextures, type Textures } from '../core/render/textures';
import { setupFrame } from '../core/render/view';
import { Mobj, playerSpritesView, playerStats, type PlayerStats } from '../core/sim';
import { sprnames } from '../core/sim/info';
import { MF_CORPSE, MF_COUNTKILL, MF_MISSILE, MF_NOSECTOR, MF_SPECIAL } from '../core/sim/mobjFlags';
import { checkSight } from '../core/sim/sight';
import { initPicAnimation } from '../core/sim/specials/animations';
import { type FinaleGraphics, loadFinale } from '../core/ui/finale';
import { type Font, loadFont } from '../core/ui/font';
import { type IntermissionGraphics, loadIntermission } from '../core/ui/intermission';
import { playerPalette } from '../core/ui/screenFlash';
import { loadStatusBar, type StatusBarGraphics } from '../core/ui/statusbar';
import { loadTitlePictures, type TitlePictures } from '../core/ui/title';
import { listMaps, Wad } from '../core/wad';
import { applyLoadout, type Loadout } from './loadout';

export interface HeadlessOptions {
  /** The WAD file's bytes: a whole game's, not an add-on's. */
  readonly wad: ArrayBuffer;
  /** Where to start: MAP01, E1M1. */
  readonly map: string;
  /** Hurt me plenty, if you don't say. */
  readonly skill?: Skill;
  /** Leave the monsters out. */
  readonly nomonsters?: boolean;
  /** What to start the map with, in place of a pistol and 50 bullets. */
  readonly loadout?: Loadout | null;
}

/** Something the player can see. */
export interface VisibleThing {
  /** What it is, by its name in `mobjinfo`: MT_TROOP. */
  readonly type: string;
  readonly kind: 'monster' | 'corpse' | 'item' | 'missile' | 'other';
  /** From the player, in map units. */
  readonly distance: number;
  /** How far round from straight ahead, in degrees: left is positive, as angles are. */
  readonly bearing: number;
  readonly x: number;
  readonly y: number;
}

/** What the player sees and knows. Yours to keep: the game doesn't touch it again. */
export interface Observation {
  /** Tics played since the start. */
  readonly tic: number;
  readonly gamestate: GameState;
  readonly map: string | null;
  /** In map units, and degrees: 0 is east, 90 north. */
  readonly position: { readonly x: number; readonly y: number; readonly z: number; readonly angle: number };
  readonly stats: PlayerStats;
  readonly kills: { readonly found: number; readonly total: number };
  /** Nearest first. */
  readonly things: readonly VisibleThing[];
  /** The message on screen, or null. */
  readonly message: string | null;
  /** 320 × 200 palette numbers, and which of the 14 palettes they're in. */
  readonly framebuffer: Uint8Array;
  readonly palette: number;
  /** What's wrong with the map, if the engine couldn't spawn all of it. */
  readonly problem: string | null;
}

/**
 * A saved game: how it started, and every input since. Not what happened,
 * which comes out the same again (Lesson 57's demos). `hash` is there to
 * check that it did. It's plain JSON.
 */
export interface Snapshot {
  readonly map: string;
  readonly skill: Skill;
  readonly nomonsters: boolean;
  /** What the player started with, or null for the game's usual. Without it, a replay would go wrong at the first shot. */
  readonly loadout: Loadout | null;
  readonly cmds: readonly TicCmd[];
  readonly hash: number;
}

/** How a game starts. */
type Start = Omit<Snapshot, 'cmds' | 'hash'>;

const DEGREES = 360 / 2 ** 32;
/** Half the view's width: it's 90 degrees across. */
const HALF_VIEW = 45;

/** Throws if `cmd` isn't something a player at the keyboard could do. An agent's could be anything, and one NaN would spread through the whole sim. */
export function checkCmd(cmd: TicCmd): void {
  const check = (name: keyof TicCmd, min: number, max: number): void => {
    const n = cmd[name];
    if (!Number.isInteger(n) || n < min || n > max) throw new RangeError(`${name} must be a whole number from ${min} to ${max}, not ${n}`);
  };
  check('forwardmove', -MAXPLMOVE, MAXPLMOVE);
  check('sidemove', -MAXPLMOVE, MAXPLMOVE);
  check('angleturn', -0x8000, 0x7fff);
  check('buttons', 0, 0x7f); // the top bit means a pause or a save (BT_SPECIAL)
}

function kindOf({ info, flags }: Mobj): VisibleThing['kind'] {
  if (flags & MF_CORPSE) return 'corpse';
  if (flags & MF_COUNTKILL || info.name === 'MT_SKULL') return 'monster';
  if (flags & MF_SPECIAL) return 'item';
  return flags & MF_MISSILE ? 'missile' : 'other';
}

/** What to look for things in: the parts of a `Game` it takes. */
type Scene = Pick<Game, 'level' | 'player' | 'world'>;

const bearingOf = (mo: Mobj, thing: Mobj): number => ((pointToAngle2(mo.x, mo.y, thing.x, thing.y) - mo.angle) | 0) * DEGREES;

/**
 * The things in front of the player with nothing solid between: the
 * monsters' own test for whether they can see you (`checkSight`), the other
 * way round. It can tell you more than the screen does: it takes no notice
 * of the light, so it finds things too dark to make out.
 */
function mobjsInView({ level, player, world }: Scene, wanted: (thing: Mobj) => boolean = () => true): Mobj[] {
  if (!level || !player || !world) return [];
  const { mo } = player;
  const seen: Mobj[] = [];
  for (const thing of world.thinkers) {
    if (!(thing instanceof Mobj) || thing === mo || thing.removed || thing.flags & MF_NOSECTOR || !wanted(thing)) continue;
    if (Math.abs(bearingOf(mo, thing)) <= HALF_VIEW && checkSight(level, mo, thing)) seen.push(thing);
  }
  return seen;
}

/** The live monsters in view: the game's own objects, so you can tell whether you've seen one before. */
export const monstersInView = (scene: Scene): Mobj[] => mobjsInView(scene, (thing) => kindOf(thing) === 'monster');

/** Everything in view (`mobjsInView`), described. Nearest first. */
export function thingsInView(scene: Scene): VisibleThing[] {
  const mo = scene.player?.mo;
  if (!mo) return [];
  return mobjsInView(scene)
    .map((thing) => ({
      type: thing.info.name,
      kind: kindOf(thing),
      distance: Math.hypot(thing.x - mo.x, thing.y - mo.y) / FRACUNIT,
      bearing: bearingOf(mo, thing),
      x: thing.x / FRACUNIT,
      y: thing.y / FRACUNIT,
    }))
    .sort((a, b) => a.distance - b.distance);
}

/** Everything drawn, loaded from the WAD once. */
interface Pictures {
  readonly renderer: Renderer;
  readonly textures: Textures;
  readonly playpal: Playpal;
  readonly font: Font;
  readonly bar: StatusBarGraphics;
  readonly title: TitlePictures;
  readonly intermission: IntermissionGraphics;
  readonly finale: FinaleGraphics;
}

export class HeadlessGame {
  /** The game being played. For looking at: anything you change here, a snapshot won't know about. */
  game: Game;
  private cmds: TicCmd[] = [];
  private readonly fb = new Framebuffer();

  private readonly wad: Wad;
  private readonly pictures: Pictures;
  private start: Start;

  /** Loads the WAD and starts a game. Our `D_DoomMain`: the WAD, the renderer, the sim, then the level. */
  constructor({ wad, map, skill = sk_medium, nomonsters = false, loadout = null }: HeadlessOptions) {
    this.wad = Wad.fromBuffer(wad);
    this.pictures = loadPictures(this.wad);
    this.start = { map: map.toUpperCase(), skill, nomonsters, loadout };
    this.game = this.newGame(this.start);
  }

  /** Runs one tic, and draws nothing. */
  tick(cmd: TicCmd): void {
    checkCmd(cmd);
    this.game.tick(cmd);
    this.cmds.push({ ...cmd });
  }

  /** Starts again from the same start, random numbers and all: the same input will do the same thing. */
  restart(): void {
    this.game = this.newGame(this.start);
    this.cmds = [];
  }

  /**
   * Runs `cmds` in turn, each for `n` tics, and returns what the player sees
   * after the last. Only that one is drawn, so many tics cost little more
   * than one. Our `D_DoomLoop`, without the clock: a tic is due when you say.
   */
  step(cmds: TicCmd | readonly TicCmd[], n = 1): Observation {
    const list = 'buttons' in cmds ? [cmds] : cmds;
    list.forEach(checkCmd);
    if (!Number.isInteger(n) || n < 1) throw new RangeError(`the number of tics must be whole, and at least 1, not ${n}`);
    for (const cmd of list) {
      for (let i = 0; i < n; i++) this.tick(cmd);
    }
    return this.observe();
  }

  /** What the player sees and knows now. Looking changes nothing. */
  observe(): Observation {
    const { game } = this;
    const { gamestate, map, world, problem } = game;
    const player = game.player!;
    const { x, y, z, angle } = player.mo;
    this.draw();
    return {
      tic: this.cmds.length,
      gamestate,
      map,
      position: { x: x / FRACUNIT, y: y / FRACUNIT, z: z / FRACUNIT, angle: angle * DEGREES },
      stats: playerStats(player),
      kills: { found: player.killcount, total: world!.totalkills },
      things: gamestate === 'level' ? thingsInView(game) : [],
      message: gamestate === 'level' ? game.hud.message : null,
      framebuffer: this.fb.pixels.slice(),
      palette: this.palette(),
      problem,
    };
  }

  /** The screen now, and the colours its numbers stand for: all a picture file needs. Drawn over by the next look. */
  screen(): { readonly framebuffer: Framebuffer; readonly palette: Playpal[number] } {
    this.draw();
    return { framebuffer: this.fb, palette: this.pictures.playpal[this.palette()]! };
  }

  /** The screen's hash, to compare with the browser's `framebufferHash()`. */
  screenHash(): number {
    this.draw();
    return this.fb.hash();
  }

  /** The whole sim as one number (`stateHash`): the same in two games, if they're in the same state. */
  hash(): number {
    return stateHash(this.game);
  }

  /** Saves the game: see `Snapshot`. */
  snapshot(): Snapshot {
    return { ...this.start, cmds: this.cmds.map((cmd) => ({ ...cmd })), hash: this.hash() };
  }

  /**
   * Goes back to a snapshot, from this game or another with the same
   * WAD, by playing it again from the start, undrawn: about a second for
   * five minutes of play. Throws, and stays where it is, if the replay ends
   * somewhere else: that takes another WAD, or a changed engine.
   */
  restore({ cmds, hash, ...start }: Snapshot): Observation {
    cmds.forEach(checkCmd);
    const game = this.newGame(start);
    for (const cmd of cmds) game.tick(cmd);
    if (stateHash(game) !== hash) throw new Error('restore: the replay came out different: is it the same WAD and engine?');
    this.game = game;
    this.start = start;
    this.cmds = cmds.map((cmd) => ({ ...cmd }));
    return this.observe();
  }

  private newGame({ map, skill, nomonsters, loadout }: Start): Game {
    const { wad, pictures } = this;
    const { textures, renderer } = pictures;
    const maps = listMaps(wad);
    if (!maps.includes(map)) throw new Error(`the WAD has no ${map}; it has ${maps.join(' ')}`);
    const game = new Game();
    game.pics = initPicAnimation(textures, renderer.flats);
    game.levels = { maps, load: (name) => loadLevel(wad, name), textureheight: (name) => textures.heightOf(name) };
    game.nomonsters = nomonsters;
    game.initNew(skill, map);
    if (loadout) applyLoadout(game, loadout);
    return game;
  }

  private palette(): number {
    return this.game.gamestate === 'demoscreen' ? 0 : playerPalette(this.game.player!);
  }

  /** Our `D_Display` (d_main.c): what the browser shell draws, less its menu, its melt and its debug views. */
  private draw(): void {
    const { game, fb, pictures } = this;
    const { renderer, textures } = pictures;
    if (game.gamestate === 'demoscreen') return game.title.drawer(fb, pictures.title);
    if (game.gamestate === 'intermission') return game.intermission.drawer(fb, pictures.intermission);
    if (game.gamestate === 'finale') return game.finale.drawer(fb, pictures.finale);
    const player = game.player!;
    fb.clear(STATUS_BAR_COLOR);
    renderer.translation = game.pics!.translation;
    renderer.skytexture = skyTextureNum(textures, game.map!);
    renderer.renderFrame(game.level!, setupFrame(player.mo, player.viewz), fb, {
      extralight: player.extralight,
      fixedcolormap: player.fixedcolormap,
      player: playerSpritesView(player),
    });
    game.statusbar.drawer(fb, pictures.bar, player);
    game.hud.drawer(fb, pictures.font, false);
  }
}

/** Loads the WAD's pictures. The slow part of starting: once per WAD is enough, however many games are played on it. */
function loadPictures(wad: Wad): Pictures {
  const textures = loadTextures(wad);
  const renderer = new Renderer(undefined, textures, loadColormap(wad.getLump('COLORMAP')), loadFlats(wad));
  renderer.sprites = initSprites(wad, sprnames);
  return {
    renderer,
    textures,
    playpal: loadPlaypal(wad.getLump('PLAYPAL')),
    font: loadFont(wad),
    bar: loadStatusBar(wad),
    title: loadTitlePictures(wad),
    intermission: loadIntermission(wad),
    finale: loadFinale(wad),
  };
}
