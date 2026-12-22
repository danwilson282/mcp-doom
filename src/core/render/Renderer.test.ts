import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { ML_BLOCKING, ML_DONTPEGBOTTOM } from '../map/types';
import { patchLump, pnamesLump, textureLump } from '../../../test/helpers/patchBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { loadLevel } from '../map/Level';
import { ANG180 } from '../math/angle';
import { ANG90 } from '../math/angle';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { planeColor } from './debugViews';
import { Framebuffer } from './Framebuffer';
import { Renderer, wallColor } from './Renderer';
import { FLATSIZE, loadFlats } from './flats';
import { loadTextures } from './textures';
import { skyColumn } from './sky';
import { sk_medium } from '../game/skill';
import type { Level } from '../map/Level';
import { Random } from '../math/random';
import { MT_PLAYER, mobjinfo } from '../sim/info';
import { MF_SHADOW } from '../sim/mobjFlags';
import { setThingPosition, unsetThingPosition } from '../sim/map';
import { newWorld, spawnMobj } from '../sim/spawn';
import { initSprites, type SpriteThing } from './sprites';
import { setupFrame } from './view';
import { newPicTranslation, type PicTranslation } from './translation';

/** A w × h patch spec in one colour: one post per column. */
const solidPatch = (width: number, height: number, color: number) => ({
  width,
  height,
  columns: Array.from({ length: width }, () => [{ topdelta: 0, pixels: Array<number>(height).fill(color) }]),
});

const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/** The colour seg n of sector s is drawn in. */
const colorOf = (sector: number, seg: number): number => wallColor(sector, seg);

/** A run of one colour down a column: [colour, top row, bottom row]. */
type Run = [color: number, top: number, bottom: number];

/** Column x of the view, top to bottom: each run of one non-black colour. */
function columnRuns(fb: Framebuffer, x: number, height: number): Run[] {
  const runs: Run[] = [];
  for (let y = 0; y < height; y++) {
    const c = fb.getPixel(x, y);
    if (c === 0) continue;
    const last = runs.at(-1);
    if (last && last[0] === c && last[2] === y - 1) last[2] = y;
    else runs.push([c, y, y]);
  }
  return runs;
}

/** Column x's one wall on black, or null if it has none or several pieces. */
function columnWall(fb: Framebuffer, x: number, height: number): Run | null {
  const runs = columnRuns(fb, x, height);
  return runs.length === 1 ? runs[0]! : null;
}

/** The colour at eye level (row centery) in column x. */
const eyeLevel = (fb: Framebuffer, x: number): number => fb.getPixel(x, 84);

/**
 * The two rooms with a solid wall between them instead of a window: line 6
 * is one-sided (the east room's west wall) and a new line 7 runs back down
 * the same place (the west room's east wall). Seg 7 is now on line 7.
 */
const WALLED_MAP = {
  ...TWO_ROOM_MAP,
  linedefs: [
    ...TWO_ROOM_MAP.linedefs.slice(0, 6),
    { v1: 1, v2: 4, right: 6, flags: ML_BLOCKING },
    { v1: 4, v2: 1, right: 7, flags: ML_BLOCKING },
  ],
  sidedefs: [...TWO_ROOM_MAP.sidedefs.slice(0, 6), { sector: 1, mid: 'STARTAN3' }, { sector: 0, mid: 'STARTAN3' }],
  segs: [...TWO_ROOM_MAP.segs.slice(0, 7), { v1: 4, v2: 1, angle: -0x4000, linedef: 7 }],
};
/** The two rooms, with the east one a shut door: floor and ceiling both 0, and an upper texture to show. */
const DOOR_MAP = {
  ...TWO_ROOM_MAP,
  sidedefs: [...TWO_ROOM_MAP.sidedefs.slice(0, 7), { sector: 0, top: 'BIGDOOR1' }],
  sectors: [TWO_ROOM_MAP.sectors[0]!, { floor: 0, ceiling: 0 }],
};
const walled = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', WALLED_MAP))), 'MAP01');

describe('Renderer.renderFrame: the nearest solid wall in each column, and nothing behind it', () => {
  // In the west room, facing east down the length of the map:
  //
  //  v5 ──s5── v4 ──s2── v3
  //   │         ┆         │
  //  s6   ●→   s7/s3     s1
  //   │         ┆         │
  //  v0 ──s4── v1 ──s0── v2
  const renderer = new Renderer();
  const { viewheight } = renderer.tables;
  const view = setupFrame({ x: toFixed(32), y: toFixed(64), angle: 0 }, toFixed(41));
  const fb = new Framebuffer();
  fb.clear(1); // anything renderFrame leaves alone stays 1
  const stats = renderer.renderFrame(level, view, fb);

  it('each column shows the nearest solid wall; the window between the rooms is see-through', () => {
    // Left to right across the screen: the west room's north wall (seg 5,
    // sector 0), the east room's north, east and south walls (2, 1, 0,
    // sector 1) seen through the window (two-sided seg 7, 54..266, which
    // paints nothing), and the west room's south wall (4, sector 0).
    const expected: [first: number, last: number, sector: number, seg: number][] = [
      [0, 53, 0, 5],
      [54, 114, 1, 2],
      [115, 205, 1, 1],
      [206, 266, 1, 0],
      [267, 319, 0, 4],
    ];
    for (const [first, last, sector, seg] of expected) {
      for (let x = first; x <= last; x++) {
        // The topmost piece: through the window, the step below comes second.
        const wall = columnRuns(fb, x, viewheight)[0];
        expect([x, wall?.[0]]).toEqual([x, colorOf(sector, seg)]);
      }
    }
  });

  it('walls have height: the far east wall is short, and sits on the east room\'s raised floor', () => {
    // The east wall is 224 ahead: scale 160 / 224 ≈ 0.714. The ceiling (128)
    // is 87 above the eye (41): 62.1 pixels above row 84 → top row 22. The
    // east floor is 24, so 17 below the eye: 12.1 pixels → bottom row 96.
    expect(columnRuns(fb, 160, viewheight)[0]).toEqual([colorOf(1, 1), 22, 96]);
  });

  it('the step up into the east room is drawn: a lower piece below the window', () => {
    // Seg 7 (the middle line's west face) is 96 ahead: scale 160 / 96 ≈
    // 1.667. The east floor (24) is 17 below the eye: 28.3 px → row 112.3,
    // rounded up to 113. Our floor (0) is 41 below: 68.3 px → row 152.
    // Between the east wall's foot (96) and the step's top: the east room's
    // floor, black until Lesson 26.
    expect(columnRuns(fb, 160, viewheight)).toEqual([
      [colorOf(1, 1), 22, 96],
      [colorOf(0, 7), 113, 152],
    ]);
    // In every column of the window, the step is the bottom piece.
    for (let x = 54; x <= 266; x++) expect([x, columnRuns(fb, x, viewheight).at(-1)?.[0]]).toEqual([x, colorOf(0, 7)]);
  });

  it('near walls are taller than far ones', () => {
    // The west room's own north wall at the left edge is far nearer than
    // the east room's walls in the middle.
    const [, nearTop, nearBottom] = columnWall(fb, 0, viewheight)!;
    const [, farTop, farBottom] = columnRuns(fb, 160, viewheight)[0]!;
    expect(nearBottom - nearTop).toBeGreaterThan(farBottom - farTop);
  });

  it('looks at every seg the BSP walk reaches: five solid walls drawn, one window seen through', () => {
    // Both subsectors, all 8 segs. Not drawn: seg 6 (the west wall, behind
    // us) and seg 3 (the middle line's east face: we see its back). Seg 7
    // is a window: clipped as a pass seg, so it hides nothing behind it,
    // and it draws a lower in all of its 213 columns.
    expect(stats.subsectors).toBe(2);
    expect(stats.segs).toBe(8);
    expect(stats.walls).toBe(5);
    expect(stats.passes).toBe(1);
    expect(stats.uppers).toBe(0);
    expect(stats.lowers).toBe(213);
  });

  it('paints every column exactly once: no overdraw', () => {
    // Lesson 19 painted 533 columns here: seg 7's 213 were painted again
    // by the east room behind it.
    expect(stats.columns).toBe(320);
    expect(stats.full).toBe(true);
  });

  it('only touches the view window: the rows below it are the status bar\'s', () => {
    for (let x = 0; x < fb.width; x++) {
      for (let y = viewheight; y < fb.height; y++) expect(fb.getPixel(x, y)).toBe(1);
    }
  });

  it('with a solid wall between the rooms, the screen fills in the west room and the walk never visits the east one', () => {
    const fbw = new Framebuffer();
    const s = renderer.renderFrame(walled, view, fbw);
    // Seg 7 is solid now: it covers the middle, and the east room's box is
    // hidden behind it, so its subsector is never reached.
    for (let x = 54; x <= 266; x++) expect([x, columnWall(fbw, x, viewheight)?.[0]]).toEqual([x, colorOf(0, 7)]);
    expect(s.subsectors).toBe(1);
    expect(s.segs).toBe(4);
    expect(s.walls).toBe(3);
    expect(s.columns).toBe(320);
    expect(s.full).toBe(true);
  });

  it('stops drawing after maxSubsectors: what is left is open, and the clip list says so', () => {
    const fbl = new Framebuffer();
    const s = renderer.renderFrame(level, view, fbl, { maxSubsectors: 1 });
    // Only the west room: its north and south walls, and the step up out
    // of it (seg 7 is the west room's). Above the step, black: the east room
    // hasn't been drawn.
    expect(s.subsectors).toBe(1);
    expect(s.columns).toBe(54 + 53);
    expect(s.full).toBe(false);
    expect(columnRuns(fbl, 160, viewheight)).toEqual([[colorOf(0, 7), 113, 152]]);
    expect(renderer.solidsegs.covered().map((r) => [r.first, r.last])).toEqual([
      [0, 53],
      [267, 319],
    ]);
  });

  it('a closed door between the rooms is solid: drawn as an upper, and the east room is never visited', () => {
    // The east room is now a door sector, shut (floor = ceiling = 0), and
    // the middle line's west face has an upper texture.
    const door = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', DOOR_MAP))), 'MAP01');
    const fbd = new Framebuffer();
    const s = renderer.renderFrame(door, view, fbd);
    // The upper runs from our ceiling down to the door's (at our floor):
    // the whole height of a wall, from the top of the view to row 152.
    for (let x = 54; x <= 266; x++) expect([x, columnWall(fbd, x, viewheight)]).toEqual([x, [colorOf(0, 7), 0, 152]]);
    expect(s).toMatchObject({ subsectors: 1, walls: 3, passes: 0, uppers: 213, lowers: 0, columns: 320, full: true });
  });

  it('turned round to face west, the view shows the west wall and nothing of the east room', () => {
    const back = new Framebuffer();
    const west = setupFrame({ x: toFixed(96), y: toFixed(64), angle: ANG180 }, toFixed(41));
    const s = renderer.renderFrame(level, west, back);
    expect(eyeLevel(back, 160)).toBe(colorOf(0, 6));
    // The east room is behind us: the walk's bbox check skips it.
    expect(s.subsectors).toBe(1);
  });
});

describe('wallColor: one hue per sector, four shades of it by seg', () => {
  it('walls of one sector share a 16-colour ramp; neighbouring segs get different shades', () => {
    const ramp = (c: number) => c >> 4;
    for (const sector of [0, 1, 5, 13]) {
      const shades = [0, 1, 2, 3].map((seg) => wallColor(sector, seg));
      expect(new Set(shades.map(ramp)).size).toBe(1);
      expect(new Set(shades).size).toBe(4);
      expect(wallColor(sector, 4)).toBe(shades[0]); // and round again
    }
  });

  it('neighbouring sectors get different hues', () => {
    for (let s = 0; s < 8; s++) expect(wallColor(s, 0) >> 4).not.toBe(wallColor(s + 1, 0) >> 4);
  });
});

describe('Renderer with textures: every wall column drawn from its texture', () => {
  /** A 64 × 128 patch, one post per column, pixel (c, r) = pixel(c, r). */
  const patch = (pixel: (c: number, r: number) => number) =>
    patchLump({
      width: 64,
      height: 128,
      columns: Array.from({ length: 64 }, (_, c) => [{ topdelta: 0, pixels: Array.from({ length: 128 }, (_, r) => pixel(c, r)) }]),
    });
  /** ROWS shows which texture row landed where (row + 1); COLS which column (129 + column). */
  const texture = (name: string, patchNum: number) => ({
    name,
    width: 64,
    height: 128,
    patches: [{ originx: 0, originy: 0, patch: patchNum }],
  });
  const TEXTURE_LUMPS = [
    { name: 'PNAMES', data: pnamesLump(['ROWSP', 'COLSP']) },
    { name: 'TEXTURE1', data: textureLump([texture('AASHITTY', 0), texture('ROWS', 0), texture('COLS', 1)]) },
    { name: 'ROWSP', data: patch((_c, r) => r + 1) },
    { name: 'COLSP', data: patch((c) => 129 + c) },
  ];
  /** The two rooms, every wall ROWS but the west wall (line 5), COLS; the step up into the east room ROWS. */
  const TEXTURED_MAP = {
    ...TWO_ROOM_MAP,
    sidedefs: [
      ...TWO_ROOM_MAP.sidedefs.slice(0, 5).map((s) => ({ ...s, mid: 'ROWS' })),
      { sector: 0, mid: 'COLS' },
      { sector: 1 },
      { sector: 0, bottom: 'ROWS' },
    ],
  };
  function setup(map: typeof TEXTURED_MAP = TEXTURED_MAP) {
    const wad = Wad.fromBuffer(buildWad([...mapLumps('MAP01', map), ...TEXTURE_LUMPS]));
    return { level: loadLevel(wad, 'MAP01'), renderer: new Renderer(undefined, loadTextures(wad)) };
  }
  /** Renders from (x, y) facing `angle`, eyes at 41; returns the frame. */
  function frame(x: number, y: number, angle: number, map?: typeof TEXTURED_MAP) {
    const { level, renderer } = setup(map);
    const fb = new Framebuffer();
    renderer.renderFrame(level, setupFrame({ x: toFixed(x), y: toFixed(y), angle }, toFixed(41)), fb);
    return fb;
  }
  const near = (actual: number, expected: number) => Math.abs(actual - expected) <= 1;

  it('vertically: the north wall, 64 away (scale 2.5), has texture row 87 at eye level and steps 0.4 rows per pixel', () => {
    // The ceiling is 87 above the eye and the texture hangs from it, so
    // eye level is texture row 87 exactly: drawColumn starts from there.
    const fb = frame(64, 64, ANG90);
    expect(fb.getPixel(160, 84)).toBe(87 + 1);
    for (const y of [0, 40, 100, 167]) {
      expect([y, near(fb.getPixel(160, y) - 1, 87 + (y - 84) * 0.4)]).toEqual([y, true]);
    }
  });

  it('horizontally: facing the west wall, the texture runs along it from v1, repeating every 64 columns', () => {
    // The wall runs north from v1 (0, 0); straight ahead from y = 60 the
    // ray lands 60 along it.
    const fb = frame(64, 60, ANG180);
    expect(near(fb.getPixel(160, 84) - 129, 60)).toBe(true);
    // Left to right, one texture column every 2.5 screen columns at the
    // centre, wrapping from 63 back to 0. (The view's left edge reaches
    // past the corner at y = 0, onto the south wall's ROWS.)
    let compared = 0;
    for (let x = 1; x < 320; x++) {
      const [a, b] = [fb.getPixel(x - 1, 84), fb.getPixel(x, 84)];
      if (a < 129 || b < 129) continue;
      compared++;
      expect([x, [0, 1, -63].includes(b - a)]).toEqual([x, true]);
    }
    expect(compared).toBeGreaterThan(300);
  });

  it('a lower: the step\'s riser starts at texture row 0 at the back floor', () => {
    // The back floor (24) is 17 below the eye: row 84 + 42.5, so the riser
    // starts at row 127 with texture row 0, and goes on down the screen.
    const fb = frame(64, 64, 0);
    expect(fb.getPixel(160, 127)).toBe(0 + 1);
    expect(near(fb.getPixel(160, 167) - 1, (167 - 84) * 0.4 - 17)).toBe(true);
  });

  it('ML_DONTPEGBOTTOM on the line: the same riser aligned as if it hung from the ceiling', () => {
    const lines = TEXTURED_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, flags: l.flags | ML_DONTPEGBOTTOM } : l));
    const fb = frame(64, 64, 0, { ...TEXTURED_MAP, linedefs: lines });
    expect(near(fb.getPixel(160, 127) - 1, 87 + (127 - 84) * 0.4)).toBe(true);
  });

  describe('lighting: each column through the colormap its light and scale pick', () => {
    /** A stand-in COLORMAP: map m turns every pixel into 200 + m, so a pixel says which map drew it. */
    const SHADES = Array.from({ length: 34 }, (_, m) => new Uint8Array(256).fill(200 + m));
    /** The west room dimmer (light 128, band 8); the east room stays at the builder's 160 (band 10). */
    const LIT_MAP = { ...TEXTURED_MAP, sectors: [{ ...TEXTURED_MAP.sectors[0]!, light: 128 }, TEXTURED_MAP.sectors[1]!] };
    function litFrame(x: number, y: number, angle: number, options: { extralight?: number } = {}) {
      const wad = Wad.fromBuffer(buildWad([...mapLumps('MAP01', LIT_MAP), ...TEXTURE_LUMPS]));
      const renderer = new Renderer(undefined, loadTextures(wad), SHADES);
      const fb = new Framebuffer();
      renderer.renderFrame(loadLevel(wad, 'MAP01'), setupFrame({ x: toFixed(x), y: toFixed(y), angle }, toFixed(41)), fb, options);
      return fb;
    }

    it('64 away (scale 2.5): the horizontal north wall one band darker, the vertical west wall one brighter', () => {
      // North wall: band 8 − 1 = 7, start map 32. The scale here has been
      // stepped from the wall's left end with a truncated step: 2.498, so
      // step 39, not 40. 19 maps brighter: 13.
      expect(litFrame(64, 64, ANG90).getPixel(160, 84)).toBe(200 + 13);
      // West wall, square on (scale exactly 2.5, step 40): band 8 + 1 = 9,
      // start map 24 − 20 = 4.
      expect(litFrame(64, 60, ANG180).getPixel(160, 84)).toBe(200 + 4);
    });

    it('a far wall is darker: the east room\'s east wall, 224 away through the window', () => {
      // Light 160 + vertical = band 11, start map 16. Scale 160 / 224 ≈ 0.714
      // is step 11: 5 maps brighter, map 11. Below it, the near riser (sector
      // 0, vertical, 96 away: scale 1.667, step 26) is map 24 − 13 = 11 too,
      // although its room is darker: nearness makes up the difference.
      const fb = litFrame(32, 64, 0);
      expect(fb.getPixel(160, 60)).toBe(200 + 11);
      expect(fb.getPixel(160, 140)).toBe(200 + 11);
      // The same east wall from just inside the east room (120 away, step 21): map 6.
      expect(litFrame(136, 64, 0).getPixel(160, 84)).toBe(200 + 6);
    });

    it('extralight brightens every wall by whole bands', () => {
      // The north wall again, band 7 + 1 = 8: start map 28 − 19 = 9.
      expect(litFrame(64, 64, ANG90, { extralight: 1 }).getPixel(160, 84)).toBe(200 + 9);
    });

    it('without a COLORMAP, walls stay full bright', () => {
      // The ROWS texture, untouched: row 87 + 1 at eye level.
      expect(frame(64, 64, ANG90).getPixel(160, 84)).toBe(87 + 1);
    });
  });

  it('without textures it falls back to the flat debug colours', () => {
    const fb = new Framebuffer();
    new Renderer().renderFrame(walled, setupFrame({ x: toFixed(64), y: toFixed(64), angle: ANG90 }, toFixed(41)), fb);
    expect(fb.getPixel(160, 84)).toBe(colorOf(0, 5));
  });

  describe('through the translation tables: a picture draws as whatever it is translated to', () => {
    const FLAT_LUMPS = [
      { name: 'F_START' },
      { name: 'FLOOR4_8', data: new Uint8Array(FLATSIZE).map((_, i) => 1 + (i % 64)) },
      { name: 'CEIL3_5', data: new Uint8Array(FLATSIZE).fill(201) },
      { name: 'OTHER', data: new Uint8Array(FLATSIZE).map((_, i) => 100 + (i >> 6)) },
      { name: 'F_END' },
    ];
    /** The textured rooms with a see-through ROWS middle on the window, seen from the west room. */
    const WINDOWED = {
      ...TEXTURED_MAP,
      sidedefs: TEXTURED_MAP.sidedefs.map((s, i) => (i === 7 ? { ...s, mid: 'ROWS' } : s)),
    };
    /** From the west room facing east: the window's middle, the step, both floors and the ceiling. */
    function draw(map: typeof TEXTURED_MAP, translate?: (tr: PicTranslation) => void) {
      const wad = Wad.fromBuffer(buildWad([...mapLumps('MAP01', map), ...TEXTURE_LUMPS, ...FLAT_LUMPS]));
      const textures = loadTextures(wad);
      const flats = loadFlats(wad);
      const renderer = new Renderer(undefined, textures, null, flats);
      if (translate) {
        renderer.translation = newPicTranslation(textures.textures.length, flats.numflats);
        translate(renderer.translation);
      }
      const fb = new Framebuffer();
      const stats = renderer.renderFrame(loadLevel(wad, 'MAP01'), setupFrame({ x: toFixed(32), y: toFixed(64), angle: 0 }, toFixed(41)), fb);
      return { pixels: fb.pixels, stats, textures, flats };
    }

    it('walls, lowers and see-through middles: ROWS translated to COLS draws as if the map said COLS', () => {
      const asCols = (s: (typeof WINDOWED.sidedefs)[number]) =>
        Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v === 'ROWS' ? 'COLS' : v])) as typeof s;
      const named = draw({ ...WINDOWED, sidedefs: WINDOWED.sidedefs.map(asCols) });
      const plain = draw(WINDOWED);
      const translated = draw(WINDOWED, (tr) => {
        tr.texturetranslation[plain.textures.checkNumForName('ROWS')] = plain.textures.checkNumForName('COLS');
      });
      expect(plain.stats.maskedsegs).toBe(1);
      expect(plain.pixels).not.toEqual(named.pixels);
      expect(translated.pixels).toEqual(named.pixels);
    });

    it('flats: FLOOR4_8 translated to OTHER draws as if the sectors said OTHER', () => {
      const named = draw({ ...WINDOWED, sectors: WINDOWED.sectors.map((s) => ({ ...s, floorpic: 'OTHER' })) });
      const plain = draw(WINDOWED);
      const translated = draw(WINDOWED, (tr) => {
        tr.flattranslation[plain.flats.checkNumForName('FLOOR4_8')] = plain.flats.checkNumForName('OTHER');
      });
      expect(plain.pixels).not.toEqual(named.pixels);
      expect(translated.pixels).toEqual(named.pixels);
    });

    it('an identity table changes nothing', () => {
      expect(draw(WINDOWED, () => {}).pixels).toEqual(draw(WINDOWED).pixels);
    });
  });
});

describe('Renderer visplanes: the floors and ceilings the walls leave open', () => {
  // The same view as the first describe: in the west room, facing east.
  const renderer = new Renderer();
  const { viewheight } = renderer.tables;
  const view = setupFrame({ x: toFixed(32), y: toFixed(64), angle: 0 }, toFixed(41));

  it('three planes: the west floor, one ceiling for both rooms, and the east room\'s raised floor', () => {
    // R_Subsector finds the floor, then the ceiling, of each subsector front
    // to back. Both ceilings are 128, CEIL3_5, light 160: the same plane, and
    // the window doesn't mark it, so the east room adds its columns to it
    // without a split.
    const stats = renderer.renderFrame(level, view, new Framebuffer());
    expect(stats.visplanes).toBe(3);
    const planes = renderer.visplanes.planes();
    expect(planes.map((p) => [p.height >> 16, p.picnum, p.minx, p.maxx])).toEqual([
      [0, 'FLOOR4_8', 0, 319],
      [128, 'CEIL3_5', 0, 319],
      [24, 'FLOOR4_8', 54, 266],
    ]);
  });

  it('without the visplanes option the floors and ceilings stay black (Lesson 25\'s look)', () => {
    const fb = new Framebuffer();
    renderer.renderFrame(level, view, fb);
    expect([fb.getPixel(160, 0), fb.getPixel(160, viewheight - 1)]).toEqual([0, 0]);
  });

  describe('with the visplanes debug fill', () => {
    const fb = new Framebuffer();
    fb.clear(1);
    renderer.renderFrame(level, view, fb, { visplanes: true });

    it('every pixel of the view is covered: walls or planes, no black gaps', () => {
      const gaps: [number, number][] = [];
      for (let y = 0; y < viewheight; y++) for (let x = 0; x < fb.width; x++) if (fb.getPixel(x, y) === 0) gaps.push([x, y]);
      expect(gaps).toEqual([]);
    });

    it('each plane is filled in its own colour, where the walls left it', () => {
      // Column 160, top to bottom: ceiling, the east wall (22..96), the east
      // floor, the step's riser (113..152), our floor.
      const runs = columnRuns(fb, 160, viewheight).map(([c, top, bottom]) => [c, top, bottom]);
      expect(runs).toEqual([
        [planeColor(1), 0, 21],
        [colorOf(1, 1), 22, 96],
        [planeColor(2), 97, 112],
        [colorOf(0, 7), 113, 152],
        [planeColor(0), 153, viewheight - 1],
      ]);
    });

    it('the plane colours are all different, and none is black', () => {
      const colors = Array.from({ length: 16 }, (_, i) => planeColor(i));
      expect(new Set(colors).size).toBe(16);
      expect(colors).not.toContain(0);
    });
  });
});

describe('Renderer flats: floors and ceilings drawn as spans after the walls', () => {
  // The same view again: in the west room, facing east, eyes at 41.
  const view = setupFrame({ x: toFixed(32), y: toFixed(64), angle: 0 }, toFixed(41));
  /** A WAD of flats: FLOOR4_8 and CEIL3_5 (the map's) from the given pixels. */
  const flatsOf = (floor: Uint8Array, ceiling: Uint8Array) =>
    loadFlats(
      Wad.fromBuffer(
        buildWad([{ name: 'F_START' }, { name: 'FLOOR4_8', data: floor }, { name: 'CEIL3_5', data: ceiling }, { name: 'F_END' }]),
      ),
    );
  const solid = (c: number) => new Uint8Array(FLATSIZE).fill(c);
  const FLOOR = 200;
  const CEILING = 201;

  it('fills every floor and ceiling with its flat, so no pixel of the view is left black', () => {
    const renderer = new Renderer(undefined, null, null, flatsOf(solid(FLOOR), solid(CEILING)));
    const fb = new Framebuffer();
    renderer.renderFrame(level, view, fb);
    const { viewheight } = renderer.tables;
    // Column 160 as in the visplanes test: ceiling, east wall, east floor, riser, our floor.
    expect(columnRuns(fb, 160, viewheight)).toEqual([
      [CEILING, 0, 21],
      [colorOf(1, 1), 22, 96],
      [FLOOR, 97, 112],
      [colorOf(0, 7), 113, 152],
      [FLOOR, 153, viewheight - 1],
    ]);
    const gaps: number[] = [];
    for (let y = 0; y < viewheight; y++) for (let x = 0; x < fb.width; x++) if (fb.getPixel(x, y) === 0) gaps.push(x);
    expect(gaps).toEqual([]);
  });

  it('shows at each floor pixel the texel its eye ray hits: the flat is fixed to the map grid', () => {
    // A flat whose colour is its column: 0..63.
    const columns = Uint8Array.from({ length: FLATSIZE }, (_, i) => i & 63);
    const renderer = new Renderer(undefined, null, null, flatsOf(columns, solid(CEILING)));
    const fb = new Framebuffer();
    renderer.renderFrame(level, view, fb);
    // Bottom row, centre: 41 × 160 / 83.5 = 78.6 ahead, map x 32 + 78.6 = 110.6, flat column 46.
    expect(fb.getPixel(160, 167)).toBe(Math.floor(32 + (41 * 160) / 83.5) & 63);
    // Row 160 (76.5 below the horizon): 85.8 ahead, x 117.8, column 53.
    expect(fb.getPixel(160, 160)).toBe(Math.floor(32 + (41 * 160) / 76.5) & 63);
  });

  it('lights each row by its distance: nearer rows of the floor are brighter', () => {
    // Stand-in colormaps: map n paints everything colour n, so a pixel's
    // colour is the light level it was drawn at.
    const colormaps = Array.from({ length: 34 }, (_, n) => new Uint8Array(256).fill(n));
    const renderer = new Renderer(undefined, null, colormaps, flatsOf(solid(FLOOR), solid(CEILING)));
    const fb = new Framebuffer();
    renderer.renderFrame(level, view, fb);
    const light = (y: number) => fb.getPixel(160, y); // the centre column: floor from row 153 down
    // Light 160 is band 10; the bottom row (78.6 away) is step 4, row 153 (86) step 5.
    expect(light(167)).toBe(renderer.lights.zlight[10]![4]);
    expect(light(153)).toBe(renderer.lights.zlight[10]![5]);
    expect(light(97)).toBeGreaterThan(light(167)); // the east floor, further off: darker
  });

  it('the visplanes debug fill still wins when asked for', () => {
    const renderer = new Renderer(undefined, null, null, flatsOf(solid(FLOOR), solid(CEILING)));
    const fb = new Framebuffer();
    renderer.renderFrame(level, view, fb, { visplanes: true });
    expect(fb.getPixel(160, 0)).toBe(planeColor(1));
  });

  it('a plane whose flat isn\'t in the WAD draws nothing (vanilla quits at load)', () => {
    const flats = loadFlats(Wad.fromBuffer(buildWad([{ name: 'F_START' }, { name: 'CEIL3_5', data: solid(CEILING) }, { name: 'F_END' }])));
    const renderer = new Renderer(undefined, null, null, flats);
    const fb = new Framebuffer();
    renderer.renderFrame(level, view, fb);
    expect([fb.getPixel(160, 0), fb.getPixel(160, 167)]).toEqual([CEILING, 0]);
  });
});

describe('Renderer sky: F_SKY1 ceilings drawn from the sky texture, by view angle', () => {
  /** A 256 × 128 sky whose every pixel is its column number + 1 (0 would look like a gap). */
  const SKY_LUMPS = [
    { name: 'PNAMES', data: pnamesLump(['SKYP']) },
    {
      name: 'TEXTURE1',
      data: textureLump([
        { name: 'AASHITTY', width: 8, height: 8, patches: [{ originx: 0, originy: 0, patch: 0 }] },
        { name: 'SKY1', width: 256, height: 128, patches: [{ originx: 0, originy: 0, patch: 0 }] },
      ]),
    },
    {
      name: 'SKYP',
      data: patchLump({
        width: 256,
        height: 128,
        columns: Array.from({ length: 256 }, (_, c) => [{ topdelta: 0, pixels: new Array<number>(128).fill(((c + 1) & 255) || 1) }]),
      }),
    },
  ];
  /** The two rooms open to the sky. No wall textures or flats: walls and floors stay black, the sky is all that's drawn. */
  const SKY_MAP = {
    ...TWO_ROOM_MAP,
    sectors: TWO_ROOM_MAP.sectors.map((s) => ({ ...s, ceilingpic: 'F_SKY1' })),
  };
  const wad = Wad.fromBuffer(buildWad([...mapLumps('MAP01', SKY_MAP), ...SKY_LUMPS]));
  const skyLevel = loadLevel(wad, 'MAP01');
  const textures = loadTextures(wad);
  /** The frame from (x, y) facing `angle`, eyes 41 above the floor. */
  function frame(x: number, y: number, angle: number, setup: (r: Renderer) => void = () => {}): Framebuffer {
    const renderer = new Renderer(undefined, textures);
    renderer.skytexture = textures.numForName('SKY1');
    setup(renderer);
    const fb = new Framebuffer();
    renderer.renderFrame(skyLevel, setupFrame({ x: toFixed(x), y: toFixed(y), angle }, toFixed(41)), fb);
    return fb;
  }
  /** Every drawn (non-black) pixel of the view, as "x,y" → colour. */
  function drawn(fb: Framebuffer): Map<string, number> {
    const out = new Map<string, number>();
    for (let y = 0; y < 168; y++) for (let x = 0; x < fb.width; x++) if (fb.getPixel(x, y) !== 0) out.set(`${x},${y}`, fb.getPixel(x, y));
    return out;
  }

  it('without a sky texture set the sky stays black (Lesson 27\'s look)', () => {
    expect(drawn(frame(32, 64, 0, (r) => (r.skytexture = -1))).size).toBe(0);
  });

  it('above the walls, each column shows the sky column its angle looks at', () => {
    const renderer = new Renderer();
    const fb = frame(32, 64, 0);
    for (const x of [100, 160, 220]) {
      expect(fb.getPixel(x, 0)).toBe(((skyColumn(0, renderer.tables.xtoviewangle[x]!) & 255) + 1) & 255 || 1);
    }
    // Column 160, as in the flats test: the ceiling's rows 0..21 are now sky.
    expect(columnRuns(fb, 160, 168)).toEqual([[1, 0, 21]]);
  });

  it('walking leaves the sky where it was; turning moves it', () => {
    // In this small box the far wall soon reaches the top of the screen, so
    // steps that keep it far: sideways, and back.
    const here = drawn(frame(32, 64, 0));
    for (const [x, y] of [[32, 40], [8, 64]] as const) {
      const walked = drawn(frame(x, y, 0));
      let shared = 0;
      for (const [at, c] of here) {
        if (!walked.has(at)) continue; // a wall in the way in one of the two
        expect(walked.get(at)).toBe(c);
        shared++;
      }
      expect(shared).toBeGreaterThan(1000);
    }
    const turned = drawn(frame(32, 64, 1 << 24)); // 4 sky columns to the left
    expect(turned.get('160,0')).toBe(here.get('160,0')! + 4);
  });

  it('is always full bright: colormap 0, whatever the light or distance', () => {
    // Stand-in colormaps: map n paints everything colour 100 + n.
    const colormaps = Array.from({ length: 34 }, (_, n) => new Uint8Array(256).fill(100 + n));
    const colours = new Set(drawn(frame(32, 64, 0, (r) => (r.colormaps = colormaps))).values());
    expect([...colours]).toEqual([100]);
  });
});

describe('sprites: things in the frame, after the walls and floors (R_AddSprites, R_DrawMasked)', () => {
  const F = FRACUNIT;
  /** 'NEAR' and 'FARR': 4 × 24 solid pictures in colours 200 and 100, standing on their bottom middle. */
  const sprites = initSprites(
    Wad.fromBuffer(
      buildWad([
        { name: 'S_START' },
        { name: 'NEARA0', data: patchLump({ ...solidPatch(4, 24, 200), leftoffset: 2, topoffset: 24 }) },
        { name: 'FARRA0', data: patchLump({ ...solidPatch(4, 24, 100), leftoffset: 2, topoffset: 24 }) },
        { name: 'S_END' },
      ]),
    ),
    ['NEAR', 'FARR'],
  );
  const NEAR = 0;
  const FARR = 1;
  const at = (x: number, y: number, sprite: number, z = 0, flags = 0): SpriteThing => ({ x: x * F, y: y * F, z: z * F, angle: 0, sprite, frame: 0, flags });
  /**
   * Spawns each of `things` into `lvl` as a mobj (so into the thing list of
   * the sector it stands in, newest first), with its own sprite and z.
   */
  const place = (lvl: Level, things: SpriteThing[]): Level => {
    const world = newWorld(lvl, sk_medium, new Random());
    // Any type will do: the picture is set on the mobj, over its spawn state's.
    const info = { ...mobjinfo[MT_PLAYER]!, radius: 20 * F, height: 24 * F, flags: 0 };
    for (const t of things) {
      const mo = spawnMobj(world, t.x, t.y, t.z, info);
      mo.sprite = t.sprite;
      mo.frame = t.frame;
      mo.flags |= t.flags;
    }
    return lvl;
  };
  /** The two-room map, loaded fresh (so with empty thing lists), with these things in it. */
  const twoRooms = (things: SpriteThing[]): Level => place(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01'), things);
  /** In the west room, eyes 41 up, looking east through the window into the east room. */
  const view = setupFrame({ x: toFixed(8), y: toFixed(64), angle: 0 }, toFixed(41));
  const renderer = new Renderer();
  renderer.sprites = sprites;
  const frame = (things: SpriteThing[], options = {}) => {
    const fb = new Framebuffer();
    const stats = renderer.renderFrame(twoRooms(things), view, fb, options);
    return { fb, stats };
  };

  it('a thing ahead is drawn standing on its floor, centred, at its scale', () => {
    // 96 ahead: scale 1.667. The top is 17 below the eye, the feet 41.
    const { fb, stats } = frame([at(104, 64, NEAR)]);
    expect(stats.vissprites).toBe(1);
    expect(columnRuns(fb, 160, 168).find(([c]) => c === 200)).toEqual([200, 113, 152]);
    const row = Array.from({ length: 320 }, (_, x) => fb.getPixel(x, 130));
    expect([row.indexOf(200), row.lastIndexOf(200)]).toEqual([156, 162]); // 4 × 1.667 ≈ 7 columns
  });

  it("each sector's things are found when the walk reaches it, and only then", () => {
    const things = [at(104, 64, NEAR), at(224, 64, FARR, 24)]; // one in each room
    expect(frame(things).stats.vissprites).toBe(2);
    expect(frame(things, { maxSubsectors: 1 }).stats.vissprites).toBe(1); // the walk stops in the west room
  });

  it('nearer things are drawn over farther ones, whatever order they were found in', () => {
    // Both in the west room, the far one spawned first and then the near one, and the other way round.
    for (const list of [
      [at(120, 64, FARR), at(104, 64, NEAR)],
      [at(104, 64, NEAR), at(120, 64, FARR)],
    ]) {
      const { fb } = frame(list);
      expect(fb.getPixel(160, 130)).toBe(200);
      expect(fb.getPixel(160, 110)).toBe(100); // the far one is taller on screen than the near one here
    }
  });

  it('Lesson 31: through the window, a thing is drawn whole; under a low lintel, only the rows below it', () => {
    // FARR on the east floor (24), 216 ahead: scale 0.74, rows 79–96.
    const things = [at(224, 64, FARR, 24)];
    const rowsOf = (fb: Framebuffer) => columnRuns(fb, 160, 168).filter(([c]) => c === 100);
    expect(rowsOf(frame(things).fb)).toEqual([[100, 79, 96]]);
    // The east ceiling at 36, below the eye, and an upper texture on our
    // side: the lintel hangs down to row 90 at the window, and the
    // drawseg's top silhouette hides everything of the thing above that.
    const lintel = {
      ...TWO_ROOM_MAP,
      sidedefs: [...TWO_ROOM_MAP.sidedefs.slice(0, 7), { sector: 0, top: 'STARTAN3', bottom: 'STEP1' }],
      sectors: [TWO_ROOM_MAP.sectors[0]!, { floor: 24, ceiling: 36 }],
    };
    const low = place(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', lintel))), 'MAP01'), things);
    const fb = new Framebuffer();
    const stats = renderer.renderFrame(low, view, fb);
    expect(stats.vissprites).toBe(1);
    expect(rowsOf(fb)).toEqual([[100, 91, 96]]);
    // VANILLA QUIRK: without the upper texture there's no lintel: the
    // window stays open up to our ceiling and the thing shows whole.
    const missing = place(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...lintel, sidedefs: TWO_ROOM_MAP.sidedefs }))), 'MAP01'), things);
    const seeThrough = new Framebuffer();
    renderer.renderFrame(missing, view, seeThrough);
    expect(rowsOf(seeThrough)).toEqual([[100, 79, 96]]);
  });

  it('with no sprites or no things the frame is unchanged', () => {
    const plain = new Framebuffer();
    new Renderer().renderFrame(level, view, plain);
    expect(frame([]).fb.hash()).toBe(plain.hash());
    expect(frame([]).stats.vissprites).toBe(0);
    const noSprites = new Framebuffer();
    new Renderer().renderFrame(twoRooms([at(104, 64, NEAR)]), view, noSprites);
    expect(noSprites.hash()).toBe(plain.hash());
  });

  it("draws what is in each sector's thinglist now: a thing unlinked is gone, relinked elsewhere it is back", () => {
    const lvl = twoRooms([at(104, 64, NEAR)]);
    const mo = lvl.sectors[0]!.thinglist!;
    const draw = () => renderer.renderFrame(lvl, view, new Framebuffer()).vissprites;
    expect(draw()).toBe(1);
    unsetThingPosition(lvl, mo);
    expect(draw()).toBe(0);
    mo.x = 224 * F;
    setThingPosition(lvl, mo);
    expect(lvl.sectors[1]!.thinglist).toBe(mo);
    expect(draw()).toBe(1);
  });

  it('an MF_SHADOW thing (an invisible player, a spectre) is drawn as fuzz: the pixels around it, through colormap 6', () => {
    // Stand-in colormaps: map n paints everything 100 + n. The fuzz reads its
    // neighbours through map 6, so whatever is behind, it comes out 106.
    const shaded = new Renderer(undefined, null, Array.from({ length: 34 }, (_, n) => new Uint8Array(256).fill(100 + n)));
    shaded.sprites = sprites;
    const fb = new Framebuffer();
    shaded.renderFrame(twoRooms([at(104, 64, NEAR, 0, MF_SHADOW)]), view, fb);
    // The same rows 113–152 as the plain thing in the first test, none of its own colour.
    expect(new Set(Array.from({ length: 40 }, (_, i) => fb.getPixel(160, 113 + i)))).toEqual(new Set([106]));
    expect([fb.getPixel(160, 112), fb.getPixel(160, 153)]).not.toContain(106); // just above and below: not fuzzed
  });

  it('the player’s weapon is drawn last, over everything, when the frame is given the player (R_DrawPlayerSprites)', () => {
    // The near thing's picture as the weapon: at sx = 1.0 its hot spot lands 159 units left of the centre.
    const weapon = { psprites: [{ state: 1, sprite: NEAR, frame: 0, sx: 159 * F, sy: 32 * F }], lightlevel: 255, invisibility: 0 };
    const things = [at(104, 64, FARR)];
    const plain = frame(things).fb;
    const armed = frame(things, { player: weapon }).fb;
    // Columns 158–161, rows from 84 − (100.5 − 32 + 24) = −8.5: the top 16 rows of the view.
    expect(armed.getPixel(160, 10)).toBe(200);
    expect(plain.getPixel(160, 10)).not.toBe(200);
    // Everywhere else, the frame is the same.
    expect(armed.getPixel(100, 100)).toBe(plain.getPixel(100, 100));
    // A layer that's off draws nothing.
    expect(frame(things, { player: { ...weapon, psprites: [{ ...weapon.psprites[0]!, state: 0 }] } }).fb.hash()).toBe(plain.hash());
  });
});

describe('fixedcolormap: the whole view through one colormap (R_SetupFrame)', () => {
  /** Stand-in colormaps: map m turns every pixel into 100 + m, so a pixel says which map drew it. */
  const SHADES = Array.from({ length: 34 }, (_, m) => new Uint8Array(256).fill(100 + m));
  const wall = patchLump({ width: 8, height: 128, columns: Array.from({ length: 8 }, () => [{ topdelta: 0, pixels: new Array<number>(128).fill(7) }]) });
  const LUMPS = [
    { name: 'PNAMES', data: pnamesLump(['WALLP']) },
    {
      name: 'TEXTURE1',
      data: textureLump([
        { name: 'AASHITTY', width: 8, height: 128, patches: [{ originx: 0, originy: 0, patch: 0 }] },
        { name: 'STARTAN3', width: 8, height: 128, patches: [{ originx: 0, originy: 0, patch: 0 }] },
        { name: 'STEP1', width: 8, height: 128, patches: [{ originx: 0, originy: 0, patch: 0 }] },
        { name: 'SKY1', width: 8, height: 128, patches: [{ originx: 0, originy: 0, patch: 0 }] },
      ]),
    },
    { name: 'WALLP', data: wall },
    { name: 'F_START' },
    { name: 'FLOOR4_8', data: new Uint8Array(FLATSIZE).fill(9) },
    { name: 'CEIL3_5', data: new Uint8Array(FLATSIZE).fill(9) },
    { name: 'F_END' },
  ];
  /** The two rooms, the east one dark (light 64), and with `sky` open to it. */
  const wadOf = (sky: boolean) =>
    Wad.fromBuffer(
      buildWad([
        ...mapLumps('MAP01', {
          ...TWO_ROOM_MAP,
          sectors: [TWO_ROOM_MAP.sectors[0]!, { ...TWO_ROOM_MAP.sectors[1]!, light: 64, ...(sky ? { ceilingpic: 'F_SKY1' } : {}) }],
        }),
        ...LUMPS,
      ]),
    );
  /** The colours of every pixel of the view from the west room facing east, through `fixedcolormap`. */
  function colours(fixedcolormap?: number, sky = false): Set<number> {
    const wad = wadOf(sky);
    const renderer = new Renderer(undefined, loadTextures(wad), SHADES, loadFlats(wad));
    if (sky) renderer.skytexture = renderer.textures!.numForName('SKY1');
    const fb = new Framebuffer();
    const view = setupFrame({ x: toFixed(32), y: toFixed(64), angle: 0 }, toFixed(41));
    renderer.renderFrame(loadLevel(wad, 'MAP01'), view, fb, fixedcolormap === undefined ? {} : { fixedcolormap });
    const out = new Set<number>();
    for (let y = 0; y < renderer.tables.viewheight; y++) for (let x = 0; x < fb.width; x++) out.add(fb.getPixel(x, y));
    return out;
  }

  it('lit as usual, the walls and floors use many colormaps (light bands and distance)', () => {
    expect(colours().size).toBeGreaterThan(5);
    expect(colours(0)).toEqual(colours());
  });

  it('fixedcolormap 1 (light amplification): every wall, floor and ceiling pixel through map 1, nothing else', () => {
    expect([...colours(1)]).toEqual([101]);
  });

  it('INVERSECOLORMAP (32): every pixel through map 32', () => {
    expect([...colours(32)]).toEqual([132]);
  });

  it('VANILLA QUIRK: the sky ignores it, always colormap 0', () => {
    expect([...colours(32, true)].sort()).toEqual([100, 132]);
  });
});
