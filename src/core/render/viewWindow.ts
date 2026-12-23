// Where on the screen the 3D view goes, and the frame around one that
// doesn't fill it. Our R_ExecuteSetViewSize (r_main.c), R_InitBuffer and
// R_FillBackScreen (r_draw.c).
import type { Wad } from '../wad/Wad';
import { FLATWIDTH, loadFlats } from './flats';
import { type Framebuffer, SCREENHEIGHT, SCREENWIDTH } from './Framebuffer';
import { decodePatch, drawPatch, type Patch } from './patch';
import { ST_HEIGHT } from './view';

/** The 3D view's place on the screen, in pixels (`viewwindowx`, `viewwindowy`, `scaledviewwidth`, `viewheight`). */
export interface ViewWindow {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The view for a screen size of 3 to 11 blocks. A smaller view has fewer
 * columns to draw, which is what the setting was for: on a slow 386 it was
 * the way to a playable speed.
 */
export function viewWindow(screenblocks: number): ViewWindow {
  if (screenblocks === 11) return { x: 0, y: 0, width: SCREENWIDTH, height: SCREENHEIGHT };
  const width = screenblocks * 32;
  // In proportion, then down to a multiple of 8, the height of the border's pictures.
  const height = Math.trunc((screenblocks * (SCREENHEIGHT - ST_HEIGHT)) / 10) & ~7;
  return { x: (SCREENWIDTH - width) >> 1, y: (SCREENHEIGHT - ST_HEIGHT - height) >> 1, width, height };
}

/** What the border is drawn with. */
export interface ViewBorder {
  /** The floor tile behind it. */
  readonly flat: Uint8Array;
  /** The frame: its four sides, repeated, and its corners. */
  readonly t: Patch;
  readonly b: Patch;
  readonly l: Patch;
  readonly r: Patch;
  readonly tl: Patch;
  readonly tr: Patch;
  readonly bl: Patch;
  readonly br: Patch;
}

/** Loads the border. Throws if the WAD lacks part of it. `mapxx`: the WAD's maps are MAPxx, whose game has its own tile. */
export function loadViewBorder(wad: Wad, mapxx: boolean): ViewBorder {
  const flats = loadFlats(wad);
  const side = (name: string): Patch => decodePatch(wad.getLump(`BRDR_${name}`));
  return {
    flat: flats.flat(flats.numForName(mapxx ? 'GRNROCK' : 'FLOOR7_2')),
    t: side('T'),
    b: side('B'),
    l: side('L'),
    r: side('R'),
    tl: side('TL'),
    tr: side('TR'),
    bl: side('BL'),
    br: side('BR'),
  };
}

/**
 * Fills the screen above the status bar with the tile, and draws the frame
 * round where the view will go. Our `R_FillBackScreen`. (Vanilla does it
 * once, to a spare screen, and copies back what the messages cover.)
 */
export function drawViewBorder(fb: Framebuffer, border: ViewBorder, { x, y, width, height }: ViewWindow): void {
  if (width === SCREENWIDTH) return;
  for (let row = 0; row < SCREENHEIGHT - ST_HEIGHT; row++) {
    const start = (row % FLATWIDTH) * FLATWIDTH;
    for (let col = 0; col < SCREENWIDTH; col++) fb.setPixel(col, row, border.flat[start + (col % FLATWIDTH)]!);
  }
  for (let i = 0; i < width; i += 8) {
    drawPatch(fb, x + i, y - 8, border.t);
    drawPatch(fb, x + i, y + height, border.b);
  }
  for (let i = 0; i < height; i += 8) {
    drawPatch(fb, x - 8, y + i, border.l);
    drawPatch(fb, x + width, y + i, border.r);
  }
  drawPatch(fb, x - 8, y - 8, border.tl);
  drawPatch(fb, x + width, y - 8, border.tr);
  drawPatch(fb, x - 8, y + height, border.bl);
  drawPatch(fb, x + width, y + height, border.br);
}
