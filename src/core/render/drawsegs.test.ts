import { describe, expect, it } from '@jest/globals';
import type { Vertex } from '../map/types';
import { MAXINT, MININT, toFixed } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { DrawSegs, MAXDRAWSEGS, SIL_BOTH, SIL_BOTTOM, SIL_NONE, SIL_TOP } from './drawsegs';
import { addLine } from './segs';
import { ColumnClips, storeWallRange, UNTEXTURED, type WallSeg } from './walls';
import { initViewTables, setupFrame } from './view';

type TestSeg = WallSeg & { v2: Vertex };

const sector = (floor: number, ceiling: number): WallSeg['frontsector'] => ({
  floorheight: toFixed(floor),
  ceilingheight: toFixed(ceiling),
  floorpic: 'FLOOR4_8',
  ceilingpic: 'CEIL3_5',
  lightlevel: 160,
});

/** A seg 128 ahead of a viewer at the origin facing east, square-on (scale 1.25), between `front` and `back`. */
function segAhead(front: WallSeg['frontsector'], back: WallSeg['backsector'], midtexture = back ? '-' : 'STARTAN3'): TestSeg {
  const v1 = { x: toFixed(128), y: toFixed(64) };
  const v2 = { x: toFixed(128), y: toFixed(-64) };
  return {
    v1,
    v2,
    angle: pointToAngle2(v1.x, v1.y, v2.x, v2.y),
    offset: 0,
    linedef: { flags: 0 },
    frontsector: front,
    backsector: back,
    sidedef: { toptexture: 'STARTAN3', bottomtexture: 'STEP1', midtexture, textureoffset: 0, rowoffset: 0 },
  };
}

describe('drawsegs: what storeWallRange leaves for the masked pass', () => {
  const tables = initViewTables(); // 320 × 168, centery 84
  const view = setupFrame({ x: 0, y: 0, angle: 0 }, toFixed(41)); // eyes at 41
  const room = sector(0, 128);

  /** Draws `seg` as addLine sees it, recording into fresh drawsegs; returns its one drawseg and the clips. */
  function store(seg: TestSeg) {
    const drawsegs = new DrawSegs(tables.viewwidth, tables.viewheight);
    const clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    const span = addLine(tables, view, seg)!;
    const range = storeWallRange(tables, view, seg, span.angle1, span.x1, span.x2, UNTEXTURED, clips, () => {}, undefined, drawsegs);
    expect(drawsegs.list).toHaveLength(1);
    return { ds: drawsegs.list[0]!, range, clips, drawsegs };
  }

  it("records the wall's columns and its scale at both ends, as the wall was drawn", () => {
    const { ds, range } = store(segAhead(room, null));
    expect([ds.x1, ds.x2]).toEqual([range.start, range.stop]);
    expect([ds.scale1, ds.scale2, ds.scalestep]).toEqual([range.scale1, range.scale2, range.scalestep]);
    expect(ds.curline.v2.y).toBe(toFixed(-64)); // the seg itself, for its side and its textures
  });

  it('a one-sided wall hides everything behind it: both silhouettes, through the shared whole-column arrays', () => {
    const { ds, drawsegs } = store(segAhead(room, null));
    expect(ds.silhouette).toBe(SIL_BOTH);
    // Whatever a sprite's height, it's clipped: its feet are never at or
    // above MAXINT, its top never at or below MININT.
    expect([ds.bsilheight, ds.tsilheight]).toEqual([MAXINT, MININT]);
    // screenheightarray: "covered from the top down to the bottom"; negonearray: the reverse.
    expect(ds.sprtopclip).toBe(drawsegs.screenheightarray);
    expect(ds.sprbottomclip).toBe(drawsegs.negonearray);
    expect([...new Set(ds.sprtopclip)]).toEqual([168]);
    expect([...new Set(ds.sprbottomclip)]).toEqual([-1]);
    expect(ds.maskedtexturecol).toBeNull();
  });

  it('a ledge we look down over (our floor higher): bottom silhouette at our floor, and a copy of the window', () => {
    const { ds, clips } = store(segAhead(sector(24, 128), sector(0, 128)));
    expect(ds.silhouette).toBe(SIL_BOTTOM);
    expect(ds.bsilheight).toBe(toFixed(24)); // feet at or above the ledge: not clipped
    expect(ds.sprtopclip).toBeNull();
    // The floorclip just after the wall was drawn: the edge of our floor.
    for (let x = ds.x1; x <= ds.x2; x++) expect(ds.sprbottomclip![x]).toBe(clips.floorclip[x]);
    // A copy, not the live array: later walls narrow the window further.
    clips.floorclip.fill(0);
    expect(ds.sprbottomclip![160]).toBe(Math.floor(84 + (41 - 24) * 1.25) + 1);
  });

  it('a back floor above the eye: bottom silhouette that clips any sprite (bsilheight MAXINT)', () => {
    const { ds } = store(segAhead(room, sector(64, 128)));
    expect(ds.silhouette).toBe(SIL_BOTTOM);
    expect(ds.bsilheight).toBe(MAXINT);
    expect(ds.sprbottomclip![160]).toBeGreaterThan(0);
  });

  it('a lintel we look up past (our ceiling lower): top silhouette at our ceiling, and a copy of the window', () => {
    const { ds, clips } = store(segAhead(sector(0, 96), sector(0, 128)));
    expect(ds.silhouette).toBe(SIL_TOP);
    expect(ds.tsilheight).toBe(toFixed(96)); // a top at or below our ceiling: not clipped
    expect(ds.sprbottomclip).toBeNull();
    for (let x = ds.x1; x <= ds.x2; x++) expect(ds.sprtopclip![x]).toBe(clips.ceilingclip[x]);
  });

  it('a back ceiling below the eye: top silhouette that clips any sprite (tsilheight MININT)', () => {
    const { ds } = store(segAhead(room, sector(0, 32)));
    expect(ds.silhouette).toBe(SIL_TOP);
    expect(ds.tsilheight).toBe(MININT);
  });

  it('a step up below the eye, under the same ceiling, hides nothing: no silhouette, no copies', () => {
    // A sprite behind the riser stands further away than it, so its feet are
    // drawn higher up the screen than the riser's top: never overlapping.
    const { ds } = store(segAhead(room, sector(24, 128)));
    expect(ds.silhouette).toBe(SIL_NONE);
    expect([ds.sprtopclip, ds.sprbottomclip]).toEqual([null, null]);
  });

  it('a closed door: both silhouettes; the bottom one through negonearray', () => {
    const { ds, drawsegs, clips } = store(segAhead(room, sector(0, 0)));
    expect(ds.silhouette).toBe(SIL_BOTH);
    expect(ds.sprbottomclip).toBe(drawsegs.negonearray);
    expect(ds.bsilheight).toBe(MAXINT);
    // The top: the back ceiling (0) is below the eye, so a window copy. The
    // door (the upper) ends on row 135 and the floor starts at 136: shut.
    expect(ds.tsilheight).toBe(MININT);
    expect(ds.sprtopclip![160]).toBe(135);
    expect(ds.sprtopclip![160]! + 1).toBe(clips.floorclip[160]);
  });

  it('a middle texture on a two-sided seg: not drawn now, its texture column saved per screen column', () => {
    const seg = segAhead(room, room, 'MIDGRATE');
    const drawn: string[] = [];
    const drawsegs = new DrawSegs(tables.viewwidth, tables.viewheight);
    const clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    const span = addLine(tables, view, seg)!;
    const range = storeWallRange(tables, view, seg, span.angle1, span.x1, span.x2, UNTEXTURED, clips, (_x, _yl, _yh, part) => {
      drawn.push(part);
    }, undefined, drawsegs);
    expect(drawn).toEqual([]); // same heights both sides: no upper, no lower, and the middle waits
    expect(range.maskedtexture).toBe(1);
    const ds = drawsegs.list[0]!;
    // Exactly the columns a solid wall in the same place draws: from 0 at
    // v1 up to 127 at v2, about 64 dead ahead.
    const solid = new Map<number, number>();
    storeWallRange(tables, view, segAhead(room, null), span.angle1, span.x1, span.x2, UNTEXTURED, new ColumnClips(320, 168), (x, _yl, _yh, _part, tex) => {
      solid.set(x, tex.texturecolumn);
    });
    const cols = ds.maskedtexturecol!;
    for (let x = ds.x1; x <= ds.x2; x++) expect([x, cols[x]]).toEqual([x, solid.get(x)]);
    expect([cols[ds.x1], cols[160], cols[ds.x2]]).toEqual([0, 63, 127]);
  });

  it('a masked seg clips sprites with both edges, through copies of its window', () => {
    const { ds, clips } = store(segAhead(room, room, 'MIDGRATE'));
    expect(ds.silhouette).toBe(SIL_BOTH);
    expect([ds.bsilheight, ds.tsilheight]).toEqual([MAXINT, MININT]);
    expect(ds.sprtopclip![160]).toBe(clips.ceilingclip[160]);
    expect(ds.sprbottomclip![160]).toBe(clips.floorclip[160]);
  });
});

describe('DrawSegs: the frame\'s list, and the openings pool the copies live in', () => {
  it(`holds at most MAXDRAWSEGS (${MAXDRAWSEGS}); clear starts a new frame`, () => {
    const drawsegs = new DrawSegs(320, 168);
    expect(drawsegs.full).toBe(false);
    const window = new Int16Array(320).fill(7);
    for (let i = 0; i < MAXDRAWSEGS; i++) {
      const copy = drawsegs.copyColumns(window, 10, 20);
      expect(copy[10]).toBe(7);
    }
    drawsegs.list.length = MAXDRAWSEGS;
    expect(drawsegs.full).toBe(true);
    drawsegs.clear();
    expect(drawsegs.list).toHaveLength(0);
    expect(drawsegs.full).toBe(false);
  });

  it('copies are indexed by screen column, and never overlap each other', () => {
    const drawsegs = new DrawSegs(320, 168);
    const a = drawsegs.copyColumns(new Int16Array(320).fill(1), 100, 199);
    const b = drawsegs.copyColumns(new Int16Array(320).fill(2), 0, 319);
    expect([a[100], a[199], b[0], b[319]]).toEqual([1, 1, 2, 2]);
    b.fill(3);
    expect([a[100], a[199]]).toEqual([1, 1]);
  });
});
