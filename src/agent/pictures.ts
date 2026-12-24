// The pictures an agent can ask for: what's on the screen, and a map of
// where it's been. Both are palette numbers and a palette, like the screen
// itself; whoever delivers them makes a file of it (platform/node/png.ts).
import type { Game } from '../core/game';
import { ML_DONTDRAW, ML_MAPPED } from '../core/map';
import { FRACUNIT } from '../core/math';
import { Framebuffer } from '../core/render/Framebuffer';
import { PLAYERRADIUS, pw_allmap } from '../core/sim';
import { createAutomapView, drawAutomap, zoomAutomap } from '../core/ui/automap';
import { MAP_MARGIN, MAP_PICTURE, SMALL } from './config/pictures';
import type { HeadlessGame } from './HeadlessGame';
import type { Playable } from './run';

export interface Picture {
  readonly width: number;
  readonly height: number;
  /** A palette number each, row by row. */
  readonly pixels: Uint8Array<ArrayBuffer>;
  /** 256 × RGB. */
  readonly palette: Uint8Array;
}
export const SCREENSHOT_SIZES = ['original', 'small'] as const;
export type ScreenshotSize = (typeof SCREENSHOT_SIZES)[number];

export interface MapPicture {
  readonly picture: Picture;
  /** How much of the level it spans from side to side, in map units. */
  readonly across: number;
}

/**
 * `headless`, but every tic is drawn, though nobody looks. The renderer marks
 * the walls it draws (`ML_MAPPED`, `R_StoreWallRange` in r_segs.c), and
 * nothing else does. Drawn only when an agent looks, the map would leave out
 * whatever it ran past in between, which a player would have seen.
 */
export function drawnEveryTic(headless: HeadlessGame): Playable {
  headless.screen();
  return {
    get game() {
      return headless.game;
    },
    tick: (cmd) => {
      headless.tick(cmd);
      headless.screen();
    },
    restart: () => {
      headless.restart();
      headless.screen();
    },
  };
}

/** How far the arrow reaches from the player's middle: a little past their body. */
const ARROW = 1.3 * PLAYERRADIUS;

// Not `Math.min(...list)`: a level can have more lines than a call can take arguments.
const min = (list: readonly number[]): number => list.reduce((a, b) => Math.min(a, b));
const max = (list: readonly number[]): number => list.reduce((a, b) => Math.max(a, b));

/** The palette number whose colour is nearest to r, g, b. */
function nearest(palette: Uint8Array, r: number, g: number, b: number): number {
  let best = 0;
  let least = Infinity;
  for (let i = 0; i < 256; i++) {
    const d = (palette[i * 3]! - r) ** 2 + (palette[i * 3 + 1]! - g) ** 2 + (palette[i * 3 + 2]! - b) ** 2;
    if (d < least) [best, least] = [i, d];
  }
  return best;
}

/**
 * `picture`, `by` times smaller each way. Each block of pixels becomes its
 * average colour, so that something one pixel wide fades instead of
 * vanishing, as it would if we kept every other pixel.
 */
export function shrink({ width, height, pixels, palette }: Picture, by: number): Picture {
  const small = { width: Math.floor(width / by), height: Math.floor(height / by), palette };
  const out = new Uint8Array(small.width * small.height);
  for (let i = 0; i < out.length; i++) {
    const left = (i % small.width) * by;
    const top = Math.floor(i / small.width) * by;
    const sum = [0, 0, 0];
    for (let y = top; y < top + by; y++) {
      for (let x = left; x < left + by; x++) {
        for (let c = 0; c < 3; c++) sum[c]! += palette[pixels[y * width + x]! * 3 + c]!;
      }
    }
    const [r, g, b] = sum.map((n) => n / (by * by));
    out[i] = nearest(palette, r!, g!, b!);
  }
  return { ...small, pixels: out };
}

/** The screen as the player sees it. Our `M_ScreenShot` (m_misc.c). */
export function screenshot(headless: HeadlessGame, size: ScreenshotSize): Picture {
  const { framebuffer, palette } = headless.screen();
  const { width, height, pixels } = framebuffer;
  const original = { width, height, pixels: pixels.slice(), palette };
  return size === 'small' ? shrink(original, SMALL) : original;
}

/**
 * The automap (`AM_Drawer`, am_map.c): the walls seen so far, and an arrow
 * for the player. North is up. It's zoomed as a player could zoom it, to
 * show all of that as big as it goes.
 */
export function mapPicture(game: Game, palette: Uint8Array): MapPicture {
  const level = game.level!;
  const { mo, powers } = game.player!;
  const { width, height } = MAP_PICTURE;
  const allmap = powers[pw_allmap] !== 0; // the computer map: every line, seen or not
  const shown = level.lines.filter(({ flags }) => (allmap || flags & ML_MAPPED) && !(flags & ML_DONTDRAW));
  // Everything that has to fit, the arrow too: each edge, in map units.
  const xs = [mo.x - ARROW, mo.x + ARROW, ...shown.flatMap(({ v1, v2 }) => [v1.x, v2.x])].map((x) => x / FRACUNIT);
  const ys = [mo.y - ARROW, mo.y + ARROW, ...shown.flatMap(({ v1, v2 }) => [v1.y, v2.y])].map((y) => y / FRACUNIT);
  const [left, right, bottom, top] = [min(xs), max(xs), min(ys), max(ys)];

  const view = createAutomapView(level, width, height);
  view.minScaleMtof = 1; // a player can't zoom out past the whole level, but we want a margin round it
  const pixelsPerUnit = Math.min((width - 2 * MAP_MARGIN) / (right - left), (height - 2 * MAP_MARGIN) / (top - bottom));
  view.scaleMtof = Math.floor(pixelsPerUnit * FRACUNIT);
  zoomAutomap(view, FRACUNIT); // keeps to the closest zoom there is, and sizes the window
  view.x = Math.round(((left + right) / 2) * FRACUNIT - view.w / 2);
  view.y = Math.round(((bottom + top) / 2) * FRACUNIT - view.h / 2);

  const fb = new Framebuffer(width, height);
  drawAutomap(fb, level, view, mo, false, allmap);
  return { picture: { width, height, pixels: fb.pixels, palette }, across: Math.round(view.w / FRACUNIT) };
}
