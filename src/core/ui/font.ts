// The game's font: one small picture per character, in the WAD. Our slice of
// hu_stuff.c (loading it) and hu_lib.c (drawing a line of it), which the
// menus and the intermission share.
import type { Framebuffer } from '../render/Framebuffer';
import { decodePatch, drawPatch, type Patch } from '../render/patch';
import type { Wad } from '../wad/Wad';

/** The first and last characters the font has (hu_stuff.h): `!` to `_`. No small letters. */
const HU_FONTSTART = 33;
const HU_FONTEND = 95;

/** How far a space moves along, and any character the font doesn't have. */
const SPACE_WIDTH = 4;

export interface Font {
  /** The characters' pictures, from HU_FONTSTART to HU_FONTEND (`hu_font`). */
  readonly glyphs: readonly Patch[];
  /** The line height: vanilla takes the first character's. */
  readonly height: number;
}

/**
 * Loads the font: lumps STCFN033 to STCFN095, named after the characters'
 * ASCII codes. Throws if the WAD lacks one (a PWAD often has none). The
 * loop in `HU_Init` (hu_stuff.c).
 */
export function loadFont(wad: Wad): Font {
  const glyphs: Patch[] = [];
  for (let code = HU_FONTSTART; code <= HU_FONTEND; code++) {
    glyphs.push(decodePatch(wad.getLump(`STCFN${String(code).padStart(3, '0')}`)));
  }
  return { glyphs, height: glyphs[0]!.height };
}

/** The picture for one character, small letters as capitals; undefined for a space or one the font doesn't have. */
function glyphOf(font: Font, char: string): Patch | undefined {
  let code = char.charCodeAt(0);
  if (code >= 97 && code <= 122) code -= 32; // toupper
  return font.glyphs[code - HU_FONTSTART];
}

/** How wide `text` is on screen, in pixels: what centring needs. Our `M_StringWidth` (m_menu.c). */
export function textWidth(font: Font, text: string): number {
  let width = 0;
  for (const char of text) width += glyphOf(font, char)?.width ?? SPACE_WIDTH;
  return width;
}

/**
 * Draws one line of text with its top left corner at (x, y), and returns
 * where the next letter would go. It stops at the first letter that would
 * stick out of the right edge. Our `HUlib_drawTextLine` (hu_lib.c).
 */
export function drawText(fb: Framebuffer, font: Font, x: number, y: number, text: string): number {
  let at = x;
  for (const char of text) {
    const glyph = glyphOf(font, char);
    if (glyph) {
      if (at + glyph.width > fb.width) break;
      drawPatch(fb, at, y, glyph);
      at += glyph.width;
    } else {
      at += SPACE_WIDTH;
      if (at >= fb.width) break;
    }
  }
  return at;
}
