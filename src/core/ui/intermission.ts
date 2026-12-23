// The screen between two levels: what you found and how long you took, then
// where you're going. Our wi_stuff.c, the single-player half.
//
// Not built: the episode maps' little animations (`WI_updateAnimatedBack`),
// which are empty pictures in Freedoom, and the multiplayer tables.
import { type SoundEvent, startSound } from '../audio/sounds';
import { type Framebuffer, SCREENHEIGHT, SCREENWIDTH } from '../render/Framebuffer';
import { decodePatch, drawPatch, type Patch } from '../render/patch';
import type { Wad } from '../wad/Wad';

/** Tics per second. (Game.ts has TICRATE, but it imports us.) */
const TICRATE = 35;

/** The level that's just ended (`wbstartstruct_t`, doomstat.h). */
export interface Tally {
  /** The map just finished, and the next, or null if that was the last. */
  readonly last: string;
  readonly next: string | null;
  /** Whether the episode's secret level has been played: it's marked on the map. */
  readonly didsecret: boolean;
  /** What was done, and how much there was to do. */
  readonly kills: number;
  readonly maxkills: number;
  readonly items: number;
  readonly maxitems: number;
  readonly secrets: number;
  readonly maxsecrets: number;
  /** Tics spent in the level. */
  readonly time: number;
  /** The time to beat, in seconds, or null if the map has none. */
  readonly par: number | null;
}

/** The figures on screen now: percentages, and times in seconds. -1 isn't shown yet. */
export interface Counts {
  /** 1 to 10 (`sp_state`): 2, 4, 6 and 8 count, the odd ones pause, and 10 waits for a press. */
  stage: number;
  kills: number;
  items: number;
  secrets: number;
  time: number;
  par: number;
}

/**
 * Which screen shows: the figures (`StatCount`), the episode's map
 * (`ShowNextLoc`), or the next level's name for the last few tics
 * (`NoState`).
 */
export type IntermissionScreen = 'stats' | 'map' | 'leaving';

const DONE = 10;
/** How long the episode's map stays (`SHOWNEXTLOCDELAY`), and the next level's name. */
const MAP_TICS = 4 * TICRATE;
const LEAVING_TICS = 10;

// --- Where things go ---
const WI_TITLEY = 2;
const SP_STATSX = 50;
const SP_STATSY = 50;
const SP_TIMEX = 16;
const SP_TIMEY = SCREENHEIGHT - 32;
/** Any longer than this many seconds and it says so instead (WISUCKS). */
const LONGEST = 61 * 59;

/**
 * Where each level is on its episode's map. Data ported from linuxdoom-1.10's
 * wi_stuff.c (`lnodes`), Copyright (C) 1993-1996 id Software, Inc., GPL-2.0.
 */
const lnodes: readonly (readonly (readonly [x: number, y: number])[])[] = [
  [[185, 164], [148, 143], [69, 122], [209, 102], [116, 89], [166, 55], [71, 56], [135, 29], [71, 24]],
  [[254, 25], [97, 50], [188, 64], [128, 78], [214, 92], [133, 130], [208, 136], [148, 140], [235, 158]],
  [[156, 168], [48, 154], [174, 95], [265, 75], [130, 48], [279, 23], [198, 48], [140, 25], [281, 136]],
];

/** The screen's pictures, from the WAD. */
export interface IntermissionGraphics {
  /** Behind everything, by lump: INTERPIC, and the episodes' maps the WAD has (WIMAP0–2). */
  readonly backgrounds: ReadonlyMap<string, Patch>;
  /** The levels' names, by map. */
  readonly names: ReadonlyMap<string, Patch>;
  readonly num: readonly Patch[];
  readonly percent: Patch;
  readonly colon: Patch;
  readonly sucks: Patch;
  readonly finished: Patch;
  readonly entering: Patch;
  readonly kills: Patch;
  readonly items: Patch;
  readonly secret: Patch;
  readonly time: Patch;
  readonly par: Patch;
  /** The mark on a finished level, and the two "you are here" pointers, whichever the WAD has. */
  readonly splat: readonly Patch[];
  readonly yah: readonly Patch[];
}

/** The lump with a level's name: CWILV00 for MAP01, WILV00 for E1M1. */
function nameLump(map: string): string {
  const [, e, m] = /^E(\d)M(\d)$/.exec(map) ?? [];
  if (e && m) return `WILV${Number(e) - 1}${Number(m) - 1}`;
  return `CWILV${String(Number(map.slice(3)) - 1).padStart(2, '0')}`;
}

/** Loads the pictures. Throws if the WAD lacks one that every screen needs (a PWAD often does). Our `WI_loadData`. */
export function loadIntermission(wad: Wad): IntermissionGraphics {
  const patch = (name: string): Patch => decodePatch(wad.getLump(name));
  const has = (name: string): boolean => wad.findLumpIndex(name) >= 0;
  const optional = (names: string[]): Patch[] => names.filter(has).map(patch);
  const maps = [
    ...Array.from({ length: 32 }, (_, i) => `MAP${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 36 }, (_, i) => `E${Math.trunc(i / 9) + 1}M${(i % 9) + 1}`),
  ];
  return {
    backgrounds: new Map(['INTERPIC', 'WIMAP0', 'WIMAP1', 'WIMAP2'].filter(has).map((name) => [name, patch(name)])),
    names: new Map(maps.filter((map) => has(nameLump(map))).map((map) => [map, patch(nameLump(map))])),
    num: Array.from({ length: 10 }, (_, n) => patch(`WINUM${n}`)),
    percent: patch('WIPCNT'),
    colon: patch('WICOLON'),
    sucks: patch('WISUCKS'),
    finished: patch('WIF'),
    entering: patch('WIENTER'),
    kills: patch('WIOSTK'),
    items: patch('WIOSTI'),
    secret: patch('WISCRT2'),
    time: patch('WITIME'),
    par: patch('WIPAR'),
    splat: optional(['WISPLAT']),
    yah: optional(['WIURH0', 'WIURH1']),
  };
}

const NO_TALLY: Tally = {
  last: '', next: null, didsecret: false,
  kills: 0, maxkills: 0, items: 0, maxitems: 0, secrets: 0, maxsecrets: 0, time: 0, par: null,
};

/** An ExMy map's episode and number, both from 0, or null for any other. */
function episodeMap(map: string | null): { episode: number; index: number } | null {
  const [, e, m] = /^E(\d)M(\d)$/.exec(map ?? '') ?? [];
  return e && m ? { episode: Number(e) - 1, index: Number(m) - 1 } : null;
}

const percent = (done: number, all: number): number => Math.trunc((done * 100) / (all || 1)); // WI_initVariables: 0 to find counts as 1

export class Intermission {
  screen: IntermissionScreen = 'stats';
  counts: Counts = { stage: 1, kills: -1, items: -1, secrets: -1, time: -1, par: -1 };
  private tally = NO_TALLY;
  /** Tics left of a pause between figures (`cnt_pause`), and of a screen (`cnt`). */
  private pause = TICRATE;
  private left = 0;
  /** Tics since the start (`bcnt`), which times the shots as the figures climb. */
  private tics = 0;

  /** `out` is where its sounds go. */
  constructor(private readonly out: { readonly sounds: SoundEvent[] } = { sounds: [] }) {}

  /** A level has ended. Our `WI_Start`. */
  start(tally: Tally): void {
    this.tally = tally;
    this.screen = 'stats';
    this.counts = { stage: 1, kills: -1, items: -1, secrets: -1, time: -1, par: -1 };
    this.pause = TICRATE;
    this.tics = 0;
  }

  /** Whether "you are here" is showing: it blinks, then stays on (`snl_pointeron`). */
  get pointer(): boolean {
    return this.screen === 'leaving' || (this.screen === 'map' && (this.left & 31) < 20);
  }

  /** One tic; `pressed` if fire or use has just gone down. Returns whether it's over. Our `WI_Ticker`. */
  ticker(pressed: boolean): boolean {
    this.tics++;
    if (this.screen === 'stats') this.updateStats(pressed);
    else if (this.screen === 'map') {
      if (!--this.left || pressed) this.leave();
    } else return !--this.left;
    return false;
  }

  /** Our `WI_initNoState`. */
  private leave(): void {
    this.screen = 'leaving';
    this.left = LEAVING_TICS;
  }

  /** The figures climb one after another to the sound of gunfire, or a press puts them all in. Our `WI_updateStats`. */
  private updateStats(pressed: boolean): void {
    const { counts, tally } = this;
    const final = {
      kills: percent(tally.kills, tally.maxkills),
      items: percent(tally.items, tally.maxitems),
      secrets: percent(tally.secrets, tally.maxsecrets),
      time: Math.trunc(tally.time / TICRATE),
      par: tally.par ?? 0,
    };
    /** Moves a figure up by `step`; returns whether it's there. */
    const count = (figure: keyof typeof final, step: number): boolean => {
      counts[figure] = Math.min(final[figure], counts[figure] + step);
      return counts[figure] === final[figure];
    };
    if (counts.stage === DONE) {
      if (!pressed) return;
      startSound(this.out, null, 'sgcock');
      if (!episodeMap(tally.last)) this.leave();
      else {
        this.screen = 'map'; // WI_initShowNextLoc
        this.left = MAP_TICS;
      }
    } else if (pressed) {
      Object.assign(counts, final, { stage: DONE });
      startSound(this.out, null, 'barexp');
    } else if (counts.stage & 1) {
      if (--this.pause) return;
      counts.stage++;
      this.pause = TICRATE;
    } else {
      const there = [
        () => count('kills', 2),
        () => count('items', 2),
        () => count('secrets', 2),
        () => [count('time', 3), count('par', 3)].every(Boolean), // both at once
      ][counts.stage / 2 - 1]!();
      if (!(this.tics & 3)) startSound(this.out, null, 'pistol');
      if (!there) return;
      startSound(this.out, null, 'barexp');
      counts.stage++;
    }
  }

  /** Our `WI_Drawer`. */
  drawer(fb: Framebuffer, graphics: IntermissionGraphics): void {
    const { last, next } = this.tally;
    // WI_slamBackground
    const episode = episodeMap(last)?.episode;
    const background = graphics.backgrounds.get(`WIMAP${episode}`) ?? graphics.backgrounds.get('INTERPIC');
    if (background) drawPatch(fb, 0, 0, background);
    else fb.clear(0);

    if (this.screen === 'stats') {
      drawTitle(fb, [graphics.names.get(last), graphics.finished]); // WI_drawLF
      this.drawStats(fb, graphics);
      return;
    }
    // WI_drawShowNextLoc
    this.drawMarks(fb, graphics);
    if (next) drawTitle(fb, [graphics.entering, graphics.names.get(next)]); // WI_drawEL
  }

  /** The figures. Our `WI_drawStats`. */
  private drawStats(fb: Framebuffer, graphics: IntermissionGraphics): void {
    const { counts, tally } = this;
    const lineheight = Math.trunc((3 * graphics.num[0]!.height) / 2);
    const rows = [[graphics.kills, counts.kills], [graphics.items, counts.items], [graphics.secret, counts.secrets]] as const;
    rows.forEach(([label, p], i) => {
      const y = SP_STATSY + i * lineheight;
      drawPatch(fb, SP_STATSX, y, label);
      drawPercent(fb, graphics, SCREENWIDTH - SP_STATSX, y, p);
    });
    drawPatch(fb, SP_TIMEX, SP_TIMEY, graphics.time);
    drawTime(fb, graphics, SCREENWIDTH / 2 - SP_TIMEX, SP_TIMEY, counts.time);
    if (tally.par === null) return;
    drawPatch(fb, SCREENWIDTH / 2 + SP_TIMEX, SP_TIMEY, graphics.par);
    drawTime(fb, graphics, SCREENWIDTH - SP_TIMEX, SP_TIMEY, counts.par);
  }

  /** On an episode's map: a splat on each level done, and the pointer on the next. */
  private drawMarks(fb: Framebuffer, graphics: IntermissionGraphics): void {
    const from = episodeMap(this.tally.last);
    const nodes = from && lnodes[from.episode];
    if (!nodes) return; // MAPxx, or episode 4, which has no map
    const to = episodeMap(this.tally.next);
    // Back from the secret level (M9): done are the ones before the next.
    const last = from.index === 8 && to ? to.index - 1 : from.index;
    nodes.forEach((node, i) => {
      if (i <= last || (i === 8 && this.tally.didsecret)) drawOnNode(fb, node, graphics.splat);
    });
    const here = to && nodes[to.index];
    if (here && this.pointer) drawOnNode(fb, here, graphics.yah);
  }
}

/** Two pictures at the top, centred, one under the other. */
function drawTitle(fb: Framebuffer, [first, second]: readonly [Patch | undefined, Patch | undefined]): void {
  const centred = (y: number, patch: Patch): void => drawPatch(fb, (SCREENWIDTH - patch.width) >> 1, y, patch);
  if (first) centred(WI_TITLEY, first);
  if (second) centred(WI_TITLEY + Math.trunc((5 * (first ?? second).height) / 4), second);
}

/** Draws the first of `patches` that fits on the screen around a level's spot. Our `WI_drawOnLnode`. */
function drawOnNode(fb: Framebuffer, [x, y]: readonly [number, number], patches: readonly Patch[]): void {
  const fitting = patches.find((p) => {
    const left = x - p.leftoffset;
    const top = y - p.topoffset;
    return left >= 0 && left + p.width < SCREENWIDTH && top >= 0 && top + p.height < SCREENHEIGHT;
  });
  if (fitting) drawPatch(fb, x, y, fitting);
}

/** Draws a number that ends at x, with at least `digits` digits; returns where it starts. Our `WI_drawNum`. */
function drawNum(fb: Framebuffer, { num }: IntermissionGraphics, x: number, y: number, n: number, digits: number): number {
  let at = x;
  for (const digit of [...String(n).padStart(digits, '0')].reverse()) {
    at -= num[0]!.width;
    drawPatch(fb, at, y, num[Number(digit)]!);
  }
  return at;
}

/** Our `WI_drawPercent`: the sign starts at x, and the number ends there. */
function drawPercent(fb: Framebuffer, graphics: IntermissionGraphics, x: number, y: number, p: number): void {
  if (p < 0) return;
  drawPatch(fb, x, y, graphics.percent);
  drawNum(fb, graphics, x, y, p, 1);
}

/** Minutes and seconds, ending at x. Under a minute, it's just ":30". Our `WI_drawTime`. */
function drawTime(fb: Framebuffer, graphics: IntermissionGraphics, x: number, y: number, seconds: number): void {
  if (seconds < 0) return;
  if (seconds > LONGEST) {
    drawPatch(fb, x - graphics.sucks.width, y, graphics.sucks);
    return;
  }
  const colon = drawNum(fb, graphics, x, y, seconds % 60, 2) - graphics.colon.width;
  drawPatch(fb, colon, y, graphics.colon);
  if (seconds >= 60) drawNum(fb, graphics, colon, y, Math.trunc(seconds / 60), 2);
}
