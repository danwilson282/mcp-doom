// The player's sprites: the weapon in hand and its muzzle flash, drawn over
// the finished view. Our R_DrawPlayerSprites and R_DrawPSprite (r_things.c).
//
// A psprite is drawn like a thing's vissprite, column by column with
// drawMaskedColumn, but nothing about it is 3D: it's at a fixed scale (one
// screen pixel per picture pixel on a 320-wide view), placed by screen
// coordinates, never clipped by walls, and lit as if it were as near as
// anything can be, in the sector the player stands in.
import { FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { type ColumnDraw, drawFuzzColumn, FUZZCOLORMAP, type FuzzState, IDENTITY_COLORMAP } from './drawColumn';
import { type Framebuffer, SCREENWIDTH } from './Framebuffer';
import { LIGHTLEVELS, LIGHTSEGSHIFT, type LightTables, MAXLIGHTSCALE } from './lighting';
import type { Colormaps } from './palette';
import { drawVisSprite, FF_FULLBRIGHT, getSpriteFrame, type Sprites, type VisSprite } from './sprites';
import type { ViewTables } from './view';

/**
 * The row a psprite's `sy` is measured against (r_things.c): the middle of
 * a 200-row screen. On a shorter view (the status bar's 168 rows) the view's
 * centre is higher, so the weapon is drawn 16 rows higher too.
 */
export const BASEYCENTER = 100;

/**
 * What the renderer reads of one psprite (the sim's `PspDef` has all of
 * these): its state (0 = off), the state's picture, and where it is, in
 * fixed units of a 320×200 screen.
 */
export interface PlayerSprite {
  readonly state: number;
  readonly sprite: number;
  /** Frame number, maybe with FF_FULLBRIGHT. */
  readonly frame: number;
  readonly sx: number;
  readonly sy: number;
}

/** What the renderer reads of the player whose eyes it looks through (vanilla's `viewplayer`). */
export interface PlayerSpritesView {
  /** The weapon layer, then the flash layer: drawn in that order. */
  readonly psprites: readonly PlayerSprite[];
  /** The light level of the sector the player stands in. */
  readonly lightlevel: number;
  /** The invisibility power's count (`powers[pw_invisibility]`): above 0, the weapon is fuzz too. */
  readonly invisibility: number;
}

/** Everything `drawPlayerSprites` needs about this frame. */
export interface PlayerSpritesFrame {
  fb: Framebuffer;
  tables: Pick<ViewTables, 'viewwidth' | 'viewheight' | 'centerxfrac' | 'centery' | 'centeryfrac'>;
  sprites: Sprites;
  lights: LightTables;
  /** To light them with; null draws them as they are. */
  colormaps: Colormaps | null;
  /** Light bands added by the muzzle flash. */
  extralight: number;
  /** The one colormap the whole view is drawn through, or null to light as usual. */
  fixedcolormap: Uint8Array | null;
  /** Where the fuzz pattern has got to: the masked pass's, shared, as vanilla's `fuzzpos` is. */
  fuzz: FuzzState;
}

/**
 * Draws the player's psprites, weapon then flash, over everything else in
 * the view. Our `R_DrawPlayerSprites` (r_things.c), called at the end of
 * `R_DrawMasked`. The light comes from the player's sector, as for a thing
 * standing there, plus the muzzle flash.
 */
export function drawPlayerSprites(frame: PlayerSpritesFrame, view: PlayerSpritesView): void {
  // Get light level.
  let lightnum = (view.lightlevel >> LIGHTSEGSHIFT) + frame.extralight;
  if (lightnum < 0) lightnum = 0;
  else if (lightnum >= LIGHTLEVELS) lightnum = LIGHTLEVELS - 1;
  const spritelights = frame.lights.scalelight[lightnum]!;
  // Add all active psprites.
  for (const psp of view.psprites) if (psp.state) drawPSprite(frame, view, psp, spritelights);
}

/**
 * Draws one psprite. Our `R_DrawPSprite` (r_things.c): place it as
 * `R_ProjectSprite` places a thing, but with screen coordinates in place
 * of a projection, then pick its light and draw it with no clipping
 * (vanilla's `screenheightarray` and `negonearray`).
 */
function drawPSprite(frame: PlayerSpritesFrame, view: PlayerSpritesView, psp: PlayerSprite, spritelights: Uint8Array): void {
  const { tables, sprites } = frame;
  // One screen pixel per picture pixel on a 320-wide view.
  const pspritescale = ((FRACUNIT * tables.viewwidth) / SCREENWIDTH) | 0;
  const pspriteiscale = ((FRACUNIT * SCREENWIDTH) / tables.viewwidth) | 0;

  // Decide which patch to use: a psprite never rotates.
  const sprframe = getSpriteFrame(sprites, psp.sprite, psp.frame);
  const lump = sprframe.lump[0]!;
  const flip = sprframe.flip[0]!;

  // Calculate edges of the shape.
  let tx = (psp.sx - 160 * FRACUNIT - sprites.spriteoffset[lump]!) | 0;
  const x1 = (tables.centerxfrac + FixedMul(tx, pspritescale)) >> FRACBITS;
  // Off the right side.
  if (x1 > tables.viewwidth) return;
  tx = (tx + sprites.spritewidth[lump]!) | 0;
  const x2 = ((tables.centerxfrac + FixedMul(tx, pspritescale)) >> FRACBITS) - 1;
  // Off the left side.
  if (x2 < 0) return;

  const vis: VisSprite = {
    x1: x1 < 0 ? 0 : x1,
    x2: x2 >= tables.viewwidth ? tables.viewwidth - 1 : x2,
    // Not in the world: nothing reads these for a psprite.
    gx: 0,
    gy: 0,
    gz: 0,
    gzt: 0,
    startfrac: flip ? sprites.spritewidth[lump]! - 1 : 0,
    scale: pspritescale,
    xiscale: flip ? -pspriteiscale : pspriteiscale,
    texturemid: ((BASEYCENTER << FRACBITS) + FRACUNIT / 2 - (psp.sy - sprites.spritetopoffset[lump]!)) | 0,
    patch: lump,
    colormap: 0,
  };
  if (vis.x1 > x1) vis.startfrac = (vis.startfrac + Math.imul(vis.xiscale, vis.x1 - x1)) | 0;

  const { colormaps } = frame;
  const inv = view.invisibility;
  if (inv > 4 * 32 || inv & 8) {
    // Shadow draw: the weapon shimmers with its holder.
    const { viewheight } = tables;
    const fuzz = (fb: Framebuffer, dc: ColumnDraw) => drawFuzzColumn(fb, dc, viewheight, frame.fuzz);
    drawVisSprite(frame.fb, tables, sprites, vis, colormaps ? colormaps[FUZZCOLORMAP]! : IDENTITY_COLORMAP, undefined, undefined, fuzz);
    return;
  }
  let colormap: Uint8Array;
  if (frame.fixedcolormap) colormap = frame.fixedcolormap;
  else if (!colormaps) colormap = IDENTITY_COLORMAP;
  else if (psp.frame & FF_FULLBRIGHT) colormap = colormaps[0]!; // full bright
  else colormap = colormaps[spritelights[MAXLIGHTSCALE - 1]!]!; // local light, as near as can be
  drawVisSprite(frame.fb, tables, sprites, vis, colormap);
}
