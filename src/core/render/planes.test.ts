import { describe, expect, it } from '@jest/globals';
import { ANG45, ANG90, FINEANGLES } from '../math/angle';
import { FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { initLightTables } from './lighting';
import { Framebuffer } from './Framebuffer';
import { drawSky, makeSpans, MAXVISPLANES, PLANE_EMPTY, PlaneMapper, planeSpans, type Sky, type Visplane, Visplanes } from './planes';
import { SKYFLATNAME, skyColumn } from './sky';
import { initViewTables, setupFrame, type ViewSetup } from './view';
import type { Textures } from './textures';

describe('Visplanes.findPlane: one plane per (height, flat, light)', () => {
  it('starts a plane empty: no columns, every top[x] unmarked', () => {
    const planes = new Visplanes(320);
    const floor = planes.findPlane(toFixed(0), 'FLOOR4_8', 144);
    expect(floor).toMatchObject({ height: toFixed(0), picnum: 'FLOOR4_8', lightlevel: 144, minx: 320, maxx: -1 });
    expect(floor.top.every((t) => t === PLANE_EMPTY)).toBe(true);
    expect(floor.top.length).toBe(320);
    expect(floor.bottom.length).toBe(320);
    expect(planes.count).toBe(1);
  });

  it('a second request for the same surface gets the same plane', () => {
    const planes = new Visplanes(320);
    const a = planes.findPlane(toFixed(0), 'FLOOR4_8', 144);
    expect(planes.findPlane(toFixed(0), 'FLOOR4_8', 144)).toBe(a);
    expect(planes.count).toBe(1);
  });

  it('any difference (height, flat or light) is a different plane', () => {
    const planes = new Visplanes(320);
    const a = planes.findPlane(toFixed(0), 'FLOOR4_8', 144);
    const others = [
      planes.findPlane(toFixed(24), 'FLOOR4_8', 144),
      planes.findPlane(toFixed(0), 'FLAT5', 144),
      planes.findPlane(toFixed(0), 'FLOOR4_8', 160),
    ];
    for (const p of others) expect(p).not.toBe(a);
    expect(planes.count).toBe(4);
    expect(planes.planes().map((p) => p.height >> 16)).toEqual([0, 24, 0, 0]);
  });

  it('VANILLA QUIRK: every sky is one plane, whatever its height and light', () => {
    // The sky is drawn by view angle, not distance (Lesson 28), so height
    // and light don't matter: R_FindPlane zeroes them to merge all skies.
    const planes = new Visplanes(320);
    const a = planes.findPlane(toFixed(128), 'F_SKY1', 255);
    expect(planes.findPlane(toFixed(256), 'F_SKY1', 96)).toBe(a);
    expect(a).toMatchObject({ height: 0, lightlevel: 0 });
  });

  it('clear() forgets every plane, and reuses their storage', () => {
    const planes = new Visplanes(320);
    const a = planes.findPlane(toFixed(0), 'FLOOR4_8', 144);
    a.top[10] = 50;
    planes.clear();
    expect(planes.count).toBe(0);
    const b = planes.findPlane(toFixed(8), 'FLAT5', 100);
    expect(b).toBe(a); // the same object, re-initialised: no allocation per frame
    expect(b).toMatchObject({ height: toFixed(8), picnum: 'FLAT5', lightlevel: 100, minx: 320, maxx: -1 });
    expect(b.top[10]).toBe(PLANE_EMPTY);
  });

  it('counts past the vanilla limit instead of crashing, and says so', () => {
    const planes = new Visplanes(320);
    for (let i = 0; i < MAXVISPLANES; i++) planes.findPlane(toFixed(i), 'FLAT5', 144);
    expect(MAXVISPLANES).toBe(128);
    expect([planes.count, planes.overflow]).toEqual([128, false]);
    // Vanilla: I_Error("R_FindPlane: no more visplanes").
    planes.findPlane(toFixed(1000), 'FLAT5', 144);
    expect([planes.count, planes.overflow]).toEqual([129, true]);
  });
});

describe('Visplanes.checkPlane: may a wall add columns start..stop to this plane?', () => {
  /** A plane with columns `first..last` marked, as a wall would leave it. */
  function marked(planes: Visplanes, first: number, last: number) {
    const p = planes.checkPlane(planes.findPlane(toFixed(0), 'FLAT5', 144), first, last);
    for (let x = first; x <= last; x++) {
      p.top[x] = 100;
      p.bottom[x] = 120;
    }
    return p;
  }

  it('an empty plane just takes the range', () => {
    const planes = new Visplanes(320);
    const p = planes.findPlane(toFixed(0), 'FLAT5', 144);
    expect(planes.checkPlane(p, 40, 80)).toBe(p);
    expect([p.minx, p.maxx]).toEqual([40, 80]);
  });

  it('free columns widen the plane, even across a gap: minx..maxx becomes the union', () => {
    const planes = new Visplanes(320);
    const p = marked(planes, 40, 80);
    expect(planes.checkPlane(p, 81, 120)).toBe(p); // right next to it
    expect(planes.checkPlane(p, 0, 10)).toBe(p); // a gap of free columns between: fine
    expect([p.minx, p.maxx, planes.count]).toEqual([0, 120, 1]);
  });

  it('overlapping columns that are still unmarked are free too', () => {
    // Inside minx..maxx but never written (top = 0xff): nothing to clash with.
    const planes = new Visplanes(320);
    const p = marked(planes, 40, 80);
    for (let x = 50; x <= 60; x++) p.top[x] = PLANE_EMPTY;
    expect(planes.checkPlane(p, 50, 60)).toBe(p);
    expect(planes.count).toBe(1);
  });

  it('a column already marked splits: a fresh plane for the same surface, covering only start..stop', () => {
    const planes = new Visplanes(320);
    const p = marked(planes, 40, 80);
    const q = planes.checkPlane(p, 70, 100);
    expect(q).not.toBe(p);
    expect(q).toMatchObject({ height: p.height, picnum: p.picnum, lightlevel: p.lightlevel, minx: 70, maxx: 100 });
    expect(q.top.every((t) => t === PLANE_EMPTY)).toBe(true);
    expect([p.minx, p.maxx]).toEqual([40, 80]); // the old one is untouched
    expect(planes.count).toBe(2);
  });

  it('VANILLA QUIRK: a split plane is never found again; findPlane returns the first match', () => {
    // Later subsectors with this surface start from the old plane, and
    // split again if they clash with it. One reason busy views overflow.
    const planes = new Visplanes(320);
    const p = marked(planes, 40, 80);
    planes.checkPlane(p, 70, 100);
    expect(planes.findPlane(toFixed(0), 'FLAT5', 144)).toBe(p);
  });
});

describe('PlaneMapper.mapPlane: one row of a floor or ceiling (R_MapPlane)', () => {
  const tables = initViewTables();
  const lights = initLightTables();
  const flat = new Uint8Array(4096);
  /** 34 stand-in colormaps, told apart by identity: which one a span got is its light level. */
  const colormaps = Array.from({ length: 34 }, () => new Uint8Array(256));

  /** A mapper for `view`, drawing a plane `height` units below (or above) the eye. */
  function mapperFor(view: ViewSetup, height: number) {
    const mapper = new PlaneMapper(tables, lights);
    mapper.colormaps = colormaps;
    mapper.startFrame(view);
    mapper.setPlane(toFixed(height), lights.zlight[10]!, flat);
    return mapper;
  }

  /**
   * Where the eye ray through column x, row y meets a plane `height` below
   * the eye, worked out with ordinary trig: the floor point (in map units)
   * the renderer should draw at that pixel.
   */
  function hit(view: ViewSetup, x: number, y: number, height: number) {
    // The ray is xtoviewangle[x] off the facing (positive is left)...
    const rel = (tables.xtoviewangle[x]! | 0) * ((2 * Math.PI) / 2 ** 32);
    const facing = view.viewangle * ((2 * Math.PI) / 2 ** 32);
    // ...and drops (y − 84 + ½) rows per 160 forward.
    const forward = (height * 160) / Math.abs(y - 84 + 0.5);
    const along = forward / Math.cos(rel);
    return {
      x: view.viewx / FRACUNIT + along * Math.cos(facing + rel),
      y: view.viewy / FRACUNIT + along * Math.sin(facing + rel),
      /** How much floor one pixel covers there: along / 160 units. */
      footprint: along / 160,
    };
  }

  /** The flat position (map units) span `ds` puts under column x: xfrac is map x, yfrac is −map y. */
  const texelAt = (ds: { x1: number; xfrac: number; yfrac: number; xstep: number; ystep: number }, x: number) => ({
    x: (ds.xfrac + (x - ds.x1) * ds.xstep) / FRACUNIT,
    y: -(ds.yfrac + (x - ds.x1) * ds.ystep) / FRACUNIT,
  });

  it('facing east, 41 above the floor, the bottom row is 78.6 units ahead, stepping south across the screen', () => {
    const view = setupFrame({ x: 0, y: 0, angle: 0 }, toFixed(41));
    const ds = mapperFor(view, 41).mapPlane(167, 0, 319);
    expect(ds).toMatchObject({ y: 167, x1: 0, x2: 319 });
    // 41 × 160 / 83.5 = 78.56 forward; one screen column is 78.56 / 160 = 0.49 units.
    expect(ds.xstep / FRACUNIT).toBeCloseTo(0, 2);
    expect(ds.ystep / FRACUNIT).toBeCloseTo(78.56 / 160, 2); // yfrac is −y: rightward is south
    // The left edge, 45° to the left: 78.56 ahead and 78.56 to the north.
    expect(ds.xfrac / FRACUNIT).toBeCloseTo(78.56, 0);
    expect(-ds.yfrac / FRACUNIT).toBeCloseTo(78.56, 0);
  });

  it('puts under every pixel the floor point its eye ray hits, from any place and facing', () => {
    const views = [
      setupFrame({ x: 0, y: 0, angle: 0 }, 0),
      setupFrame({ x: toFixed(1000), y: toFixed(-300), angle: ANG90 }, 0),
      setupFrame({ x: toFixed(-64), y: toFixed(512), angle: (3 * ANG45) >>> 0 }, 0),
      setupFrame({ x: toFixed(37), y: toFixed(5), angle: ((5000 * 2 ** 32) / FINEANGLES) >>> 0 }, 0),
    ];
    for (const view of views) {
      for (const [height, y] of [[41, 167], [41, 120], [100, 100], [20, 0]] as const) {
        const ds = mapperFor(view, height).mapPlane(y, 10, 300);
        for (const x of [10, 100, 160, 250, 300]) {
          const want = hit(view, x, y, height);
          const got = texelAt(ds, x);
          // Within about a pixel's footprint (and a unit close up). The step
          // assumes the eye is exactly centerx behind the screen, while
          // xtoviewangle rounds to whole fine angles: vanilla drifts the same.
          expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(Math.max(1, 1.5 * want.footprint));
        }
      }
    }
  });

  it('walking 64 units moves the texture exactly one flat: the floor stays fixed to the map', () => {
    const here = setupFrame({ x: toFixed(100), y: toFixed(200), angle: ANG45 }, 0);
    const there = setupFrame({ x: toFixed(164), y: toFixed(136), angle: ANG45 }, 0);
    const a = mapperFor(here, 41).mapPlane(150, 0, 319);
    const b = mapperFor(there, 41).mapPlane(150, 0, 319);
    expect(b.xfrac - a.xfrac).toBe(toFixed(64));
    expect(b.yfrac - a.yfrac).toBe(toFixed(64)); // 64 south is +64 in yfrac
    expect([b.xstep, b.ystep]).toEqual([a.xstep, a.ystep]);
    // Same texel under every column, as both are whole flats apart.
    for (const x of [0, 160, 319]) {
      const ta = texelAt(a, x);
      const tb = texelAt(b, x);
      expect((Math.floor(tb.x) - Math.floor(ta.x)) & 63).toBe(0);
    }
  });

  it('turning swings the steps round with the view: a quarter turn swaps them', () => {
    const east = mapperFor(setupFrame({ x: 0, y: 0, angle: 0 }, 0), 41).mapPlane(167, 0, 319);
    const north = mapperFor(setupFrame({ x: 0, y: 0, angle: ANG90 }, 0), 41).mapPlane(167, 0, 319);
    // Facing north, screen-right is east: +x, and no change in y.
    expect(north.xstep / FRACUNIT).toBeCloseTo(east.ystep / FRACUNIT, 2);
    expect(north.ystep / FRACUNIT).toBeCloseTo(0, 2);
  });

  it('a ceiling 41 above looks like a floor 41 below: only the height difference matters', () => {
    const view = setupFrame({ x: 0, y: 0, angle: 0 }, 0);
    const floor = mapperFor(view, 41).mapPlane(167, 0, 319);
    const ceiling = { ...mapperFor(view, 41).mapPlane(0, 0, 319) };
    expect([ceiling.xfrac, ceiling.yfrac, ceiling.xstep, ceiling.ystep]).toEqual([floor.xfrac, floor.yfrac, floor.xstep, floor.ystep]);
  });

  it('keeps each row\'s distance and steps until the height changes (vanilla\'s cachedheight)', () => {
    const mapper = mapperFor(setupFrame({ x: 0, y: 0, angle: 0 }, 0), 41);
    const first = { ...mapper.mapPlane(140, 0, 50) };
    const again = { ...mapper.mapPlane(140, 200, 319) }; // the same row, another span
    expect([again.xstep, again.ystep]).toEqual([first.xstep, first.ystep]);
    mapper.setPlane(toFixed(82), lights.zlight[10]!, flat);
    const twice = mapper.mapPlane(140, 0, 50);
    expect(twice.ystep / first.ystep).toBeCloseTo(2, 3); // twice as high: twice as far, twice the step
  });

  it('lights each row by its distance: the bottom row brighter than one near the horizon', () => {
    const mapper = mapperFor(setupFrame({ x: 0, y: 0, angle: 0 }, 0), 41);
    const lightOf = (map: Uint8Array) => colormaps.findIndex((m) => m === map);
    const near = lightOf(mapper.mapPlane(167, 0, 319).colormap);
    const far = lightOf(mapper.mapPlane(90, 0, 319).colormap);
    // 78.6 units is step 4 of band 10; row 90 is 6.5 rows below the horizon,
    // 41 × 160 / 6.5 = 1009 units away: step 63.
    expect(near).toBe(lights.zlight[10]![4]);
    expect(FixedMul(toFixed(41), tables.yslope[90]!) >>> 20).toBe(63);
    expect(far).toBe(lights.zlight[10]![63]);
    expect(far).toBeGreaterThan(near);
  });

  it('draws full bright with no COLORMAP', () => {
    const mapper = new PlaneMapper(tables, lights);
    mapper.startFrame(setupFrame({ x: 0, y: 0, angle: 0 }, 0));
    mapper.setPlane(toFixed(41), lights.zlight[0]!, flat);
    expect(mapper.mapPlane(100, 0, 1).colormap.every((c, i) => c === i)).toBe(true);
  });
});

/** A span as [row, first column, last column]. */
type Span = [y: number, x1: number, x2: number];

describe('makeSpans: two neighbouring columns of a plane into finished rows (R_MakeSpans)', () => {
  /** Runs makeSpans for column x, given column x−1's rows t1..b1 and x's rows t2..b2. */
  function step(x: number, t1: number, b1: number, t2: number, b2: number, spanstart: Int32Array): Span[] {
    const spans: Span[] = [];
    makeSpans(x, t1, b1, t2, b2, spanstart, (y, x1, x2) => spans.push([y, x1, x2]));
    return spans;
  }

  it('rows that end at x are finished spans, from where they started to x − 1', () => {
    const spanstart = new Int32Array(200);
    spanstart.fill(3, 10, 15);
    // Column 7 had rows 10..14; column 8 has 12..13: rows 10, 11 and 14 end.
    expect(step(8, 10, 14, 12, 13, spanstart)).toEqual([
      [10, 3, 7],
      [11, 3, 7],
      [14, 3, 7],
    ]);
  });

  it('rows that begin at x get their start column, and nothing is drawn yet', () => {
    const spanstart = new Int32Array(200);
    expect(step(8, 12, 13, 10, 15, spanstart)).toEqual([]);
    expect([...spanstart.subarray(10, 16)]).toEqual([8, 8, 0, 0, 8, 8]); // 12 and 13 carry on from before
  });

  it('an empty column (top 0xff) on either side ends or starts every row of the other', () => {
    const spanstart = new Int32Array(200);
    expect(step(5, PLANE_EMPTY, 0, 20, 22, spanstart)).toEqual([]);
    expect([...spanstart.subarray(20, 23)]).toEqual([5, 5, 5]);
    expect(step(9, 20, 22, PLANE_EMPTY, 0, spanstart)).toEqual([
      [20, 5, 8],
      [21, 5, 8],
      [22, 5, 8],
    ]);
  });

  it('two runs that do not overlap: the old one ends, the new one starts', () => {
    const spanstart = new Int32Array(200);
    spanstart.fill(1, 10, 13);
    expect(step(4, 10, 12, 30, 31, spanstart)).toEqual([
      [10, 1, 3],
      [11, 1, 3],
      [12, 1, 3],
    ]);
    expect([...spanstart.subarray(30, 32)]).toEqual([4, 4]);
  });
});

describe('planeSpans: a whole plane as spans, left to right (the loop of R_DrawPlanes)', () => {
  /** A plane covering columns given as [x, top, bottom]; other columns empty. */
  function planeOf(columns: [x: number, top: number, bottom: number][]): Visplane {
    const plane = new Visplanes(320).findPlane(0, 'FLAT', 0);
    for (const [x, top, bottom] of columns) {
      plane.top[x] = top;
      plane.bottom[x] = bottom;
      plane.minx = Math.min(plane.minx, x);
      plane.maxx = Math.max(plane.maxx, x);
    }
    return plane;
  }
  const spansOf = (plane: Visplane): Span[] => {
    const spans: Span[] = [];
    planeSpans(plane, new Int32Array(200), (y, x1, x2) => spans.push([y, x1, x2]));
    return spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  };

  it('a rectangle is one span per row, its full width', () => {
    expect(spansOf(planeOf([[10, 50, 52], [11, 50, 52], [12, 50, 52]]))).toEqual([
      [50, 10, 12],
      [51, 10, 12],
      [52, 10, 12],
    ]);
  });

  it('a floor in perspective: each row as wide as the columns that reach it', () => {
    //        x: 0  1  2  3
    // row 100:          ▓      only column 3 reaches up to 100
    // row 101:    ▓  ▓  ▓
    // row 102: ▓  ▓  ▓  ▓
    expect(spansOf(planeOf([[0, 102, 102], [1, 101, 102], [2, 101, 102], [3, 100, 102]]))).toEqual([
      [100, 3, 3],
      [101, 1, 3],
      [102, 0, 3],
    ]);
  });

  it('covers every marked pixel exactly once, gaps (unmarked columns) included', () => {
    const columns: [number, number, number][] = [];
    // A jagged plane with a gap at 105..107 and a split at the edge of the screen.
    for (let x = 100; x < 120; x++) {
      if (x >= 105 && x <= 107) continue;
      columns.push([x, 40 + ((x * 7) % 11), 60 + ((x * 5) % 13)]);
    }
    columns.push([0, 10, 20], [319, 30, 35]);
    const plane = planeOf(columns);
    const covered = new Map<string, number>();
    for (const [y, x1, x2] of spansOf(plane)) {
      for (let x = x1; x <= x2; x++) covered.set(`${x},${y}`, (covered.get(`${x},${y}`) ?? 0) + 1);
    }
    let marked = 0;
    for (const [x, top, bottom] of columns) {
      for (let y = top; y <= bottom; y++) {
        expect(covered.get(`${x},${y}`)).toBe(1);
        marked++;
      }
    }
    expect(covered.size).toBe(marked); // and nothing outside the plane
  });

  it('draws nothing for an empty plane', () => {
    expect(spansOf(new Visplanes(320).findPlane(0, 'FLAT', 0))).toEqual([]);
  });
});

describe('drawSky: a sky plane as columns, by view angle only (the sky branch of R_DrawPlanes)', () => {
  const tables = initViewTables();
  /** A sky plane covering rows top..bottom of columns x1..x2. */
  function skyPlane(x1: number, x2: number, top: number, bottom: number): Visplane {
    const plane = new Visplanes(320).findPlane(0, SKYFLATNAME, 0);
    for (let x = x1; x <= x2; x++) {
      plane.top[x] = top;
      plane.bottom[x] = bottom;
    }
    plane.minx = x1;
    plane.maxx = x2;
    return plane;
  }
  /** A 256 × 128 sky whose pixel at (column, row) is `pixel(column, row)`; columns wrap like R_GetColumn. */
  function skyOf(pixel: (col: number, row: number) => number): Sky {
    const textures = {
      getTextureColumn: (_tex: number, col: number) => Uint8Array.from({ length: 128 }, (_, r) => pixel(col & 255, r)),
    } satisfies Pick<Textures, 'getTextureColumn'>;
    return { textures, texture: 0 };
  }
  const COLUMNS = skyOf((c) => c); // a pixel's colour is its sky column
  const ROWS = skyOf((_c, r) => r); // ... or its sky row
  const facing = (angle: number): ViewSetup => setupFrame({ x: 0, y: 0, angle }, toFixed(41));
  function draw(plane: Visplane, sky: Sky, view: ViewSetup, colormap?: Uint8Array): Framebuffer {
    const fb = new Framebuffer();
    fb.clear(7);
    drawSky(fb, plane, sky, tables, view, colormap);
    return fb;
  }

  it('each column shows the sky column its view angle looks at, & 255', () => {
    const fb = draw(skyPlane(0, 319, 0, 50), COLUMNS, facing(ANG90));
    for (const x of [0, 100, 159, 160, 319]) {
      expect(fb.getPixel(x, 20)).toBe(skyColumn(ANG90, tables.xtoviewangle[x]!) & 255);
    }
    // Facing north, the screen runs from sky column 384 (45.04° left, the
    // clip angle) down to 128 (45° right): 257 columns, so a 256-wide sky
    // fits once across the view, its column 128 showing at both edges.
    expect(fb.getPixel(160, 20)).toBe(256 & 255);
    expect(fb.getPixel(0, 20)).toBe(384 & 255);
    expect(fb.getPixel(319, 20)).toBe(128 & 255);
  });

  it('rows: sky row 100 at eye level (row 84), one texel per screen row, wrapping at 128', () => {
    const fb = draw(skyPlane(160, 160, 0, 167), ROWS, facing(0));
    expect(fb.getPixel(160, 84)).toBe(100);
    expect(fb.getPixel(160, 0)).toBe(16);
    expect(fb.getPixel(160, 111)).toBe(127);
    expect(fb.getPixel(160, 112)).toBe(0); // & 127: back to the top
  });

  it('only the plane\'s rows of its columns are drawn', () => {
    const fb = draw(skyPlane(10, 12, 30, 40), COLUMNS, facing(0));
    expect([fb.getPixel(9, 35), fb.getPixel(13, 35), fb.getPixel(11, 29), fb.getPixel(11, 41)]).toEqual([7, 7, 7, 7]);
    expect(fb.getPixel(11, 30)).not.toBe(7);
    // An unmarked column inside minx..maxx is left alone too.
    const gap = skyPlane(10, 12, 30, 40);
    gap.top[11] = PLANE_EMPTY;
    expect(draw(gap, COLUMNS, facing(0)).getPixel(11, 35)).toBe(7);
  });

  it('moves with the facing, not with the position or eye height', () => {
    const plane = skyPlane(0, 319, 0, 100);
    const here = draw(plane, COLUMNS, facing(ANG45)).hash();
    const elsewhere = setupFrame({ x: toFixed(1234), y: toFixed(-5678), angle: ANG45 }, toFixed(500));
    expect(draw(plane, COLUMNS, elsewhere).hash()).toBe(here);
    expect(draw(plane, COLUMNS, facing(ANG45 + (1 << 22))).hash()).not.toBe(here);
  });

  it('goes through the colormap it\'s given: the caller passes colormap 0, full bright', () => {
    const invert = Uint8Array.from({ length: 256 }, (_, i) => 255 - i);
    const fb = draw(skyPlane(160, 160, 84, 84), ROWS, facing(0), invert);
    expect(fb.getPixel(160, 84)).toBe(155);
  });
});
