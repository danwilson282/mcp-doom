// Browser entry point: our equivalent of the original's i_main.c / i_video.c
// layer. It owns the canvas and the WAD bytes; core owns everything drawn.
import { type GenMidi, loadSong, loadSound, parseGenMidi, SoundChannels, type SfxName } from '../../core/audio';
import { Game, loadDemo, type PlayableDemo, scaleMouse, type Skill, SKILLS, TicCmdBuilder } from '../../core/game';
import { type Level, loadLevel } from '../../core/map/Level';
import { pointInSubsector, renderBspNode } from '../../core/render/bsp';
import {
  drawClipOverlay,
  drawMobjOverlay,
  drawPlaneOverlay,
  drawColormapGrid,
  drawPaletteSwatch,
  drawProjection,
  drawSpriteBrowser,
  drawTextureBrowser,
  STATUS_BAR_COLOR,
} from '../../core/render/debugViews';
import { loadFlats } from '../../core/render/flats';
import { Framebuffer } from '../../core/render/Framebuffer';
import { type Colormaps, loadColormap, loadPlaypal, NUMPALETTES, type Playpal } from '../../core/render/palette';
import { type FrameStats, Renderer } from '../../core/render/Renderer';
import { skyTextureNum } from '../../core/render/sky';
import { initSprites, type Sprites } from '../../core/render/sprites';
import { drawTestPattern } from '../../core/render/testPattern';
import { loadTextures, type Textures } from '../../core/render/textures';
import { initViewTables, pointToX, setupFrame, type ViewSetup } from '../../core/render/view';
import { drawViewBorder, loadViewBorder, type ViewBorder, viewWindow, type ViewWindow } from '../../core/render/viewWindow';
import { CF_GODMODE, countMapThings, givePower, giveWeapon, isPowerType, isWeaponType, type MapThingCounts, monsterStatus, placePlayer, type Player, playerSpritesView, playerState, playerStats, PST_DEAD, pw_allmap, S_NULL, sprnames, states, thingLinks, toggleGodMode } from '../../core/sim';
import { initPicAnimation } from '../../core/sim/specials/animations';
import { FRACUNIT } from '../../core/math/fixed';
import {
  type AutomapControls,
  automapTicker,
  type AutomapView,
  createAutomapView,
  drawAutomap,
  F_PANINC,
  M_ZOOMIN,
  M_ZOOMOUT,
  sightLines,
  toggleFollow,
  toggleSightOverlay,
  toggleSubsectorHighlight,
  toggleTraceOverlay,
  toggleVisitOrder,
  traceAhead,
  zoomOutFull,
} from '../../core/ui/automap';
import { type FinaleGraphics, loadFinale } from '../../core/ui/finale';
import { type Font, loadFont } from '../../core/ui/font';
import { type IntermissionGraphics, loadIntermission } from '../../core/ui/intermission';
import { loadMenuGraphics, type MenuGraphics } from '../../core/ui/menu';
import { playerPalette } from '../../core/ui/screenFlash';
import { loadStatusBar, ST_Y, type StatusBarGraphics } from '../../core/ui/statusbar';
import { loadTitlePictures, type TitlePictures } from '../../core/ui/title';
import { Wipe } from '../../core/ui/wipe';
import { engineBanner } from '../../core/version';
import { listMaps, Wad } from '../../core/wad';
import { SoundPlayer } from './audio';
import { blit, buildPaletteLut, palette332 } from './blit';
import { installDebugHook, type View, VIEWS, type WadSummary } from './debugHook';
import { KeyboardInput, MouseInput, toKeyEvent } from './input';
import { MainLoop } from './loop';
import { MusicPlayer } from './music';
import { PLAY_BINDINGS, playing } from './play/playing';
import { fitCanvas } from './scale';
import { Sequencer } from './sequencer';
import { SimpleSynth } from './simpleSynth';
import { connectFmSynth, type FmSynth } from './opl/fmSynth';
import workletUrl from './opl/worklet?worker&url';
import { overlayText, RateMeter } from './ticOverlay';

const DEFAULT_WAD = 'freedoom2.wad';

const canvas = document.querySelector<HTMLCanvasElement>('#screen')!;
const status = document.querySelector<HTMLElement>('#status')!;
const mapSelect = document.querySelector<HTMLSelectElement>('#map')!;
/** On the page for playing (play/playing.ts): how to play, shown when a game isn't going on. */
const help = document.querySelector<HTMLElement>('#help');
const ticsOverlay = document.querySelector<HTMLElement>('#tics')!;
const ctx = canvas.getContext('2d')!;

// --- The screen: core's framebuffer, and the RGBA image it's blitted into ---
const fb = new Framebuffer();
canvas.width = fb.width;
canvas.height = fb.height;
const image = ctx.createImageData(fb.width, fb.height);
const imageWords = new Uint32Array(image.data.buffer); // 1 word = 1 RGBA pixel

// --- Colour: the WAD's PLAYPAL and COLORMAP, once loaded ---
let playpal: Playpal | null = null;
let colormaps: Colormaps | null = null;
let paletteNum = 0;
let lut = buildPaletteLut(palette332()); // stand-in until a WAD's PLAYPAL is loaded

/** Our I_SetPalette: rebuild the index → RGBA table. Costs 256 entries, not 64,000 pixels. */
function setPalette(n: number): void {
  paletteNum = ((n % NUMPALETTES) + NUMPALETTES) % NUMPALETTES; // wraps both ways
  lut = buildPaletteLut(playpal?.[paletteNum] ?? palette332());
  showStatus();
  present(); // the framebuffer is untouched: only what its indices mean has changed
}

// --- What's on screen: the automap, or one of the debug views ---
const params = new URLSearchParams(playing.wad ? '' : location.search);

// --- The game: time, the level, the player and the map's things (core's g_game) ---
const game = new Game();
// ?skill=1–5 picks the skill (default 3, Hurt me plenty); K steps through them.
game.skill = SKILLS[Number(params.get('skill')) - 1] ?? game.skill;
// ?nomonsters=1: vanilla's -nomonsters, a level with no monsters in it.
game.nomonsters = params.get('nomonsters') === '1';
/** The browser's audio, once the page may use it. */
let audioContext: AudioContext | null = null;
/** The speakers. `?sound=0` never turns them on. */
const speakers = new SoundPlayer(() => (audioContext = new AudioContext()));
/** What's playing on them, and how loud. */
const channels = new SoundChannels(speakers);
const soundOn = params.get('sound') !== '0';
/** The WAD's instruments, or null if it has none. */
let genMidi: GenMidi | null = null;
/** The FM synth that plays them, once it's asked for: loading, then ready, or null if the browser can't. `?synth=simple` never asks. */
let fmSynth: FmSynth | 'loading' | null | undefined = params.get('synth') === 'simple' ? null : undefined;
let synthInUse: 'fm' | 'simple' | null = null;
/** The music, on the same speakers. `?music=0` leaves it out. */
const musicPlayer = new MusicPlayer(() => {
  const ctx = audioContext;
  if (!ctx || speakers.state === 'locked') return null;
  if (genMidi && fmSynth === undefined) {
    fmSynth = 'loading';
    connectFmSynth(ctx, ctx.destination, workletUrl).then(
      (synth) => (fmSynth = synth),
      (err: unknown) => {
        console.warn('no FM synth, so the simple one:', err);
        fmSynth = null;
      },
    );
  }
  if (genMidi && fmSynth === 'loading') return null; // we'll be asked again
  const fm = genMidi && typeof fmSynth === 'object' ? fmSynth : null;
  if (genMidi) fm?.load(genMidi);
  synthInUse = fm ? 'fm' : 'simple';
  return new Sequencer(fm ?? new SimpleSynth(ctx, ctx.destination), () => ctx.currentTime);
});
/** The last sounds asked for and played, for the debug hook. */
const asked: SfxName[] = [];
const played: SfxName[] = [];

/** Plays what the last tic asked for, and moves what's playing. */
function playSounds(): void {
  asked.push(...game.sounds.map(({ sfx }) => sfx));
  played.push(...channels.hear(game));
  for (const list of [asked, played]) if (list.length > 100) list.splice(0, list.length - 100);
}

let view: View = VIEWS.find((v) => v === params.get('view')) ?? (playing.wad ? '3d' : 'automap');

// --- The level being played, and what the automap is looking at ---
let level: Level | null = null;
/** Why the map is missing things, if spawning them failed: shown after the map name. */
let thingsProblem = '';
/** What the map spawns at each skill, for the map-things overlay (indexed by skill). */
let skillCounts: MapThingCounts[] = [];
let mapName: string | null = null;
let automap: AutomapView | null = null;

// --- The 3D view's projection tables, for the default screen size: the debug views always use these ---
const viewTables = initViewTables();
let renderer = new Renderer(viewTables);

// --- The size of the 3D view, from the options (Lesson 51b), and the border round a small one ---
let border: ViewBorder | null = null;

/** Picks up the border's pictures if the WAD has them (a PWAD often doesn't); without them it's plain grey. */
function loadBorder(parsed: Wad): string {
  try {
    border = loadViewBorder(parsed, listMaps(parsed).some((map) => map.startsWith('MAP')));
    return '';
  } catch (err) {
    border = null;
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Whether a debug overlay wants the rows under a full-width view. */
const debugRows = (): boolean => view === '3d' && (clipOverlay || planesOn || mobjOverlay);

/**
 * Where the 3D view goes. If its size has changed, the renderer's tables are
 * worked out again, here at the start of a frame and not in the menu, when a
 * frame may be half drawn (vanilla's `setsizeneeded`).
 */
function sizeView(): ViewWindow {
  const at = viewWindow(debugRows() ? 10 : game.options.screenblocks);
  const { viewwidth, viewheight } = renderer.tables;
  if (at.width !== viewwidth || at.height !== viewheight) renderer = renderer.resized(initViewTables(at.width, at.height));
  return at;
}

// --- The 3D view's occlusion debugging (Lesson 20): C shows the overlay, - and = cut the walk short ---
let clipOverlay = false;
let walkLimit: number | null = null;
let frameStats: FrameStats | null = null;

// --- The 3D view's visplane debugging (Lesson 26): L fills each floor and ceiling in its own colour ---
let planesOn = params.get('planes') === '1';

// --- The automap's reveal (vanilla's IDDT `cheating`): on unless R turns it off (Lesson 40d) ---
let revealMap = !playing.wad && params.get('reveal') !== '0';

/** Show every line (on), or only those seen and, with the computer map, the rest in grey (off), and redraw. */
function setAutomapReveal(on: boolean): void {
  revealMap = on;
  render();
}

// --- The weapon over the 3D view (Lesson 42a): on unless ?weapon=0, which the earlier specs use to compare frames with core's renders of the world alone ---
const weaponShown = params.get('weapon') !== '0';

// --- The HUD (Lesson 49): the game's messages and the automap's title, in the WAD's font, and the status bar (Lesson 50). ?hud=0 turns both off, for the earlier specs, as ?weapon=0; ?statusbar=0 only the bar ---
const hudShown = params.get('hud') !== '0';
const barShown = hudShown && params.get('statusbar') !== '0';
let font: Font | null = null;
let barGraphics: StatusBarGraphics | null = null;

/** Picks up the font if the WAD has one (a PWAD often doesn't); without it, no text is drawn. */
function loadHudFont(parsed: Wad): string {
  try {
    font = loadFont(parsed);
    return '';
  } catch (err) {
    font = null;
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Picks up the status bar's pictures if the WAD has them (a PWAD often doesn't); without them, there's no bar. */
function loadBarGraphics(parsed: Wad): string {
  try {
    barGraphics = loadStatusBar(parsed);
    return '';
  } catch (err) {
    barGraphics = null;
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

// --- The title and the menus (Lesson 51a). A URL that asks for a ?map or a ?view goes straight to a level, as the earlier specs do ---
const titleWanted = !params.has('map') && !params.has('view');
let titlePictures: TitlePictures | null = null;
let menuGraphics: MenuGraphics | null = null;

/** Picks up the title and the menus' pictures if the WAD has them (a PWAD often doesn't); without them there's neither. */
function loadFrontEnd(parsed: Wad): string {
  try {
    titlePictures = loadTitlePictures(parsed);
    menuGraphics = loadMenuGraphics(parsed);
    return '';
  } catch (err) {
    titlePictures = null;
    menuGraphics = null;
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

// --- The screens between levels (Lesson 52b) and at the end of an episode (Lesson 52c) ---
let intermissionGraphics: IntermissionGraphics | null = null;
let finaleGraphics: FinaleGraphics | null = null;

/** Picks up their pictures if the WAD has them (a PWAD often doesn't); without them the finished level stays on screen. */
function loadEndScreens(parsed: Wad): string {
  try {
    intermissionGraphics = loadIntermission(parsed);
    finaleGraphics = loadFinale(parsed);
    return '';
  } catch (err) {
    intermissionGraphics = null;
    finaleGraphics = null;
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

// --- The 3D view's map-things overlay (Lesson 35a): N shows the counts per skill, K changes skill ---
let mobjOverlay = params.get('mobjs') === '1';

function setMobjOverlay(on: boolean): void {
  mobjOverlay = on;
  render();
}

/**
 * Plays at `skill` from now on and reloads the map, so its things are
 * spawned again for it. (Vanilla only changes skill with a new game.)
 */
function setSkill(skill: number): void {
  game.skill = SKILLS[((skill % SKILLS.length) + SKILLS.length) % SKILLS.length]!;
  if (mapName) loadMap(mapName);
  showStatus();
}

// --- The wall textures (R_InitTextures), and which one the texture browser shows (Lesson 23) ---
let textures: Textures | null = null;
let textureNum = 0;

function setTexture(n: number): void {
  if (!textures) return;
  const count = textures.textures.length;
  textureNum = ((n % count) + count) % count; // wraps both ways
  render();
}

/**
 * The texture browser's keys: ← → one texture, ↑ ↓ ten. Returns true if
 * the key was one of them (so the player doesn't walk).
 */
function textureKeyDown(code: string): boolean {
  if (view !== 'textures' || !textures) return false;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -10, ArrowDown: 10 }[code];
  if (step === undefined) return false;
  setTexture(textureNum + step);
  return true;
}

// --- The sprites (R_InitSprites), and which frame the sprite browser shows (Lesson 29) ---
let sprites: Sprites | null = null;
let spriteNum = 0;
let spriteFrame = 0;

/** Wraps n into 0..count-1 both ways (0 if count is 0). */
const wrap = (n: number, count: number): number => (count === 0 ? 0 : ((n % count) + count) % count);

function setSprite(n: number, frame: number): void {
  if (!sprites) return;
  spriteNum = wrap(n, sprites.defs.length);
  spriteFrame = wrap(frame, sprites.defs[spriteNum]!.frames.length);
  render();
}

/**
 * The sprite browser's keys: ← → one sprite (back to frame A), ↑ ↓ one
 * frame. Returns true if the key was one of them (so the player doesn't walk).
 */
function spriteKeyDown(code: string): boolean {
  if (view !== 'sprites' || !sprites) return false;
  if (code === 'ArrowLeft' || code === 'ArrowRight') setSprite(spriteNum + (code === 'ArrowLeft' ? -1 : 1), 0);
  else if (code === 'ArrowUp' || code === 'ArrowDown') setSprite(spriteNum, spriteFrame + (code === 'ArrowUp' ? -1 : 1));
  else return false;
  return true;
}

/** This frame's viewpoint (R_SetupFrame): from the player's body, at the eyes, `viewz`, which calcHeight set this tic. */
function viewFrom(player: Player): ViewSetup {
  return setupFrame(player.mo, player.viewz);
}

// --- The melt between screens (Lesson 52a). ?wipe=0 turns it off. With ?paused=1 it's off unless ?wipe=1: the specs that step the game by hand count its tics ---
const wipesOn = params.get('wipe') === '1' || (params.get('wipe') !== '0' && !params.has('paused'));
/** The melt going on, or null. The game stands still for it. */
let wipe: Wipe | null = null;

/** Whether the view is one of the debug pictures, which have nothing to do with what the game is showing. */
const debugView = (): boolean => game.gamestate !== 'demoscreen' && view !== '3d' && view !== 'automap';

/**
 * Draws what the game is showing into the framebuffer (core's job), the
 * menu over it, then shows it. Our `D_Display` (d_main.c).
 */
function render(): void {
  if (!wipe) {
    // Something new to show? Keep what's on screen now, draw the new, and melt from one to the other.
    const start = wipesOn && game.wipes && !debugView() ? new Framebuffer(fb.width, fb.height, fb.pixels.slice()) : null; // wipe_StartScreen
    if (game.gamestate === 'demoscreen' && titlePictures) game.title.drawer(fb, titlePictures); // D_PageDrawer
    else if (game.gamestate === 'intermission' && intermissionGraphics && !debugView()) game.intermission.drawer(fb, intermissionGraphics); // WI_Drawer
    else if (game.gamestate === 'finale' && finaleGraphics && !debugView()) game.finale.drawer(fb, finaleGraphics); // F_Drawer
    else renderView();
    game.wiped();
    if (start) wipe = new Wipe(start, fb, game.rng); // wipe_EndScreen
  }
  if (help) help.hidden = game.gamestate === 'level' && !game.menu.active;
  wipe?.drawer(fb);
  if (menuGraphics) game.menu.drawer(fb, menuGraphics); // M_Drawer: "menus go directly to the screen"
  present();
}

/** The current view of the level, or a debug view, with the status bar and HUD. */
function renderView(): void {
  if (view === 'automap' && level && automap) {
    const allmap = (game.player?.powers[pw_allmap] ?? 0) !== 0;
    drawAutomap(fb, level, automap, game.player?.mo ?? null, revealMap, allmap);
  }
  else if (view === 'projection' && level && game.player) {
    const room = game.player.mo.subsector.sector;
    drawProjection(fb, viewTables, viewFrom(game.player), level, room);
  }
  else if (view === 'projection') fb.clear(0); // no map loaded
  else if (view === '3d' && level && game.player) {
    const at = sizeView();
    fb.clear(STATUS_BAR_COLOR); // the renderer draws only the view window above it
    if (border) drawViewBorder(fb, border, at);
    const options = {
      ...(walkLimit === null ? {} : { maxSubsectors: walkLimit }),
      visplanes: planesOn,
      fixedcolormap: game.player.fixedcolormap, // R_SetupFrame: light amplification, invulnerability
      extralight: game.player.extralight, // R_SetupFrame: the muzzle flash
      ...(weaponShown ? { player: playerSpritesView(game.player) } : {}),
    };
    frameStats = renderer.renderFrame(level, viewFrom(game.player), fb.subview(at.x, at.y), options);
    // One overlay at a time in the status-bar rows: occlusion wins, then visplanes.
    if (clipOverlay) {
      const totals = { subsectors: level.subsectors.length, segs: level.segs.length };
      drawClipOverlay(fb, viewTables.viewheight, frameStats, totals, renderer.solidsegs, walkLimit ?? undefined);
    } else if (planesOn) drawPlaneOverlay(fb, viewTables.viewheight, frameStats);
    else if (mobjOverlay) {
      const links = thingLinks(level, game.player.mo);
      drawMobjOverlay(fb, viewTables.viewheight, game.skill, skillCounts, game.world?.thinkers.size ?? 0, links);
    }
  }
  else if (view === '3d') fb.clear(0); // no map loaded
  else if (view === 'textures' && textures) drawTextureBrowser(fb, textures, textureNum);
  else if (view === 'textures') fb.clear(0); // no TEXTURE1 to show
  else if (view === 'sprites' && sprites) drawSpriteBrowser(fb, sprites, spriteNum, spriteFrame);
  else if (view === 'sprites') fb.clear(0); // no S_START..S_END to show
  else if (view === 'automap') fb.clear(0); // no map loaded
  else if (view === 'palette') drawPaletteSwatch(fb);
  else if (view === 'colormap' && colormaps) drawColormapGrid(fb, colormaps);
  else if (view === 'colormap') fb.clear(0); // no COLORMAP to show
  else drawTestPattern(fb);
  // ST_Drawer: under the 3D view, unless it fills the screen, or the automap. The 3D view's debug overlays use the same rows.
  const barRows = view === 'automap' || (view === '3d' && !debugRows() && game.options.screenblocks < 11);
  if (barShown && barGraphics && level && game.player && barRows) {
    game.statusbar.drawer(fb, barGraphics, game.player);
  }
  // HU_Drawer, over the view.
  if (hudShown && font && level && game.gamestate === 'level' && (view === '3d' || view === 'automap')) {
    game.hud.drawer(fb, font, view === 'automap');
  }
}

function setClipOverlay(on: boolean): void {
  clipOverlay = on;
  render();
}

function setPlanes(on: boolean): void {
  planesOn = on;
  render();
}

function setWalkLimit(n: number | null): void {
  walkLimit = n === null ? null : Math.max(0, n);
  render();
}

/**
 * The 3D view's debug keys: C toggles the occlusion overlay; - stops the
 * walk one subsector sooner (and shows the overlay, which explains the
 * black); = one later, back to the whole walk once that fills the screen;
 * L toggles the visplane fill and count; N the map-things overlay.
 * Returns true if the key was one of them.
 */
function occlusionKeyDown(code: string): boolean {
  if (view !== '3d') return false;
  if (code === 'KeyC') setClipOverlay(!clipOverlay);
  else if (code === 'KeyL') setPlanes(!planesOn);
  else if (code === 'KeyN') setMobjOverlay(!mobjOverlay);
  else if (code === 'Minus') {
    clipOverlay = true;
    setWalkLimit((walkLimit ?? frameStats?.subsectors ?? 0) - 1);
  } else if (code === 'Equal' && walkLimit !== null) {
    setWalkLimit(walkLimit + 1);
    if (frameStats?.full) setWalkLimit(null); // the walk ended on its own: no limit needed
  } else return false;
  return true;
}

function setView(next: View): void {
  view = next;
  wipe = null; // a melt under way is to the old view
  showStatus();
  render();
}

/** Our I_FinishUpdate: indices → RGBA → canvas. */
function present(): void {
  blit(fb, lut, imageWords);
  ctx.putImageData(image, 0, 0);
}

/** Size the canvas element to the largest crisp, whole-number scale. */
function resize(): void {
  const fit = fitCanvas(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  canvas.style.width = `${fit.cssWidth}px`;
  canvas.style.height = `${fit.cssHeight}px`;
}

// --- The WAD: fetched from /wads/ by the dev server, or dropped onto the page ---
let parsedWad: Wad | null = null;
let wad: WadSummary | null = null;
let wadStatus = 'loading…';

/** What the status line says when no level is being played. */
function gamestateText(): string {
  if (game.gamestate === 'demoscreen') return ' stopped: the title';
  return game.gamestate === 'level' ? '' : ` finished: next, ${game.next ?? 'the end'}`;
}

/** The status line: the WAD, then the map, view and palette. */
function showStatus(text = wadStatus): void {
  wadStatus = text;
  if (playing.wad) {
    status.hidden = wad !== null; // only what stops you playing
    status.textContent = text;
    return;
  }
  const map = mapName ? ` · ${mapName}${thingsProblem}${gamestateText()}` : '';
  const colour = playpal ? `palette ${paletteNum}` : 'stand-in palette';
  status.textContent = `${engineBanner()} · ${text}${map} · skill ${game.skill + 1} · view ${view} · ${colour}`;
}

/** A demo for the title screen. One we can't play is left out, with a note in the console saying why. */
function findDemo(wadLoaded: Wad, name: string): PlayableDemo | null {
  if (wadLoaded.findLumpIndex(name) < 0) return null;
  try {
    return loadDemo(wadLoaded, name);
  } catch (err) {
    console.info(err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** Tells the game where its levels come from: the WAD just loaded. */
function setLevelSource(wadLoaded: Wad): void {
  // The sim measures wall textures too (raise to texture: textureheight[]).
  const wallTextures = textures;
  game.levels = {
    maps: listMaps(wadLoaded),
    load: (map) => loadLevel(wadLoaded, map),
    demo: (name) => findDemo(wadLoaded, name),
    ...(wallTextures ? { textureheight: (texture: string) => wallTextures.heightOf(texture) } : {}),
  };
}

/** Starts a new game on a map (our G_InitNew), at the skill chosen. */
function loadMap(name: string): void {
  if (!parsedWad) return;
  game.menu.close();
  wipe = null; // melt to this instead
  game.stopDemo(); // before we read the skill: the demo has its own
  try {
    game.initNew(game.skill, name.toUpperCase());
    followLevel();
  } catch (err) {
    level = null;
    automap = null;
    mapName = null;
    showStatus(`${wadStatus} · ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
  render();
}

/**
 * The game has loaded a level (a new game, the next map, or the same one
 * again after a death): point the views at it. An unknown thing type
 * (vanilla quits) is a note in the status line, and the things after it are
 * missing.
 */
function followLevel(): void {
  level = game.level;
  mapName = game.map;
  if (!level || !mapName) return;
  const { things } = level;
  thingsProblem = game.problem ? ` · ${game.problem}` : '';
  skillCounts = thingsProblem ? [] : SKILLS.map((skill) => countMapThings(things, skill));
  // G_DoLoadLevel: the map's sky (Lesson 28); -1 (none) if the WAD lacks it.
  renderer.skytexture = textures ? skyTextureNum(textures, mapName) : -1;
  // AM_LevelInit. The map ends where the status bar starts, if there is one.
  automap = createAutomapView(level, fb.width, barShown && barGraphics ? ST_Y : fb.height);
  mapSelect.value = mapName;
  showStatus();
}

/** Fills the map selector with the WAD's maps. */
function listMapsInSelector(maps: string[]): void {
  mapSelect.replaceChildren(...maps.map((m) => new Option(m, m)));
  mapSelect.disabled = maps.length === 0;
}

/**
 * Picks up PLAYPAL and COLORMAP if the WAD has usable ones. A PWAD often has
 * neither (it relies on the IWAD's), so a missing or short lump is a note in
 * the status line, not a failed load.
 */
function loadColourLumps(parsed: Wad): string {
  const problems: string[] = [];
  try {
    playpal = loadPlaypal(parsed.getLump('PLAYPAL'));
  } catch (err) {
    playpal = null;
    problems.push(err instanceof Error ? err.message : String(err));
  }
  try {
    colormaps = loadColormap(parsed.getLump('COLORMAP'));
  } catch (err) {
    colormaps = null;
    problems.push(err instanceof Error ? err.message : String(err));
  }
  renderer.colormaps = colormaps; // the 3D view's wall lighting (Lesson 25); null: full bright
  return problems.map((p) => ` · ${p}`).join('');
}

/**
 * Picks up the wall textures if the WAD has them (a PWAD often doesn't), and
 * opens the browser on `?texture=NAME` if it names one.
 */
function loadWallTextures(parsed: Wad): string {
  try {
    textures = loadTextures(parsed);
    textureNum = Math.max(0, textures.checkNumForName(params.get('texture') ?? '-'));
    renderer.textures = textures; // the 3D view's walls (Lesson 24)
    return '';
  } catch (err) {
    textures = null;
    renderer.textures = null; // flat debug colours instead
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

/**
 * Indexes the sprites if the WAD has S_START..S_END (a PWAD often doesn't),
 * and opens the browser on `?sprite=NAME&frame=LETTER` if they name one.
 */
function loadSprites(parsed: Wad): string {
  try {
    sprites = initSprites(parsed, sprnames);
    renderer.sprites = sprites; // the 3D view's things (Lesson 30)
    const frame = (params.get('frame') ?? 'A').toUpperCase().charCodeAt(0) - 'A'.charCodeAt(0);
    spriteNum = Math.max(0, sprnames.indexOf((params.get('sprite') ?? '').toUpperCase()));
    spriteFrame = frame >= 0 && frame < sprites.defs[spriteNum]!.frames.length ? frame : 0;
    return '';
  } catch (err) {
    sprites = null;
    renderer.sprites = null; // no things drawn
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Picks up the floor and ceiling flats if the WAD has F_START..F_END (a PWAD often doesn't). */
function loadFloorFlats(parsed: Wad): string {
  try {
    renderer.flats = loadFlats(parsed); // the 3D view's floors and ceilings (Lesson 27)
    return '';
  } catch (err) {
    renderer.flats = null; // floors and ceilings stay black
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

/**
 * The WAD's animated walls and floors (our P_InitPicAnims): the game
 * rewrites the translation tables each tic, and the renderer draws through
 * the same tables. Needs the textures and flats loaded first.
 */
function loadPicAnims(): string {
  try {
    game.pics = initPicAnimation(textures, renderer.flats);
    renderer.translation = game.pics.translation;
    return '';
  } catch (err) {
    game.pics = null; // nothing animates
    renderer.translation = null;
    return ` · ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** The instruments the WAD's music is played on. Null, and the simple synth, if it has none or they're broken. */
function loadInstruments(parsed: Wad): GenMidi | null {
  if (parsed.findLumpIndex('GENMIDI') < 0) return null;
  try {
    return parseGenMidi(parsed.getLump('GENMIDI'));
  } catch (err) {
    console.warn('GENMIDI:', err);
    return null;
  }
}

/** Hands the bytes to core. A bad file is reported, never thrown. */
function loadWad(name: string, buffer: ArrayBuffer): void {
  try {
    const parsed = Wad.fromBuffer(buffer);
    parsedWad = parsed;
    wad = { name, type: parsed.header.type, lumps: parsed.lumps.length, maps: listMaps(parsed) };
    const maps = `${wad.maps.length} map${wad.maps.length === 1 ? '' : 's'}`;
    const problems = loadColourLumps(parsed) + loadWallTextures(parsed) + loadFloorFlats(parsed) + loadPicAnims() + loadSprites(parsed) + loadHudFont(parsed) + loadBarGraphics(parsed) + loadFrontEnd(parsed) + loadBorder(parsed) + loadEndScreens(parsed);
    setLevelSource(parsed);
    channels.stopAll();
    speakers.load((sfx) => loadSound(parsed, sfx));
    genMidi = loadInstruments(parsed);
    musicPlayer.load((lump) => loadSong(parsed, lump));
    level = null;
    automap = null;
    mapName = null;
    listMapsInSelector(wad.maps);
    showStatus(`${name} · ${wad.type} · ${wad.lumps} lumps · ${maps}${problems}`);
    setPalette(0);
    // ?map=MAP07 picks the starting map; otherwise the WAD's first.
    const wanted = params.get('map')?.toUpperCase();
    const first = wad.maps.find((m) => m === wanted) ?? wad.maps[0];
    if (first && titleWanted && titlePictures) {
      game.menu.close();
      wipe = null;
      game.startTitle(); // D_StartTitle
      render();
    } else if (first) loadMap(first);
    else render();
  } catch (err) {
    wad = null;
    showStatus(`${name}: not a WAD (${err instanceof Error ? err.message : String(err)})`);
  }
}

async function fetchWad(name: string): Promise<void> {
  const response = await fetch(`/wads/${encodeURIComponent(name)}`);
  // A missing file falls through to Vite's index.html (status 200), so check
  // the type: our wads/ middleware is the only thing serving octet-stream.
  if (!response.ok || response.headers.get('Content-Type') !== 'application/octet-stream') {
    showStatus(`no ${name} in wads/: drop a WAD onto the page`);
    return;
  }
  loadWad(name, await response.arrayBuffer());
}

document.body.addEventListener('dragover', (e) => e.preventDefault()); // allows dropping
document.body.addEventListener('drop', (e) => {
  e.preventDefault(); // otherwise the browser navigates to the file
  const file = e.dataTransfer?.files[0];
  if (file) void file.arrayBuffer().then((buffer) => loadWad(file.name, buffer));
});

mapSelect.addEventListener('change', () => {
  loadMap(mapSelect.value);
  mapSelect.blur(); // give the arrow keys back to the automap
});

// --- Time and input: the game, fed one TicCmd per tic by the main loop ---
const input = playing.wad ? new KeyboardInput(PLAY_BINDINGS) : new KeyboardInput();
const mouse = new MouseInput();
const cmdBuilder = new TicCmdBuilder();
const meter = new RateMeter();

/**
 * Automap keys held now, by `KeyboardEvent.code`: the zoom keys, and the
 * arrows while not following (then the automap takes them from the game,
 * as vanilla's AM_Responder does).
 */
const automapKeys = new Set<string>();
const ZOOM_IN_KEYS = ['Equal', 'NumpadAdd'];
const ZOOM_OUT_KEYS = ['Minus', 'NumpadSubtract'];
/** The automap's keys that aren't for players. S walks. */
const DEBUG_MAP_KEYS = ['KeyB', 'KeyO', 'KeyT', 'KeyS'];
const PAN_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

/** What the held automap keys ask for this tic (vanilla's `ftom_zoommul`, `m_paninc`). */
function automapControls(): AutomapControls {
  const held = (codes: string[]): boolean => codes.some((c) => automapKeys.has(c));
  const dir = (minus: string, plus: string): number =>
    (automapKeys.has(plus) ? F_PANINC : 0) - (automapKeys.has(minus) ? F_PANINC : 0);
  return {
    zoomMul: held(ZOOM_IN_KEYS) ? M_ZOOMIN : held(ZOOM_OUT_KEYS) ? M_ZOOMOUT : FRACUNIT,
    panX: dir('ArrowLeft', 'ArrowRight'),
    panY: dir('ArrowDown', 'ArrowUp'),
  };
}

/**
 * One tic (TryRunTics' inner loop): read the keys into a TicCmd
 * (G_BuildTiccmd), run it (G_Ticker: the player moves), then the automap's
 * tic (AM_Ticker, also called from G_Ticker in vanilla): follow, zoom, pan.
 */
function runTic(): void {
  if (wipe) {
    // Vanilla loops in D_Display until it's done, so the game waits.
    mouse.take();
    if (wipe.ticker()) wipe = null;
    return;
  }
  const wasDead = game.player?.playerstate === PST_DEAD;
  const { gamestate, starting } = game;
  const move = scaleMouse(mouse.take(), game.options.mouseSensitivity);
  game.tick(cmdBuilder.build(mouse.addTo(input.keys()), move));
  playSounds();
  if (game.level !== level) followLevel();
  else if (game.gamestate !== gamestate) showStatus();
  if (starting) setView('3d'); // G_InitNew: automapactive = false
  // G_DoCompleted → AM_Stop: the next level starts in the 3D view.
  if (gamestate === 'level' && game.gamestate !== 'level' && view === 'automap') setView('3d');
  // P_KillMobj → AM_Stop: don't die in the automap, switch view prior to dying.
  if (!wasDead && game.player?.playerstate === PST_DEAD && view === 'automap') setView('3d');
  if (automap && view === 'automap') automapTicker(automap, game.player?.mo ?? null, automapControls());
  followFlash();
}

const godMode = (): boolean => ((game.player?.cheats ?? 0) & CF_GODMODE) !== 0;

/** Our G key: the god mode cheat (vanilla's typed code comes with the rest of the cheats). */
function setGodMode(on: boolean): void {
  const { player } = game;
  if (player && godMode() !== on) toggleGodMode(player);
}

/** The screen flash's palette the last tic asked for: the [ and ] keys' choice stands until it changes. */
let flashPalette = 0;

/**
 * Shows the screen through the palette the player's flash asks for, when
 * that changes (ST_doPaletteStuff → I_SetPalette, which vanilla also calls
 * only on a change).
 */
function followFlash(): void {
  const wanted = game.player && game.gamestate !== 'demoscreen' ? playerPalette(game.player) : 0;
  if (wanted === flashPalette) return;
  flashPalette = wanted;
  setPalette(wanted);
}

/** Our D_Display, called every display refresh: redraw only if the game moved on. */
function draw(ticsRun: number): void {
  if (ticsRun > 0) render();
  meter.frame(performance.now(), game.gametic);
  ticsOverlay.textContent = overlayText({
    gametic: game.gametic,
    ticRate: meter.ticRate,
    frameRate: meter.frameRate,
    paused: loop.isPaused(),
    cmd: game.cmd,
    stats:
      game.world && game.player
        ? { health: game.player.health, armor: game.player.armorpoints, items: game.player.itemcount, totalitems: game.world.totalitems }
        : null,
    secrets: game.world && game.player ? { found: game.player.secretcount, total: game.world.totalsecret } : null,
    kit: game.player ? { ...game.player, message: game.hud.message } : null,
  });
}

const loop = new MainLoop({
  requestFrame: (callback) => requestAnimationFrame(callback),
  runTic,
  draw,
  paused: params.has('paused'),
});

// The music has a timer of its own, since it carries on through a melt or a
// slow frame. A hidden tab gets no frames, so the game stands still, and the
// music waits with it.
if (params.get('music') !== '0') {
  setInterval(() => musicPlayer.follow(game.music, loop.isPaused() || document.hidden), 100);
}

function togglePause(): void {
  if (loop.isPaused()) {
    meter.reset(); // the paused second would read as a slow one
    loop.resume();
  } else loop.pause();
}

/**
 * The automap's key handling, as in vanilla's AM_Responder. Tab opens and closes it. Zoom (= -) and,
 * with follow off, pan (arrows) are held keys, applied once per tic by
 * automapTicker. 0 (whole map), F (follow), R (reveal: vanilla's IDDT cheat), and our debug views B
 * (sector/subsector highlight), O (BSP visit order), T (a trace ahead, Lesson 41) and S (who can
 * see the player, Lesson 44) act at once. Returns true if the automap took the key, so the
 * game doesn't see it.
 */
function automapKeyDown(code: string): boolean {
  if (code === 'Tab' && level && game.gamestate === 'level' && (view === '3d' || view === 'automap')) {
    setView(view === '3d' ? 'automap' : '3d');
    return true;
  }
  if (view !== 'automap' || !automap) return false;
  if (code === 'KeyR' && !playing.wad) {
    setAutomapReveal(!revealMap);
  } else if (code === 'Digit0') {
    zoomOutFull(automap);
    render();
  } else if (code === 'KeyF') {
    toggleFollow(automap);
  } else if (playing.wad && DEBUG_MAP_KEYS.includes(code)) {
    return false;
  } else if (code === 'KeyB') {
    toggleSubsectorHighlight(automap);
    render();
  } else if (code === 'KeyO') {
    toggleVisitOrder(automap);
    render();
  } else if (code === 'KeyT') {
    toggleTraceOverlay(automap);
    render();
  } else if (code === 'KeyS') {
    toggleSightOverlay(automap);
    render();
  } else if (ZOOM_IN_KEYS.includes(code) || ZOOM_OUT_KEYS.includes(code)) {
    automapKeys.add(code);
  } else if (PAN_KEYS.includes(code) && !automap.followPlayer) {
    automapKeys.add(code); // not following: the arrows pan, and the player doesn't move
  } else return false;
  return true;
}

// A key goes to the game first (the menu, the title, the HUD). What's left is
// recorded as held, for the next tic's TicCmd; but the automap
// gets first pick of it, then (in the 3D view) the debug keys C - = L N, then (in
// the texture and sprite browsers) the arrows. V cycles
// the views; [ and ] step through the 14 palettes (the screen-flash
// effects); K steps to the next skill (reloading the map); G is god mode; P pauses.
// A browser keeps a page silent until its user does something. Any key or
// click will do, wherever it lands, so these run before the real handlers.
for (const type of ['keydown', 'mousedown'] as const) {
  window.addEventListener(
    type,
    () => {
      if (soundOn) speakers.unlock().catch((err: unknown) => console.warn('no sound:', err));
    },
    { capture: true },
  );
}

/** Whether someone is in the middle of a game on the page for playing. */
const midGame = (): boolean => playing.wad !== null && game.gamestate === 'level' && !game.demo;

// Firing with Ctrl and walking with W is also Ctrl+W, which closes the tab on
// some computers. A page can't stop that, only have the browser ask first.
window.addEventListener('beforeunload', (e) => {
  if (midGame()) e.preventDefault();
});
// On a Mac, a click with Ctrl held is a right click.
canvas.addEventListener('contextmenu', (e) => {
  if (midGame()) e.preventDefault();
});

window.addEventListener('keydown', (e) => {
  if (e.target === mapSelect) return; // the selector uses the arrow keys itself
  // A held key repeats; vanilla's keyboard driver sent one press. (Else one long Enter would go through every menu.)
  // Enter also shows the last message again, but on the page for playing it fires.
  const fires = e.key === 'Enter' && midGame() && !game.menu.active;
  const event = e.repeat || !menuGraphics || fires ? null : toKeyEvent('keydown', e);
  if (event && game.responder(event)) {
    e.preventDefault();
    if (game.menu.active) releaseMouse();
    showStatus(); // it may have gone to the title
    render();
    return;
  }
  if (game.menu.active || game.gamestate === 'demoscreen') {
    if (input.keyDown(e.code) || e.code === 'Tab') e.preventDefault();
    return; // no debug keys behind a menu
  }
  if (
    automapKeyDown(e.code) ||
    (!playing.wad && occlusionKeyDown(e.code)) ||
    textureKeyDown(e.code) ||
    spriteKeyDown(e.code) ||
    input.keyDown(e.code)
  ) {
    e.preventDefault(); // arrows would scroll, Space too, Alt opens menus
  } else if (e.key === 'p' || e.key === 'P') togglePause();
  else if (playing.wad) return; // the rest are for working on the engine
  else if (e.key === 'v' || e.key === 'V') setView(VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]!);
  else if (e.key === ']') setPalette(paletteNum + 1);
  else if (e.key === '[') setPalette(paletteNum - 1);
  else if (e.key === 'g' || e.key === 'G') setGodMode(!godMode());
  else if (e.key === 'k' || e.key === 'K') setSkill(game.skill + 1);
});
window.addEventListener('keyup', (e) => {
  automapKeys.delete(e.code);
  input.keyUp(e.code);
});
// --- The mouse (Lesson 51b): a click on the 3D view takes hold of it (pointer lock), so it can turn for ever without leaving the page ---
/** Whether we have it. Set by the event, not read from the document, which changes a moment before the event comes. */
let locked = false;
const mouseLocked = (): boolean => locked;
/** Whether we're the ones letting go, rather than the player pressing Escape. */
let releasing = false;

function releaseMouse(): void {
  if (!mouseLocked()) return;
  releasing = true;
  document.exitPointerLock();
}

canvas.addEventListener('mousedown', (e) => {
  if (mouseLocked()) {
    e.preventDefault();
    mouse.down(e.button);
  } else if (e.button === 0 && view === '3d' && level && game.gamestate === 'level' && !game.demo && !game.menu.active) {
    // This click only takes hold: it doesn't fire. A refusal (too soon after Escape) means clicking again.
    void Promise.resolve(canvas.requestPointerLock()).catch(() => {});
  }
});
window.addEventListener('mouseup', (e) => mouse.up(e.button));
window.addEventListener('mousemove', (e) => {
  if (mouseLocked()) mouse.move(e.movementX, e.movementY);
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  mouse.clear();
  if (mouseLocked()) {
    releasing = false;
    if (game.menu.active) releaseMouse(); // opened while we were asking
    return;
  }
  // The browser keeps the Escape that lets go of the mouse to itself, so
  // losing hold is our Escape: open the menu.
  if (!releasing && menuGraphics && game.gamestate === 'level') {
    game.menu.open();
    render();
  }
  releasing = false;
});

window.addEventListener('blur', () => {
  // keyups sent elsewhere never reach us
  mouse.clear();
  automapKeys.clear();
  input.clear();
});

// --- Start up ---
window.addEventListener('resize', resize);
resize();
showStatus();
render();
loop.start();

const ready = playing.wad
  ? playing.wad().then(
      ({ name, bytes }) => loadWad(name, bytes),
      (err: unknown) => showStatus(err instanceof Error ? err.message : String(err)),
    )
  : fetchWad(params.get('wad') ?? DEFAULT_WAD);
installDebugHook({
  whenReady: () => ready,
  framebufferHash: () => fb.hash(),
  wad: () => wad,
  view: () => ({ view, palette: paletteNum }),
  setView,
  setPalette,
  map: () => mapName,
  gamestate: () => ({ gamestate: game.gamestate, next: game.next }),
  demo: () => game.demo,
  menu: () => (game.menu.active ? { menu: game.menu.current, item: game.menu.itemOn, message: game.menu.message } : null),
  options: () => ({ ...game.options }),
  mouseLocked,
  audio: () => ({
    state: speakers.state,
    asked: [...asked],
    played: [...played],
    channels: channels.playing.map((c) => c && { sfx: c.sfx, volume: c.volume, sep: c.sep }),
  }),
  music: () => ({ wanted: game.music?.lump ?? null, playing: musicPlayer.song, synth: musicPlayer.song ? synthInUse : null }),
  melting: () => wipe !== null,
  loadMap,
  gametic: () => game.gametic,
  ticcmd: () => ({ ...game.cmd }),
  paused: () => loop.isPaused(),
  pause: () => loop.pause(),
  resume: () => {
    meter.reset();
    loop.resume();
  },
  runTics: (n) => loop.runTics(n),
  player: () => (game.player ? playerState(game.player) : null),
  message: () => game.hud.message,
  stats: () => (game.player ? playerStats(game.player) : null),
  setPlayer: (x, y, angle) => {
    if (!level || !game.player) return;
    placePlayer(level, game.player, x * FRACUNIT, y * FRACUNIT, angle >>> 0);
    render();
  },
  subsector: () => {
    if (!level || !game.player) return null;
    const sub = pointInSubsector(level, game.player.mo.x, game.player.mo.y);
    return { subsector: level.subsectors.indexOf(sub), sector: level.sectors.indexOf(sub.sector) };
  },
  playerLinks: () => (level && game.player ? thingLinks(level, game.player.mo) : null),
  visitOrder: () => {
    if (!level || !game.player) return null;
    const order: number[] = [];
    renderBspNode(level, game.player.mo, (s) => order.push(s));
    return order;
  },
  columnOf: (x, y) => {
    if (!level || !game.player) return null;
    return pointToX(renderer.tables, viewFrom(game.player), x * FRACUNIT, y * FRACUNIT);
  },
  setClipOverlay,
  setWalkLimit,
  setPlanes,
  world: () =>
    game.world
      ? {
          skill: game.skill,
          thinkers: game.world.thinkers.size,
          totalkills: game.world.totalkills,
          totalitems: game.world.totalitems,
          totalsecret: game.world.totalsecret,
          secretcount: game.player?.secretcount ?? 0,
        }
      : null,
  setSkill,
  setMobjOverlay,
  frameStats: () => (frameStats ? { ...frameStats } : null),
  texture: () =>
    textures ? { index: textureNum, name: textures.textures[textureNum]!.name, count: textures.textures.length } : null,
  setTexture,
  sprite: () => {
    if (!sprites) return null;
    const def = sprites.defs[spriteNum]!;
    return { index: spriteNum, name: def.name, frame: spriteFrame, numframes: def.frames.length, count: sprites.defs.length };
  },
  setSprite,
  setAutomapReveal,
  setTraceOverlay: (on) => {
    if (!automap || automap.showTrace === on) return;
    toggleTraceOverlay(automap);
    render();
  },
  trace: () => {
    const mo = game.player?.mo;
    if (!level || !mo) return null;
    return traceAhead(level, mo).hits.map((ic) =>
      'line' in ic
        ? { kind: 'line', line: level!.lines.indexOf(ic.line), frac: ic.frac }
        : { kind: 'thing', type: ic.thing.type, x: ic.thing.x / FRACUNIT, y: ic.thing.y / FRACUNIT, frac: ic.frac },
    );
  },
  setSightOverlay: (on) => {
    if (!automap || automap.showSight === on) return;
    toggleSightOverlay(automap);
    render();
  },
  sight: () => {
    const mo = game.player?.mo;
    if (!level || !mo) return null;
    return sightLines(level, mo).map(({ monster, sees }) => ({ type: monster.type, x: monster.x / FRACUNIT, y: monster.y / FRACUNIT, sees }));
  },
  monsters: () => (game.world ? monsterStatus(game.world.thinkers) : null),
  givePower: (power) => {
    if (!game.player || !isPowerType(power)) return;
    givePower(game.player, power);
    render();
  },
  setGodMode,
  giveWeapon: (weapon) => {
    if (!game.player || !game.world || !isWeaponType(weapon)) return;
    giveWeapon(game.world, game.player, weapon, false);
    render();
  },
  psprites: () =>
    game.player
      ? game.player.psprites.map(({ state, tics, sx, sy }) => ({ state: state === S_NULL ? null : states[state]!.name, tics, sx, sy }))
      : null,
});
