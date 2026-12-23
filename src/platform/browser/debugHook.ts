/// <reference types="vite/client" />
// The test hook: a small object on `window` that lets Playwright (and you, in
// the devtools console) drive the engine and read its state. Dev/test builds
// only.
import type { SfxName } from '../../core/audio';
import type { GameState, TicCmd } from '../../core/game';
import type { FrameStats } from '../../core/render';
import type { MonsterStatus, PlayerState, PlayerStats, ThingLinks } from '../../core/sim';
import type { MenuId, Options } from '../../core/ui';
import type { WadType } from '../../core/wad';

/** What the shell knows about the WAD it loaded. */
export interface WadSummary {
  name: string;
  type: WadType;
  lumps: number;
  maps: string[];
}

/**
 * What the shell draws: Lesson 13's automap, Lesson 11's test pattern, one
 * of Lesson 12's colour-lump views, Lesson 18's projection markers, the
 * 3D view (Lesson 19 on), Lesson 23's texture browser, or Lesson 29's
 * sprite browser.
 */
export const VIEWS = ['automap', 'test-pattern', 'palette', 'colormap', 'projection', '3d', 'textures', 'sprites'] as const;
export type View = (typeof VIEWS)[number];

/** The current view, and which of PLAYPAL's 14 palettes the screen is shown through. */
export interface ViewState {
  view: View;
  palette: number;
}

export interface McpDoomDebugHook {
  /** Resolves once the first frame is on screen and the startup WAD load has finished (or failed). */
  whenReady(): Promise<void>;
  /** FNV-1a of the current framebuffer's palette indices (see Framebuffer#hash). */
  framebufferHash(): number;
  /** The loaded WAD, or null if none is loaded. */
  wad(): WadSummary | null;
  /** The current view and palette number. */
  view(): ViewState;
  /** Switch view and redraw (like pressing V). */
  setView(view: View): void;
  /** Show the screen through palette n, 0–13 (like pressing [ or ]). */
  setPalette(n: number): void;
  /** The map shown on the automap, or null if none is loaded. */
  map(): string | null;
  /** What the game is showing: a level, the intermission, the finale or the title (Lesson 51a); and, in the intermission, the next map (null: the end) (Lesson 48a). */
  gamestate(): { gamestate: GameState; next: string | null };
  /** How far the demo playing has got, in tics, or null if none is (Lesson 57). */
  demo(): { tic: number; length: number } | null;
  /** The menu open, the item the skull is on, and the question showing instead of it, if any; or null with none open (Lesson 51a). */
  menu(): MenuShown | null;
  /** The settings the options menu changes (Lesson 51b). */
  options(): Options;
  /** Whether the page has hold of the mouse (a click on the 3D view takes it, Escape lets go) (Lesson 51b). */
  mouseLocked(): boolean;
  /**
   * Whether the browser lets us make a noise yet (Lesson 53a); the last 100
   * sounds the game asked for, and that were played, oldest first; and what
   * each channel is playing, how loud and where (Lesson 54).
   */
  audio(): { state: 'locked' | 'running'; asked: SfxName[]; played: SfxName[]; channels: ({ sfx: SfxName; volume: number; sep: number } | null)[] };
  /** The song the game wants, and the one that's playing, by lump: null for none, and until the page is unlocked (Lesson 55b); and what's playing it (Lesson 56b). */
  music(): { wanted: string | null; playing: string | null; synth: 'fm' | 'simple' | null };
  /** Whether the screen is melting: until it's done, tics go to the melt, not the game (Lesson 52a). */
  melting(): boolean;
  /** Start a new game on a map by name, the random numbers from the start, and reset the automap to its start view (like the map selector). */
  loadMap(name: string): void;
  /** Tics the game has run (`gametic`). */
  gametic(): number;
  /** The TicCmd the last tic ran with. */
  ticcmd(): TicCmd;
  /** Whether the main loop is paused (`?paused=1` starts it paused). */
  paused(): boolean;
  /** Stop running tics on the clock; frames still draw. */
  pause(): void;
  /** Run tics on the clock again, from now (the paused time is skipped). */
  resume(): void;
  /** Run exactly n tics now, with cmds built from the keys held now. */
  runTics(n: number): void;
  /** A snapshot of the player: their body's position, heights, facing and momentum, and their eyes (fixed point, BAM), or null with no level. */
  player(): PlayerState | null;
  /** The player's health, armour, kills, items and secrets found, and pickup flash left, or null with no level. */
  stats(): PlayerStats | null;
  /** The HUD's message on screen, or null (Lesson 49). */
  message(): string | null;
  /**
   * Put the player at (x, y), in whole map units, facing `angle` (BAM), at
   * rest with their feet on the floor there, and redraw. A debug teleport:
   * no collision, nothing triggered.
   */
  setPlayer(x: number, y: number, angle: number): void;
  /** Which subsector (BSP leaf) and sector the player is in, by index, or null with no level. */
  subsector(): PlayerLocation | null;
  /** Where the player's mobj is filed: its sector's and block's thing lists, and how many each holds (Lesson 35b), or null with no level. */
  playerLinks(): ThingLinks | null;
  /** The subsector indices the BSP walk visits from the player, front to back (culled ones left out), or null with no level. */
  visitOrder(): number[] | null;
  /**
   * The screen column edge (0–320) the map point (x, y), in whole map units,
   * lands on from the player's view, or null if it's out of view or no
   * level is loaded.
   */
  columnOf(x: number, y: number): number | null;
  /** Turn the 3D view's occlusion overlay (counters and open-column strip) on or off, and redraw (like C). */
  setClipOverlay(on: boolean): void;
  /** Stop the 3D view's BSP walk after n subsectors, or null for the whole walk, and redraw (like - and =). */
  setWalkLimit(n: number | null): void;
  /** Turn the 3D view's visplane fill and count on or off, and redraw (like L). */
  setPlanes(on: boolean): void;
  /** The level's spawned world: skill (0–4), live thinkers and the kill, item and secret totals, and the secrets found, or null with no level. */
  world(): WorldSummary | null;
  /** Play at skill n (0–4) and reload the current map, like K (which steps to the next). */
  setSkill(n: number): void;
  /** Turn the 3D view's map-things overlay (counts per skill) on or off, and redraw (like N). */
  setMobjOverlay(on: boolean): void;
  /** What the last 3D frame did, or null if none has been drawn. */
  frameStats(): FrameStats | null;
  /** The texture the browser shows, or null if the WAD has no textures. */
  texture(): TextureShown | null;
  /** Show texture n in the browser (wrapping, like ← →), and redraw. */
  setTexture(n: number): void;
  /** The sprite and frame the sprite browser shows, or null if the WAD has no sprites. */
  sprite(): SpriteShown | null;
  /** Show frame `frame` of sprite n in the browser (both wrapping, like ← → and ↑ ↓), and redraw. */
  setSprite(n: number, frame: number): void;
  /** Turn the automap's reveal-everything (vanilla's IDDT cheat) on or off, and redraw (like R on the automap). */
  setAutomapReveal(on: boolean): void;
  /** Turn the automap's trace overlay on or off, and redraw (like T on the automap). */
  setTraceOverlay(on: boolean): void;
  /** What a trace 2048 units straight ahead of the player crosses, nearest first (what the T overlay numbers), or null with no level. */
  trace(): TraceHit[] | null;
  /** Turn the automap's sight overlay on or off, and redraw (like S on the automap). */
  setSightOverlay(on: boolean): void;
  /** Every living monster and whether it can see the player (what the S overlay colours), or null with no level (Lesson 44). */
  sight(): SightShown[] | null;
  /** Every living monster: type, position (map units), state, whether it's awake and who it's after (Lesson 46c), in thinker order; null with no level (Lesson 45). */
  monsters(): MonsterStatus[] | null;
  /** Give player 1 power-up `power` (`pw_*`), as picking it up would, and redraw: our IDBEHOLD cheat. Ignored for an unknown number or with no level. */
  givePower(power: number): void;
  /** Turn god mode on (with 100 health) or off (Lesson 47). Ignored when dead. A new or restarted level turns it off. */
  setGodMode(on: boolean): void;
  /**
   * Give player 1 weapon `weapon` (`wp_*`) as picking it up off the floor
   * would (2 clips of its ammo, and a switch to it if it's new), and redraw.
   * Ignored for an unknown number or with no level (Lesson 43a).
   */
  giveWeapon(weapon: number): void;
  /**
   * Player 1's two psprites, weapon then flash: each one's state by name
   * (null when off), tics left, and screen position (fixed), or null with
   * no level (Lesson 42a).
   */
  psprites(): PspriteShown[] | null;
}

/** The open menu as the hook shows it. */
export interface MenuShown {
  menu: MenuId;
  item: number;
  message: string | null;
}

/** One psprite as the hook shows it. */
export interface PspriteShown {
  state: string | null;
  tics: number;
  sx: number;
  sy: number;
}

/**
 * One crossing of the trace overlay's trace (Lesson 41), `frac` fixed (0 at
 * the player, FRACUNIT at the far end): a line by number, or a thing by its
 * type (`mobjtype_t`) and where it stands, in map units.
 */
export type TraceHit =
  | { kind: 'line'; line: number; frac: number }
  | { kind: 'thing'; type: number; x: number; y: number; frac: number };

/** One monster in the sight overlay (Lesson 44): its type (`mobjtype_t`), where it stands in map units, and whether it sees the player. */
export interface SightShown {
  type: number;
  x: number;
  y: number;
  sees: boolean;
}

/** What `Game.loadLevel` spawned (Lesson 35a). */
export interface WorldSummary {
  skill: number;
  thinkers: number;
  totalkills: number;
  totalitems: number;
  /** The level's secret sectors (`totalsecret`), and how many player 1 has found (`secretcount`). */
  totalsecret: number;
  secretcount: number;
}

/** The sprite browser's place: frame `frame` of `numframes`, of sprite number `index` of `count`. */
export interface SpriteShown {
  index: number;
  name: string;
  frame: number;
  numframes: number;
  count: number;
}

/** The texture browser's place: texture number `index` of `count`. */
export interface TextureShown {
  index: number;
  name: string;
  count: number;
}

/** Where the player is in the level's BSP tree (`R_PointInSubsector`). */
export interface PlayerLocation {
  subsector: number;
  sector: number;
}

declare global {
  interface Window {
    __mcpDoom?: McpDoomDebugHook;
  }
}

export function installDebugHook(hook: McpDoomDebugHook): void {
  if (import.meta.env.DEV) window.__mcpDoom = hook;
}
