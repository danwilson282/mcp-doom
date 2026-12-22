import { describe, expect, it } from '@jest/globals';
import { patchLump, pnamesLump, solidPatchLump, textureLump } from '../../../test/helpers/patchBuilder';
import { ML_DONTPEGBOTTOM } from '../map/types';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { FRACUNIT, MAXINT, MININT } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { Wad } from '../wad/Wad';
import { type DrawSeg, DrawSegs, MAXSHORT, SIL_BOTH, SIL_BOTTOM, SIL_NONE, SIL_TOP } from './drawsegs';
import { Framebuffer } from './Framebuffer';
import { columnColormap, initLightTables, wallLights } from './lighting';
import { type MaskedFrame, MaskedPass } from './masked';
import type { Colormaps } from './palette';
import { addLine } from './segs';
import { initSprites, projectSprite, type VisSprite } from './sprites';
import { loadTextures } from './textures';
import { initViewTables, setupFrame } from './view';
import { ColumnClips, storeWallRange, type WallSeg } from './walls';

const F = FRACUNIT;
const tables = initViewTables(); // 320 × 168, centery 84
const view = setupFrame({ x: 0, y: 0, angle: 0 }, 41 * F); // origin, eyes at 41, facing east
const BG = 1;
const SPRITE = 9;

/** 'POST': a solid 32 × 50 picture in colour 9, its hot spot in the middle of its bottom edge. */
const sprites = initSprites(
  Wad.fromBuffer(
    buildWad([
      { name: 'S_START' },
      { name: 'POSTA0', data: withOffsets(solidPatchLump(32, 50, SPRITE), 16, 50) },
      { name: 'S_END' },
    ]),
  ),
  ['POST'],
);

/** A patch lump with its leftoffset / topoffset set (bytes 4–7 of the header). */
function withOffsets(lump: Uint8Array<ArrayBuffer>, left: number, top: number): Uint8Array<ArrayBuffer> {
  const header = new DataView(lump.buffer, lump.byteOffset, 8);
  header.setInt16(4, left, true);
  header.setInt16(6, top, true);
  return lump;
}

/** The POST thing 128 ahead, feet at `z`: columns 140–179, scale 1.25, rows 73–135 when z = 0. */
function postAhead(z = 0): VisSprite {
  return projectSprite(tables, view, sprites, { x: 128 * F, y: 0, z: z * F, angle: 0, sprite: 0, frame: 0, flags: 0 }, new Uint8Array(48))!;
}

/** A seg running south along x = `x` (map units), as a drawseg's curline. Its front faces west, towards the viewer. */
function southSeg(x: number): WallSeg {
  const v1 = { x: x * F, y: 64 * F };
  const v2 = { x: x * F, y: -64 * F };
  const sector = { floorheight: 0, ceilingheight: 128 * F, floorpic: 'F', ceilingpic: 'C', lightlevel: 160 };
  return {
    v1,
    v2,
    angle: pointToAngle2(v1.x, v1.y, v2.x, v2.y),
    offset: 0,
    linedef: { flags: 0 },
    frontsector: sector,
    backsector: sector,
    sidedef: { toptexture: '-', bottomtexture: '-', midtexture: '-', textureoffset: 0, rowoffset: 0 },
  };
}

/** A hand-made drawseg over columns x1..x2. Top and bottom are its window rows (covered down to / up from). */
function drawseg(
  x1: number,
  x2: number,
  more: Partial<Omit<DrawSeg, 'sprtopclip' | 'sprbottomclip'>> & { top?: number; bottom?: number } = {},
): DrawSeg {
  const { top = -1, bottom = 168, ...rest } = more;
  return {
    curline: southSeg(100),
    x1,
    x2,
    scale1: 2 * F,
    scale2: 2 * F,
    scalestep: 0,
    silhouette: SIL_BOTH,
    bsilheight: MAXINT,
    tsilheight: MININT,
    sprtopclip: new Int16Array(320).fill(top),
    sprbottomclip: new Int16Array(320).fill(bottom),
    maskedtexturecol: null,
    ...rest,
  };
}

/** Draws the POST (feet at `z`) with `segs` as this frame's drawsegs (nearest first); returns the framebuffer. */
function drawWith(segs: DrawSeg[], z = 0): Framebuffer {
  const fb = new Framebuffer();
  fb.fillRect(0, 0, 320, 168, BG);
  const drawsegs = new DrawSegs(320, 168);
  drawsegs.list.push(...segs);
  const frame: MaskedFrame = {
    fb,
    tables,
    view,
    drawsegs,
    textures: null,
    colormaps: null,
    lights: initLightTables(),
    extralight: 0,
  };
  new MaskedPass(tables.viewwidth).drawSprite(frame, sprites, postAhead(z));
  return fb;
}

/** Column x's sprite rows, as [first, last], or null if none. */
function spriteRows(fb: Framebuffer, x: number): [number, number] | null {
  let first = -1;
  let last = -1;
  for (let y = 0; y < 168; y++) {
    if (fb.getPixel(x, y) !== SPRITE) continue;
    if (first < 0) first = y;
    last = y;
  }
  return first < 0 ? null : [first, last];
}

describe('drawSprite: a sprite clipped to the walls in front of it (R_DrawSprite)', () => {
  it('with no walls, the whole sprite is drawn: columns 140–179, rows 73–135', () => {
    const vis = postAhead();
    expect([vis.x1, vis.x2]).toEqual([140, 179]);
    const fb = drawWith([]);
    for (let x = 140; x <= 179; x++) expect([x, spriteRows(fb, x)]).toEqual([x, [73, 135]]);
    expect(spriteRows(fb, 139)).toBeNull();
    expect(spriteRows(fb, 180)).toBeNull();
  });

  it('a solid wall nearer than the sprite (bigger scale) hides it in exactly the columns they share', () => {
    const fb = drawWith([drawseg(150, 159, { top: 168, bottom: -1 })]);
    for (let x = 150; x <= 159; x++) expect([x, spriteRows(fb, x)]).toEqual([x, null]);
    expect(spriteRows(fb, 149)).toEqual([73, 135]);
    expect(spriteRows(fb, 160)).toEqual([73, 135]);
  });

  it('a wall farther away (smaller scale) is behind the sprite: no clipping', () => {
    const fb = drawWith([drawseg(150, 159, { top: 168, bottom: -1, scale1: F, scale2: F })]);
    for (let x = 140; x <= 179; x++) expect([x, spriteRows(fb, x)]).toEqual([x, [73, 135]]);
  });

  it("a wall whose scale range straddles the sprite's: the sprite's side of its line decides", () => {
    // From scale 1 to 2 across its columns: nearer at one end, farther at the other.
    const straddle = (lineX: number) => drawseg(150, 159, { top: 168, bottom: -1, scale1: F, scale2: 2 * F, curline: southSeg(lineX) });
    // Line at x = 100: the sprite (x = 128) is behind it, on its back side: hidden.
    expect(spriteRows(drawWith([straddle(100)]), 155)).toBeNull();
    // Line at x = 160: the sprite is on its front side, between us and it: drawn.
    expect(spriteRows(drawWith([straddle(160)]), 155)).toEqual([73, 135]);
  });

  it('a ledge in front (bottom silhouette): rows from its window edge down are hidden, if the feet are below it', () => {
    const ledge = drawseg(140, 179, { silhouette: SIL_BOTTOM, bsilheight: 16 * F, bottom: 120 });
    expect(spriteRows(drawWith([ledge]), 160)).toEqual([73, 119]);
    // Feet at the ledge's height (or above): it stands on top, nothing to
    // hide, even with the window edge (row 120) pulled up over it.
    const higherEdge = drawseg(140, 179, { silhouette: SIL_BOTTOM, bsilheight: 16 * F, bottom: 100 });
    expect(spriteRows(drawWith([higherEdge], 16), 160)).toEqual(spriteRows(drawWith([], 16), 160));
    expect(spriteRows(drawWith([higherEdge], 15), 160)).toEqual([54, 99]); // 1 unit lower: clipped at the edge
  });

  it('a lintel in front (top silhouette): rows down to its window edge are hidden, if the top is above it', () => {
    const lintel = drawseg(140, 179, { silhouette: SIL_TOP, tsilheight: 40 * F, top: 90 });
    expect(spriteRows(drawWith([lintel]), 160)).toEqual([91, 135]);
    // The sprite's top is 50 up. With the lip at 64 it's below it: not clipped.
    const high = drawseg(140, 179, { silhouette: SIL_TOP, tsilheight: 64 * F, top: 90 });
    expect(spriteRows(drawWith([high]), 160)).toEqual([73, 135]);
  });

  it('a plain window (no silhouette, no masked texture) hides nothing, however near', () => {
    const fb = drawWith([drawseg(140, 179, { silhouette: SIL_NONE, top: 168, bottom: -1 })]);
    expect(spriteRows(fb, 160)).toEqual([73, 135]);
  });

  it('VANILLA: the last drawseg in front wins each column: its window copy already includes every nearer wall', () => {
    // Drawn front to back, so list[1] was drawn after list[0] and its copy
    // of the window is the narrower one. The scan runs from the end.
    const near = drawseg(140, 179, { silhouette: SIL_BOTTOM, bottom: 130 });
    const far = drawseg(140, 179, { silhouette: SIL_BOTTOM, bottom: 110, scale1: 1.5 * F, scale2: 1.5 * F });
    expect(spriteRows(drawWith([near, far]), 160)).toEqual([73, 109]);
  });

  it('both silhouettes at once: clipped from the top and the bottom', () => {
    const fb = drawWith([drawseg(140, 179, { silhouette: SIL_BOTH, top: 80, bottom: 100 })]);
    expect(spriteRows(fb, 160)).toEqual([81, 99]);
    expect(SIL_TOP | SIL_BOTTOM).toBe(SIL_BOTH);
  });
});

// --- Masked middle textures -------------------------------------------------

/**
 * Texture BARS: one 128 × 64 patch. Even columns are bars: rows 0–15 and
 * 32–63, a gap at 16–31. Odd columns are empty: gaps between the bars.
 * (TEXTURE1 starts with a dummy, since texture 0 can't go on a wall.)
 */
const BAR = 5;
const barsWad = Wad.fromBuffer(
  buildWad([
    { name: 'PNAMES', data: pnamesLump(['DUMMY', 'BARSP']) },
    {
      name: 'TEXTURE1',
      data: textureLump([
        { name: 'AASHITTY', width: 8, height: 8, patches: [{ originx: 0, originy: 0, patch: 0 }] },
        { name: 'BARS', width: 128, height: 64, patches: [{ originx: 0, originy: 0, patch: 1 }] },
      ]),
    },
    { name: 'DUMMY', data: solidPatchLump(8, 8, 0) },
    {
      name: 'BARSP',
      data: patchLump({
        width: 128,
        height: 64,
        columns: Array.from({ length: 128 }, (_, x) =>
          x % 2 ? [] : [
            { topdelta: 0, pixels: Array<number>(16).fill(BAR) },
            { topdelta: 32, pixels: Array<number>(32).fill(BAR) },
          ],
        ),
      }),
    },
  ]),
);
const barsTextures = loadTextures(barsWad);

/** A sector between floor and ceiling (map units). */
const room = (floor: number, ceiling: number) => ({
  floorheight: floor * F,
  ceilingheight: ceiling * F,
  floorpic: 'F',
  ceilingpic: 'C',
  lightlevel: 160,
});

/** A two-sided seg `d` ahead, square-on, from `front` into `back`, with BARS in the middle. */
function barsAhead(d: number, front = room(0, 72), back = room(0, 72), flags = 0): WallSeg {
  return {
    ...southSeg(d),
    linedef: { flags },
    frontsector: front,
    backsector: back,
    sidedef: { toptexture: '-', bottomtexture: '-', midtexture: 'BARS', textureoffset: 0, rowoffset: 0 },
  };
}

/**
 * A frame with the BARS seg(s) stored by the wall pass, nearest first, over
 * a background. `window` narrows every column's open window first, as
 * nearer walls would have.
 */
function barsFrame(segs: WallSeg[], window?: { top: number; bottom: number }, colormaps: Colormaps | null = null) {
  const fb = new Framebuffer();
  fb.fillRect(0, 0, 320, 168, BG);
  const drawsegs = new DrawSegs(320, 168);
  const clips = new ColumnClips(320, 168);
  if (window) {
    clips.ceilingclip.fill(window.top);
    clips.floorclip.fill(window.bottom);
  }
  for (const seg of segs) {
    const span = addLine(tables, view, seg)!;
    storeWallRange(tables, view, seg, span.angle1, span.x1, span.x2, barsTextures, clips, () => {}, undefined, drawsegs);
  }
  const lights = initLightTables();
  const frame: MaskedFrame = { fb, tables, view, drawsegs, textures: barsTextures, colormaps, lights, extralight: 0 };
  return { fb, frame, drawsegs };
}

/** Column x's runs of non-background rows: [colour, first, last]. */
function runs(fb: Framebuffer, x: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let y = 0; y < 168; y++) {
    const c = fb.getPixel(x, y);
    if (c === BG) continue;
    const last = out.at(-1);
    if (last && last[0] === c && last[2] === y - 1) last[2] = y;
    else out.push([c, y, y]);
  }
  return out;
}

/** The first screen column from 160 on that shows a bar (an even texture column). */
function barColumn(ds: DrawSeg): number {
  let x = 160;
  while (ds.maskedtexturecol![x]! % 2) x++;
  return x;
}

describe('renderMaskedSegRange: a see-through middle texture (R_RenderMaskedSegRange)', () => {
  it('draws the bars post by post; the gaps between and inside them show what was there', () => {
    const { fb, frame, drawsegs } = barsFrame([barsAhead(128)]);
    const ds = drawsegs.list[0]!;
    const cols = Int16Array.from(ds.maskedtexturecol!);
    new MaskedPass(320).renderMaskedSegRange(frame, ds, ds.x1, ds.x2);
    // Hung from the ceiling (72, so 31 above the eye) at scale 1.25: the
    // texture's top is row 84 − 38.75. Rows 0–15 → 46–65, 32–63 → 86–125.
    let bars = 0;
    for (let x = ds.x1; x <= ds.x2; x++) {
      if (cols[x]! % 2) expect([x, runs(fb, x)]).toEqual([x, []]);
      else {
        expect([x, runs(fb, x)]).toEqual([x, [[BAR, 46, 65], [BAR, 86, 125]]]);
        bars++;
      }
    }
    expect(bars).toBeGreaterThan(50);
  });

  it('each column is drawn once: it is marked done (MAXSHORT), and a second call draws nothing', () => {
    const { frame, drawsegs } = barsFrame([barsAhead(128)]);
    const ds = drawsegs.list[0]!;
    const pass = new MaskedPass(320);
    pass.renderMaskedSegRange(frame, ds, 150, 159);
    for (let x = 150; x <= 159; x++) expect(ds.maskedtexturecol![x]).toBe(MAXSHORT);
    expect(ds.maskedtexturecol![160]).not.toBe(MAXSHORT);
    frame.fb.fillRect(0, 0, 320, 168, BG);
    pass.renderMaskedSegRange(frame, ds, ds.x1, ds.x2);
    for (let x = 150; x <= 159; x++) expect([x, runs(frame.fb, x)]).toEqual([x, []]);
  });

  it('ML_DONTPEGBOTTOM stands the texture on the higher floor instead', () => {
    // Floors 0 and 8: the texture's bottom on 8, so its top is 72 up, 31
    // above the eye: the same rows as hanging from a 72 ceiling.
    const { fb, frame, drawsegs } = barsFrame([barsAhead(128, room(0, 128), room(8, 128), ML_DONTPEGBOTTOM)]);
    const ds = drawsegs.list[0]!;
    const x = barColumn(ds);
    new MaskedPass(320).renderMaskedSegRange(frame, ds, ds.x1, ds.x2);
    expect(runs(fb, x)).toEqual([[BAR, 46, 65], [BAR, 86, 125]]);
  });

  it("stays inside the window the wall pass saved: what nearer walls covered stays covered", () => {
    const { fb, frame, drawsegs } = barsFrame([barsAhead(128)], { top: 60, bottom: 100 });
    const ds = drawsegs.list[0]!;
    const x = barColumn(ds);
    new MaskedPass(320).renderMaskedSegRange(frame, ds, ds.x1, ds.x2);
    expect(runs(fb, x)).toEqual([[BAR, 61, 65], [BAR, 86, 99]]);
  });

  it('is lit like a wall: the sector band with fake contrast, then the column scale picks the colormap', () => {
    // Colormap n paints everything colour 100 + n, so the pixel says which map was used.
    const colormaps: Colormaps = Array.from({ length: 34 }, (_, n) => new Uint8Array(256).fill(100 + n));
    const { fb, frame, drawsegs } = barsFrame([barsAhead(128)], undefined, colormaps);
    const ds = drawsegs.list[0]!;
    const x = barColumn(ds);
    new MaskedPass(320).renderMaskedSegRange(frame, ds, ds.x1, ds.x2);
    const expected = columnColormap(wallLights(frame.lights, 160, ds.curline), ds.scale1);
    expect(fb.getPixel(x, 50)).toBe(100 + expected);
  });

  it('with a fixed colormap (light amplification, invulnerability) every column uses it instead', () => {
    const colormaps: Colormaps = Array.from({ length: 34 }, (_, n) => new Uint8Array(256).fill(100 + n));
    const { fb, frame, drawsegs } = barsFrame([barsAhead(128)], undefined, colormaps);
    frame.fixedcolormap = colormaps[32]!;
    const ds = drawsegs.list[0]!;
    new MaskedPass(320).renderMaskedSegRange(frame, ds, ds.x1, ds.x2);
    const drawn = new Set<number>();
    for (let x = ds.x1; x <= ds.x2; x++) for (let y = 0; y < 168; y++) if (fb.getPixel(x, y) !== BG) drawn.add(fb.getPixel(x, y));
    expect([...drawn]).toEqual([132]);
  });

  it('with no textures (a WAD without TEXTURE1) draws nothing', () => {
    const { fb, frame, drawsegs } = barsFrame([barsAhead(128)]);
    new MaskedPass(320).renderMaskedSegRange({ ...frame, textures: null }, drawsegs.list[0]!, 0, 319);
    for (let x = 0; x < 320; x += 7) expect(runs(fb, x)).toEqual([]);
  });
});

describe('drawSprite and masked walls behind it', () => {
  it('draws the part of a fence behind the sprite first, in its columns only, so the sprite goes on top', () => {
    // Bars 192 ahead (scale 0.83), the POST 128 ahead in front of them.
    const { fb, frame, drawsegs } = barsFrame([barsAhead(192)]);
    const ds = drawsegs.list[0]!;
    const x = barColumn(ds);
    new MaskedPass(320).drawSprite(frame, sprites, postAhead());
    // Above the sprite (its top is row 73) the bars show; then the sprite.
    const column = runs(fb, x);
    expect(column[0]![0]).toBe(BAR);
    expect(column.at(-1)).toEqual([SPRITE, 73, 135]);
    // Outside the sprite's columns (140–179) the fence isn't drawn yet.
    expect(runs(fb, 120)).toEqual([]);
    for (let c = 140; c <= 179; c++) expect(ds.maskedtexturecol![c]).toBe(MAXSHORT);
  });
});

describe('drawMasked: the masked pass, after the walls and planes (R_DrawMasked)', () => {
  it('a sprite behind a fence: drawn whole into the open window, then the bars go over it', () => {
    // Bars 96 ahead (scale 1.67), the POST 128 ahead behind them.
    const { fb, frame, drawsegs } = barsFrame([barsAhead(96)]);
    const ds = drawsegs.list[0]!;
    const bar = barColumn(ds);
    let gap = 160;
    while (ds.maskedtexturecol![gap]! % 2 === 0) gap++;
    new MaskedPass(320).drawMasked(frame, sprites, [postAhead()]);
    // Through a gap between the bars: the whole sprite.
    expect(runs(fb, gap)).toEqual([[SPRITE, 73, 135]]);
    // On a bar: its first post (from row 33) over the sprite's top, the
    // sprite through the bar's own gap, then its second post (86–138),
    // which covers the rest of the sprite (down to 135).
    // VANILLA QUIRK: the first post ends at row 59 and a hair, so row 59
    // reads one past its 16 pixels: the pad byte, a copy of the last pixel.
    expect(runs(fb, bar)).toEqual([[BAR, 33, 59], [SPRITE, 73, 85], [BAR, 86, 138]]);
  });

  it('masked walls no sprite needed are drawn at the end, whole, even with no sprites at all', () => {
    const { fb, frame, drawsegs } = barsFrame([barsAhead(128)]);
    const ds = drawsegs.list[0]!;
    const bar = barColumn(ds);
    new MaskedPass(320).drawMasked(frame, null, []);
    expect(runs(fb, bar)).toEqual([[BAR, 46, 65], [BAR, 86, 125]]);
    for (let x = ds.x1; x <= ds.x2; x++) expect(ds.maskedtexturecol![x]).toBe(MAXSHORT);
  });

  it('sprites far to near: the near one over the far one where they overlap', () => {
    const { fb, frame } = barsFrame([]);
    // The far one 256 ahead and 40 to the right (scale 0.625): columns
    // about 165–185, half behind the near one (140–179). Colormap 1 paints it 7.
    const far = projectSprite(tables, view, sprites, { x: 256 * F, y: -40 * F, z: 0, angle: 0, sprite: 0, frame: 0, flags: 0 }, new Uint8Array(48))!;
    far.colormap = 1;
    frame.colormaps = Array.from({ length: 34 }, (_, n) => (n === 1 ? new Uint8Array(256).fill(7) : Uint8Array.from({ length: 256 }, (_, i) => i)));
    // Listed near first: the pass sorts them.
    new MaskedPass(320).drawMasked(frame, sprites, [postAhead(), far]);
    expect(far.x1).toBeLessThan(179);
    expect(fb.getPixel(far.x1 + 1, 100)).toBe(SPRITE);
    expect(fb.getPixel(far.x2 - 1, 100)).toBe(7);
  });
});
