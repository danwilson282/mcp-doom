import { describe, expect, it } from '@jest/globals';
import { patchLump, pnamesLump, solidPatchLump, textureLump } from '../../../test/helpers/patchBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import type { Vertex } from '../map/types';
import { FRACUNIT } from '../math/fixed';
import {
  COLORMAP_GRID,
  drawColormapGrid,
  drawPaletteSwatch,
  drawProjection,
  PALETTE_SWATCH,
  PALETTE_SWATCH_HASH,
  PROJECTION_RAMP,
  ROOM_MARKER_COLOR,
  STATUS_BAR_COLOR,
  TICK_HEIGHT,
  WHITE,
} from './debugViews';
import { ClipRanges } from './clipRanges';
import {
  CLIP_OVERLAY,
  describeSprite,
  describeTexture,
  drawClipOverlay,
  drawMobjOverlay,
  drawPlaneOverlay,
  MOBJ_OVERLAY,
  drawSpriteBrowser,
  drawTextureBrowser,
  PLANE_OVERLAY,
  planeColor,
  SPRITE_BROWSER,
  spriteBox,
  TEXTURE_BROWSER,
} from './debugViews';
import { initSprites } from './sprites';
import { MAXVISPLANES } from './planes';
import { drawDebugText } from './debugText';
import { fnv1a, Framebuffer } from './Framebuffer';
import { loadTextures } from './textures';
import { Wad } from '../wad/Wad';
import { COLORMAP_COUNT, loadColormap } from './palette';
import { initViewTables, pointToX, setupFrame } from './view';

describe('drawPaletteSwatch', () => {
  const fb = new Framebuffer();
  drawPaletteSwatch(fb);
  const { x, y, cellWidth, cellHeight } = PALETTE_SWATCH;

  it('draws index row * 16 + col in each cell of a 16×16 grid', () => {
    for (let row = 0; row < 16; row++) {
      for (let col = 0; col < 16; col++) {
        const left = x + col * cellWidth;
        const top = y + row * cellHeight;
        // Both corners of the cell, so a wrong cell size shows up too.
        expect(fb.getPixel(left, top)).toBe(row * 16 + col);
        expect(fb.getPixel(left + cellWidth - 1, top + cellHeight - 1)).toBe(row * 16 + col);
      }
    }
  });

  it('makes cells 12 × 10 so they look square after the 1.2 pixel stretch, centred on screen', () => {
    expect([cellWidth, cellHeight]).toEqual([12, 10]);
    expect(x * 2 + 16 * cellWidth).toBe(320);
    expect(y * 2 + 16 * cellHeight).toBe(200);
  });

  it('does not depend on any palette: the same 256 indices for every WAD', () => {
    expect(fb.hash()).toBe(PALETTE_SWATCH_HASH);
  });
});

describe('drawColormapGrid', () => {
  // Synthetic colormaps: map m sends colour i to (i + m) & 0xff, so every pixel is checkable.
  const lump = new Uint8Array(COLORMAP_COUNT * 256);
  for (let m = 0; m < COLORMAP_COUNT; m++) for (let i = 0; i < 256; i++) lump[m * 256 + i] = (i + m) & 0xff;
  const colormaps = loadColormap(lump);
  const fb = new Framebuffer();
  drawColormapGrid(fb, colormaps);
  const { x, rowTop, rowHeight } = COLORMAP_GRID;

  it('draws colormaps[row][col] at column col of row row, for all 34 rows', () => {
    for (let row = 0; row < COLORMAP_COUNT; row++) {
      for (const col of [0, 1, 128, 255]) {
        expect(fb.getPixel(x + col, rowTop(row))).toBe((col + row) & 0xff);
        expect(fb.getPixel(x + col, rowTop(row) + rowHeight - 1)).toBe((col + row) & 0xff);
      }
    }
  });

  it('frames the grid and separates the 32 light levels from the two special maps', () => {
    expect(fb.getPixel(x - 1, rowTop(0))).toBe(WHITE); // left edge
    expect(fb.getPixel(x + 256, rowTop(33))).toBe(WHITE); // right edge
    expect(fb.getPixel(x + 10, rowTop(0) - 1)).toBe(WHITE); // top
    expect(fb.getPixel(x + 10, rowTop(33) + rowHeight)).toBe(WHITE); // bottom
    expect(fb.getPixel(x + 10, rowTop(32) - 1)).toBe(WHITE); // separator between rows 31 and 32
    expect(rowTop(32)).toBe(rowTop(31) + rowHeight + 1);
  });

  it('fits on the 320×200 screen', () => {
    expect(x - 1).toBeGreaterThanOrEqual(0);
    expect(x + 256).toBeLessThan(320);
    expect(rowTop(0) - 1).toBeGreaterThanOrEqual(0);
    expect(rowTop(33) + rowHeight).toBeLessThan(200);
  });
});

describe('drawProjection: where map vertices land on the screen', () => {
  const tables = initViewTables(); // 320 × 168
  const view = setupFrame({ x: 0, y: 0, angle: 0 }, 0); // at the origin, facing east
  const v = (x: number, y: number): Vertex => ({ x: x * FRACUNIT, y: y * FRACUNIT });
  const col = (vertex: Vertex) => pointToX(tables, view, vertex.x, vertex.y);

  // A room ahead, from x 32 to 96 and y −16 to 16, with all four corners in
  // view; and two vertices that belong to some other sector.
  const room = { floorheight: 0 } as const;
  const elsewhere = { floorheight: 0 } as const;
  const [ne, nw, sw, se] = [v(96, 16), v(32, 16), v(32, -16), v(96, -16)];
  const near = v(32, 0); // straight ahead, 32 units
  const far = v(2000, 0); // straight ahead, 2000 units
  const line = (v1: Vertex, v2: Vertex, frontsector: object, backsector: object | null = null) => ({
    v1,
    v2,
    frontsector,
    backsector,
  });
  const level = {
    vertexes: [ne, nw, sw, se, near, far],
    lines: [line(ne, nw, room), line(nw, sw, room), line(sw, se, room), line(se, ne, room), line(near, far, elsewhere)],
  };

  /** The colours down rows y0..y1 − 1 of column x, as a set. */
  const colours = (fb: Framebuffer, x: number, y0: number, y1: number): Set<number> =>
    new Set(Array.from({ length: y1 - y0 }, (_, i) => fb.getPixel(x, y0 + i)));

  it('marks each corner of the room you are in with a full-height marker at its column', () => {
    const fb = new Framebuffer();
    drawProjection(fb, tables, view, level, room);
    for (const corner of [ne, nw, sw, se]) {
      expect(colours(fb, col(corner)!, 0, tables.viewheight)).toEqual(new Set([ROOM_MARKER_COLOR]));
    }
  });

  it('marks every other vertex in view with a short tick along the top, shaded by distance', () => {
    const fb = new Framebuffer();
    drawProjection(fb, tables, view, level, null); // no room: ticks only
    expect(colours(fb, 160, 0, TICK_HEIGHT)).toEqual(new Set([PROJECTION_RAMP[0]])); // near wins the shared column
    expect(colours(fb, 160, TICK_HEIGHT, tables.viewheight)).toEqual(new Set([0]));
    const farOnly = new Framebuffer();
    drawProjection(farOnly, tables, view, { vertexes: [far], lines: [] }, null);
    expect(colours(farOnly, 160, 0, TICK_HEIGHT)).toEqual(new Set([PROJECTION_RAMP[PROJECTION_RAMP.length - 1]]));
  });

  it('puts marks only where pointToX says: nothing for vertices behind or beside the view', () => {
    const fb = new Framebuffer();
    const vertexes = [v(100, 20), v(100, -60), v(-100, 0), v(0, 100), v(100, 200)];
    drawProjection(fb, tables, view, { vertexes, lines: [] }, null);
    const marked = Array.from({ length: 320 }, (_, x) => x).filter((x) => fb.getPixel(x, 0) !== 0);
    expect(marked).toEqual([col(vertexes[0]!), col(vertexes[1]!)]);
  });

  it('leaves out ticks for vertices more than 2048 units ahead', () => {
    const fb = new Framebuffer();
    // Not 2048 itself: finecosine[0] is cos of half a fine step, a hair under
    // 1, so a vertex 2048 straight ahead measures 2047.99… and still counts.
    drawProjection(fb, tables, view, { vertexes: [v(2100, 0)], lines: [] }, null);
    expect(colours(fb, 160, 0, TICK_HEIGHT)).toEqual(new Set([0]));
  });

  it('skips a vertex on the right edge of the view: column edge 320 is past the last column', () => {
    const fb = new Framebuffer();
    expect(() => drawProjection(fb, tables, view, { vertexes: [v(100, -100)], lines: [] }, null)).not.toThrow();
    expect(fb.pixels.slice(0, 320).every((p) => p === 0)).toBe(true);
  });

  it('fills the 32 rows below the 3D view, where the status bar will go', () => {
    const fb = new Framebuffer();
    drawProjection(fb, tables, view, { vertexes: [], lines: [] }, null);
    expect(fb.getPixel(0, 167)).toBe(0);
    expect(fb.getPixel(0, 168)).toBe(STATUS_BAR_COLOR);
    expect(fb.getPixel(319, 199)).toBe(STATUS_BAR_COLOR);
  });
});

describe('drawClipOverlay: the occlusion counter and the open columns', () => {
  const viewheight = 168;
  const stats = { subsectors: 12, segs: 40, walls: 9, passes: 3, columns: 200, uppers: 50, lowers: 20, full: false, visplanes: 20, vissprites: 0, drawsegs: 0, maskedsegs: 0 };
  const totals = { subsectors: 698, segs: 2233 };

  function draw(solidsegs: ClipRanges): Framebuffer {
    const fb = new Framebuffer();
    fb.clear(1);
    drawClipOverlay(fb, viewheight, stats, totals, solidsegs);
    return fb;
  }

  it('draws only in the status-bar rows: the 3D view above is untouched', () => {
    const fb = draw(new ClipRanges(320));
    for (let y = 0; y < viewheight; y++) for (let x = 0; x < 320; x++) expect(fb.getPixel(x, y)).toBe(1);
  });

  it('the strip shows each column open (green) or covered by a solid wall (black)', () => {
    const solidsegs = new ClipRanges(320);
    solidsegs.clipSolid(0, 99, () => {});
    solidsegs.clipSolid(200, 249, () => {});
    const fb = draw(solidsegs);
    const { stripY, stripHeight, open, covered } = CLIP_OVERLAY;
    for (let x = 0; x < 320; x++) {
      const want = x < 100 || (x >= 200 && x < 250) ? covered : open;
      for (let y = stripY; y < stripY + stripHeight; y++) expect([x, y, fb.getPixel(x, y)]).toEqual([x, y, want]);
    }
  });

  it('writes the counters in the text colour', () => {
    const fb = draw(new ClipRanges(320));
    let text = 0;
    for (let y = viewheight; y < CLIP_OVERLAY.stripY; y++) {
      for (let x = 0; x < 320; x++) if (fb.getPixel(x, y) === CLIP_OVERLAY.text) text++;
    }
    expect(text).toBeGreaterThan(100);
  });

  it('is deterministic: the same frame always hashes the same', () => {
    expect(draw(new ClipRanges(320)).hash()).toBe(draw(new ClipRanges(320)).hash());
  });
});

describe('drawPlaneOverlay: the visplane count against the vanilla limit', () => {
  const viewheight = 168;
  const stats = { subsectors: 12, segs: 40, walls: 9, passes: 3, columns: 320, uppers: 50, lowers: 20, full: true, visplanes: 44, vissprites: 0, drawsegs: 0, maskedsegs: 0 };
  function draw(visplanes: number): Framebuffer {
    const fb = new Framebuffer();
    fb.clear(1);
    drawPlaneOverlay(fb, viewheight, { ...stats, visplanes });
    return fb;
  }

  it('draws only in the status-bar rows', () => {
    const fb = draw(44);
    for (let y = 0; y < viewheight; y++) for (let x = 0; x < 320; x++) expect(fb.getPixel(x, y)).toBe(1);
  });

  it('the gauge has a slot per plane, in that plane\'s colour, and empty slots up to the limit', () => {
    const fb = draw(44);
    const { gaugeX, gaugeY, slotWidth, empty, limit } = PLANE_OVERLAY;
    const slot = (n: number) => fb.getPixel(gaugeX + n * slotWidth, gaugeY);
    for (let n = 0; n < 44; n++) expect([n, slot(n)]).toEqual([n, planeColor(n)]);
    for (let n = 44; n < MAXVISPLANES; n++) expect([n, slot(n)]).toEqual([n, empty]);
    // A tick marks where vanilla runs out.
    expect(fb.getPixel(gaugeX + MAXVISPLANES * slotWidth, gaugeY)).toBe(limit);
  });

  it('past 128 the extra slots run on beyond the tick, in the overflow colour, and the text changes', () => {
    const { gaugeX, gaugeY, slotWidth, overflow } = PLANE_OVERLAY;
    const fb = draw(MAXVISPLANES + 5);
    for (let n = MAXVISPLANES; n < MAXVISPLANES + 5; n++) {
      expect(fb.getPixel(gaugeX + (n + 1) * slotWidth, gaugeY)).toBe(overflow);
    }
    const textRows = (f: Framebuffer) => f.pixels.subarray(viewheight * 320, PLANE_OVERLAY.gaugeY * 320);
    expect(textRows(fb)).not.toEqual(textRows(draw(MAXVISPLANES)));
  });

  it('writes the count in the text colour', () => {
    const fb = draw(44);
    let text = 0;
    for (let y = viewheight; y < PLANE_OVERLAY.gaugeY; y++) for (let x = 0; x < 320; x++) if (fb.getPixel(x, y) === PLANE_OVERLAY.text) text++;
    expect(text).toBeGreaterThan(50);
  });
});

describe('drawMobjOverlay: the map things spawned, and per skill', () => {
  const viewheight = 168;
  // MAP01's counts (mobjs, kills, items) at skills 1–5.
  const counts = [
    { mobjs: 115, kills: 11, items: 32 },
    { mobjs: 115, kills: 11, items: 32 },
    { mobjs: 121, kills: 18, items: 32 },
    { mobjs: 128, kills: 28, items: 32 },
    { mobjs: 128, kills: 28, items: 32 },
  ];
  function draw(skill: number): Framebuffer {
    const fb = new Framebuffer();
    fb.clear(1);
    drawMobjOverlay(fb, viewheight, skill, counts, 121);
    return fb;
  }
  /** Pixels of `color` in skill column n (0–4), over the overlay's rows. */
  const inColumn = (fb: Framebuffer, n: number, color: number): number => {
    const { columnX, columnWidth } = MOBJ_OVERLAY;
    let found = 0;
    for (let y = viewheight; y < 200; y++) {
      for (let x = columnX + n * columnWidth; x < columnX + (n + 1) * columnWidth; x++) if (fb.getPixel(x, y) === color) found++;
    }
    return found;
  };

  it('draws only in the status-bar rows', () => {
    const fb = draw(2);
    for (let y = 0; y < viewheight; y++) for (let x = 0; x < 320; x++) expect(fb.getPixel(x, y)).toBe(1);
  });

  it("the current skill's column is in the highlight colour, the others in the text colour", () => {
    for (const skill of [0, 2, 4]) {
      const fb = draw(skill);
      for (let n = 0; n < 5; n++) {
        const [hi, text] = [inColumn(fb, n, MOBJ_OVERLAY.current), inColumn(fb, n, MOBJ_OVERLAY.text)];
        expect([n, hi > 0, text > 0]).toEqual([n, n === skill, n !== skill]);
      }
    }
  });

  it('different counts draw differently', () => {
    const fb = new Framebuffer();
    drawMobjOverlay(fb, viewheight, 2, counts, 120);
    expect(fb.hash()).not.toBe(draw(2).hash());
  });

  /** The overlay's two player rows, right of the table: the pixels drawn there, as a string per row. */
  function playerRows(fb: Framebuffer): string[] {
    const { thinkersX, rowsY } = MOBJ_OVERLAY;
    return [rowsY[2]!, rowsY[3]!].map((y0) => {
      let row = '';
      for (let y = y0; y < y0 + 5; y++) for (let x = thinkersX; x < 320; x++) row += fb.getPixel(x, y) === MOBJ_OVERLAY.text ? '#' : '.';
      return row;
    });
  }

  it('Lesson 35b: shows where the player’s mobj is filed, its sector and block, and how many share each list', () => {
    const fb = new Framebuffer();
    drawMobjOverlay(fb, viewheight, 2, counts, 122, { sector: 37, sectorThings: 4, block: { bx: 12, by: 8 }, blockThings: 1 });
    const expected = new Framebuffer();
    expected.fillRect(0, viewheight, 320, 200 - viewheight, 0);
    drawDebugText(expected, MOBJ_OVERLAY.thinkersX, MOBJ_OVERLAY.rowsY[2]!, 'PLAYER: SECTOR 37 LIST 4', MOBJ_OVERLAY.text);
    drawDebugText(expected, MOBJ_OVERLAY.thinkersX, MOBJ_OVERLAY.rowsY[3]!, 'BLOCK 12/8 LIST 1', MOBJ_OVERLAY.text);
    expect(playerRows(fb)).toEqual(playerRows(expected));
  });

  it('off the blockmap grid the block row says so; with no player both rows are empty', () => {
    const off = new Framebuffer();
    drawMobjOverlay(off, viewheight, 2, counts, 122, { sector: 3, sectorThings: 1, block: null, blockThings: 0 });
    const expected = new Framebuffer();
    drawDebugText(expected, MOBJ_OVERLAY.thinkersX, MOBJ_OVERLAY.rowsY[3]!, 'BLOCK NONE', MOBJ_OVERLAY.text);
    expect(playerRows(off)[1]).toBe(playerRows(expected)[1]);
    expect(playerRows(draw(2)).every((row) => !row.includes('#'))).toBe(true);
  });
});

describe('drawTextureBrowser: one wall texture, its size and its patches', () => {
  // A 4×3 texture of two patches, and a 512×2 one too wide for the screen.
  const wad = Wad.fromBuffer(
    buildWad([
      { name: 'PNAMES', data: pnamesLump(['LEFT', 'RIGHT_1', 'WIDE']) },
      {
        name: 'TEXTURE1',
        data: textureLump([
          { name: 'AASHITTY', width: 2, height: 2, patches: [{ originx: 0, originy: 0, patch: 0 }] },
          {
            name: 'TWO_UP',
            width: 4,
            height: 3,
            patches: [
              { originx: 0, originy: 0, patch: 0 },
              { originx: 2, originy: 1, patch: 1 },
            ],
          },
          { name: 'HUGE', width: 512, height: 2, patches: [{ originx: 0, originy: 0, patch: 2 }] },
          { name: 'ODD', width: 6, height: 2, patches: [{ originx: 0, originy: 0, patch: 0 }] },
        ]),
      },
      { name: 'LEFT', data: solidPatchLump(2, 3, 10) },
      { name: 'RIGHT_1', data: solidPatchLump(2, 2, 20) },
      {
        name: 'WIDE',
        data: patchLump({
          width: 512,
          height: 2,
          columns: Array.from({ length: 512 }, (_, x) => [{ topdelta: 0, pixels: [x & 0xff, 0xff - (x & 0xff)] }]),
        }),
      },
    ]),
  );
  const textures = loadTextures(wad);
  const { top, background } = TEXTURE_BROWSER;

  it('describes the texture: number, name, size, patch count, then the patch names', () => {
    expect(describeTexture(textures, 1)).toEqual([
      'TEXTURE 1 OF 4: TWO_UP',
      '4X3  2 PATCHES',
      'LEFT  RIGHT_1',
    ]);
  });

  it('says when a texture is shown shrunk, and when it wraps before its full width', () => {
    expect(describeTexture(textures, 2)[1]).toBe('512X2  1 PATCH  SHOWN AT 1/2');
    expect(describeTexture(textures, 3)[1]).toBe('6X2  1 PATCH  WRAPS AT 4');
  });

  it('draws the composite at its true size, centred, with the background all round it', () => {
    const fb = new Framebuffer();
    drawTextureBrowser(fb, textures, 1);
    const left = (fb.width - 4) / 2;
    const block = Array.from({ length: 5 }, (_, row) =>
      Array.from({ length: 6 }, (_, col) => fb.getPixel(left - 1 + col, top - 1 + row)),
    );
    const _ = background;
    expect(block).toEqual([
      [_, _, _, _, _, _],
      [_, 10, 10, 0, 0, _], // RIGHT_1 starts a row down: uncovered composite pixels are 0
      [_, 10, 10, 20, 20, _],
      [_, 10, 10, 20, 20, _],
      [_, _, _, _, _, _],
    ]);
  });

  it('shrinks a texture wider than the screen by a power of 2: every other column and row', () => {
    const fb = new Framebuffer();
    drawTextureBrowser(fb, textures, 2);
    // 512 → 256 columns, centred: screen x = 32 + n shows texture column 2n, row 0.
    expect(fb.getPixel(32, top)).toBe(0);
    expect(fb.getPixel(33, top)).toBe(2);
    expect(fb.getPixel(32 + 200, top)).toBe(400 & 0xff);
    expect(fb.getPixel(31, top)).toBe(background);
    expect(fb.getPixel(32 + 256, top)).toBe(background);
    expect(fb.getPixel(33, top + 1)).toBe(background); // 2 rows → 1
  });

  it('draws the description below, in the debug font', () => {
    const fb = new Framebuffer();
    drawTextureBrowser(fb, textures, 1);
    const expected = new Framebuffer();
    expected.clear(background);
    describeTexture(textures, 1).forEach((line, i) =>
      drawDebugText(expected, TEXTURE_BROWSER.textX, TEXTURE_BROWSER.textY + i * TEXTURE_BROWSER.lineHeight, line, WHITE),
    );
    const rowsFromText = (f: Framebuffer) => f.pixels.subarray(TEXTURE_BROWSER.textY * f.width);
    expect(fnv1a(rowsFromText(fb))).toBe(fnv1a(rowsFromText(expected)));
  });
});

describe('drawSpriteBrowser: one frame of a sprite from every direction', () => {
  // TROO: frame A rotates (A2A8 is a 2×1 picture, left pixel 7, right 8);
  // frame B is the same from every side, and has a gap in it. BIG is too wide for a cell.
  const twoTone = patchLump({ width: 2, height: 1, columns: [[{ topdelta: 0, pixels: [7] }], [{ topdelta: 0, pixels: [8] }]] });
  const holed = patchLump({ width: 1, height: 3, columns: [[{ topdelta: 0, pixels: [5] }, { topdelta: 2, pixels: [6] }]] });
  const sprites = initSprites(
    Wad.fromBuffer(
      buildWad([
        { name: 'S_START' },
        { name: 'TROOA1', data: solidPatchLump(1, 1, 1) },
        { name: 'TROOA2A8', data: twoTone },
        { name: 'TROOA3A7', data: solidPatchLump(1, 1, 3) },
        { name: 'TROOA4A6', data: solidPatchLump(1, 1, 4) },
        { name: 'TROOA5', data: solidPatchLump(1, 1, 5) },
        { name: 'TROOB0', data: holed },
        { name: 'BIG_A0', data: solidPatchLump(400, 10, 9) },
        { name: 'S_END' },
      ]),
    ),
    ['TROO', 'NONE', 'BIG_'],
  );
  const { background } = SPRITE_BROWSER;

  /** Where a w×h picture lands in a box: centred across, standing on the box's bottom. */
  const placed = (box: { x: number; y: number; width: number; height: number }, w: number, h: number) => ({
    left: box.x + Math.floor((box.width - w) / 2),
    top: box.y + box.height - h,
  });

  it('describes the sprite and frame, and how the frame was drawn', () => {
    expect(describeSprite(sprites, 0, 0)).toEqual(['SPRITE 0 OF 3: TROO  FRAME A OF 2', '8 ROTATIONS  MIRRORED: 6 7 8']);
    expect(describeSprite(sprites, 0, 1)).toEqual(['SPRITE 0 OF 3: TROO  FRAME B OF 2', 'ROTATION 0: THE SAME FROM EVERY SIDE']);
    expect(describeSprite(sprites, 1, 0)).toEqual(['SPRITE 1 OF 3: NONE', 'NO FRAMES IN THIS WAD']);
    expect(describeSprite(sprites, 2, 0)[1]).toBe('ROTATION 0: THE SAME FROM EVERY SIDE  SHOWN AT 1/2');
  });

  it('lays the 8 rotations out 4 across and 2 down, 1 to 8', () => {
    expect([0, 3, 4, 7].map((r) => [spriteBox(r).x, spriteBox(r).y])).toEqual([
      [2, 18],
      [242, 18],
      [2, 109],
      [242, 109],
    ]);
  });

  it('draws each rotation in its box; the mirrored ones flipped left to right', () => {
    const fb = new Framebuffer();
    drawSpriteBrowser(fb, sprites, 0, 0);
    const pixelsOf = (r: number) => {
      const { left, top } = placed(spriteBox(r), 2, 1);
      return [fb.getPixel(left, top), fb.getPixel(left + 1, top)];
    };
    expect(pixelsOf(1)).toEqual([7, 8]); // rotation 2: as drawn
    expect(pixelsOf(7)).toEqual([8, 7]); // rotation 8: the same lump, mirrored
    const one = placed(spriteBox(0), 1, 1);
    expect(fb.getPixel(one.left, one.top)).toBe(1);
    expect(fb.getPixel(one.left, one.top - 1)).toBe(background); // nothing above it
  });

  it("a rotation-0 frame is drawn once, big; the picture's gaps show the background", () => {
    const fb = new Framebuffer();
    drawSpriteBrowser(fb, sprites, 0, 1);
    const { left, top } = placed(SPRITE_BROWSER.single, 1, 3);
    expect([0, 1, 2].map((y) => fb.getPixel(left, top + y))).toEqual([5, background, 6]);
    const unused = placed(spriteBox(0), 1, 1); // the grid isn't drawn
    expect(fb.getPixel(unused.left, unused.top)).toBe(background);
  });

  it('shrinks a frame too big for its box by a whole number', () => {
    const fb = new Framebuffer();
    drawSpriteBrowser(fb, sprites, 2, 0);
    const { left, top } = placed(SPRITE_BROWSER.single, 200, 5);
    expect(fb.getPixel(left, top)).toBe(9);
    expect(fb.getPixel(left + 199, top + 4)).toBe(9);
    expect(fb.getPixel(left - 1, top)).toBe(background);
    expect(fb.getPixel(left + 200, top)).toBe(background);
    expect(fb.getPixel(left, top - 1)).toBe(background);
  });

  it('a sprite with no frames is just its description', () => {
    const fb = new Framebuffer();
    drawSpriteBrowser(fb, sprites, 1, 0);
    const text = new Framebuffer();
    text.clear(background);
    describeSprite(sprites, 1, 0).forEach((line, i) =>
      drawDebugText(text, SPRITE_BROWSER.textX, SPRITE_BROWSER.textY + i * SPRITE_BROWSER.lineHeight, line, 4),
    );
    expect(fb.hash()).toBe(text.hash());
  });
});
