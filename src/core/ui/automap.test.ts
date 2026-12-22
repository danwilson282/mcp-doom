import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { thingAt } from '../../../test/helpers/thingAt';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { loadLevel } from '../map/Level';
import { type Line, ML_DONTDRAW, ML_MAPPED, ML_SECRET } from '../map/types';
import { Framebuffer } from '../render/Framebuffer';
import { FixedDiv, FixedMul, FRACUNIT, toFixed } from '../math/fixed';
import { ANG90, ANG180 } from '../math/angle';
import { finecosine } from '../math/tables';
import { MF_COUNTKILL } from '../sim/mobjFlags';
import { PLAYERRADIUS } from '../sim/player';
import { Wad } from '../wad/Wad';
import {
  automapTicker,
  type AutomapView,
  type MapPlayer,
  BACKGROUND,
  CDWALLCOLORS,
  createAutomapView,
  cxmtof,
  drawAutomap,
  FDWALLCOLORS,
  cymtof,
  CULLED_COLOR,
  F_PANINC,
  ftom,
  followPlayer,
  INITSCALEMTOF,
  NO_CONTROLS,
  PLAYER_ARROW,
  rotate,
  SECTOR_HIGHLIGHT,
  SIGHT_BLIND_COLOR,
  SIGHT_SEES_COLOR,
  sightLines,
  SUBSECTOR_HIGHLIGHT,
  toggleFollow,
  toggleSightOverlay,
  toggleSubsectorHighlight,
  toggleTraceOverlay,
  toggleVisitOrder,
  TRACE_LINE_COLOR,
  TRACE_RANGE,
  TRACE_THING_COLOR,
  traceAhead,
  M_ZOOMIN,
  M_ZOOMOUT,
  mtof,
  panAutomap,
  TSWALLCOLORS,
  ALLMAPCOLOR,
  VISIT_RAMP,
  WALLCOLORS,
  WALLRANGE,
  wallColor,
  WHITE,
  XHAIRCOLORS,
  zoomAutomap,
  zoomOutFull,
} from './automap';

const W = 320;
const H = 200;

function twoRoomLevel(things = TWO_ROOM_MAP.things) {
  const wad = Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, things })));
  return loadLevel(wad, 'MAP01');
}

/** The window's centre in map units (fixed): what pan and zoom are about. */
const centre = (v: AutomapView): [number, number] => [v.x + ((v.w / 2) | 0), v.y + ((v.h / 2) | 0)];

describe('the automap constants', () => {
  it('keep vanilla’s values, rounded down the way C casts a double to int', () => {
    expect(F_PANINC).toBe(4); // pixels per tic
    expect(M_ZOOMIN).toBe(66846); // (int)(1.02 * FRACUNIT)
    expect(M_ZOOMOUT).toBe(64250); // (int)(FRACUNIT / 1.02)
    expect(INITSCALEMTOF).toBe(45875); // (int)(0.7 * FRACUNIT)
    expect(PLAYERRADIUS).toBe(16 * FRACUNIT);
  });
});

describe('createAutomapView (AM_LevelInit + AM_initVariables)', () => {
  const view = createAutomapView(twoRoomLevel(), W, H);

  it('finds the map’s bounds from its vertexes', () => {
    expect([view.minX, view.maxX, view.minY, view.maxY]).toEqual([0, toFixed(256), 0, toFixed(128)]);
  });

  it('allows zooming out until the whole map fits, and in until 32 units fill the height', () => {
    // 320 px / 256 units = 1.25; 200 px / 128 units = 1.5625: the smaller one wins.
    expect(view.minScaleMtof).toBe(FRACUNIT + FRACUNIT / 4);
    // 200 px / (2 × PLAYERRADIUS) = 6.25 px per unit.
    expect(view.maxScaleMtof).toBe(6 * FRACUNIT + FRACUNIT / 4);
  });

  it('starts zoomed in past "whole map" by 1/0.7, with scaleFtom its inverse', () => {
    expect(view.scaleMtof).toBe(FixedDiv(view.minScaleMtof, INITSCALEMTOF));
    expect(view.scaleFtom).toBe(FixedDiv(FRACUNIT, view.scaleMtof));
  });

  it('sizes the window to the frame at that scale', () => {
    expect(view.w).toBe(ftom(view, W));
    expect(view.h).toBe(ftom(view, H));
    expect([view.fw, view.fh]).toEqual([W, H]);
  });

  it('centres the window on the player 1 start', () => {
    expect(centre(view)).toEqual([toFixed(64), toFixed(64)]);
  });

  it('centres on the middle of the map when there is no player 1 start', () => {
    const noStart = createAutomapView(twoRoomLevel([]), W, H);
    expect(centre(noStart)).toEqual([toFixed(128), toFixed(64)]);
  });
});

describe('the world → frame transform', () => {
  const view = createAutomapView(twoRoomLevel(), W, H);

  it('MTOF scales map units to whole pixels, FTOM goes back', () => {
    expect(mtof(view, toFixed(100))).toBe(FixedMul(toFixed(100), view.scaleMtof) >> 16);
    expect(Math.abs(mtof(view, ftom(view, 37)) - 37)).toBeLessThanOrEqual(1);
  });

  it('puts the window’s bottom-left corner at the frame’s bottom-left, flipping y', () => {
    expect(cxmtof(view, view.x)).toBe(0);
    expect(cymtof(view, view.y)).toBe(H);
  });

  it('puts the window’s centre in the middle of the frame', () => {
    const [cx, cy] = centre(view);
    expect(Math.abs(cxmtof(view, cx) - W / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(cymtof(view, cy) - H / 2)).toBeLessThanOrEqual(1);
  });

  it('draws north as up: a larger map y is a smaller frame y', () => {
    expect(cymtof(view, toFixed(100))).toBeLessThan(cymtof(view, toFixed(50)));
  });
});

describe('zoomAutomap (AM_changeWindowScale)', () => {
  it('multiplies the scale and resizes the window about its centre', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    const before = centre(view);
    const scale = view.scaleMtof;
    zoomAutomap(view, M_ZOOMOUT);
    expect(view.scaleMtof).toBe(FixedMul(scale, M_ZOOMOUT));
    expect(view.w).toBe(ftom(view, W));
    // The centre moves by at most a rounding unit or two.
    const after = centre(view);
    expect(Math.abs(after[0] - before[0])).toBeLessThanOrEqual(2);
    expect(Math.abs(after[1] - before[1])).toBeLessThanOrEqual(2);
  });

  it('stops at the whole-map scale when zooming out', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    for (let tic = 0; tic < 100; tic++) zoomAutomap(view, M_ZOOMOUT);
    expect(view.scaleMtof).toBe(view.minScaleMtof);
  });

  it('stops at the 32-unit scale when zooming in', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    for (let tic = 0; tic < 200; tic++) zoomAutomap(view, M_ZOOMIN);
    expect(view.scaleMtof).toBe(view.maxScaleMtof);
  });

  it('zoomOutFull jumps straight to the whole-map scale (the 0 key)', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    zoomOutFull(view);
    expect(view.scaleMtof).toBe(view.minScaleMtof);
    expect(view.w).toBe(ftom(view, W));
  });
});

describe('panAutomap (AM_changeWindowLoc)', () => {
  it('moves the window F_PANINC pixels’ worth of map units per tic, east and north', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    const [x, y] = [view.x, view.y];
    panAutomap(view, F_PANINC, F_PANINC);
    expect(view.x).toBe(x + ftom(view, F_PANINC));
    expect(view.y).toBe(y + ftom(view, F_PANINC));
  });

  it('never lets the window’s centre leave the map’s bounds', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    for (let tic = 0; tic < 1000; tic++) panAutomap(view, F_PANINC, -F_PANINC); // south-east, a long way
    const [cx, cy] = centre(view);
    expect(cx).toBe(view.maxX);
    expect(cy).toBe(view.minY);
  });
});

describe('the automap colours', () => {
  it('are the start of vanilla’s palette ramps (am_map.c)', () => {
    expect({ WALLCOLORS, WALLRANGE, TSWALLCOLORS, FDWALLCOLORS, CDWALLCOLORS, XHAIRCOLORS, BACKGROUND }).toEqual({
      WALLCOLORS: 176, // REDS = 256 - 5*16
      WALLRANGE: 16,
      TSWALLCOLORS: 96, // GRAYS = 6*16
      FDWALLCOLORS: 64, // BROWNS = 4*16
      CDWALLCOLORS: 231, // YELLOWS = 256 - 32 + 7
      XHAIRCOLORS: 96, // GRAYS
      BACKGROUND: 0, // BLACK
    });
  });
});

describe('wallColor (the AM_drawWalls decision tree)', () => {
  const level = twoRoomLevel();
  const outer = level.lines[0]!; // one-sided
  const middle = level.lines[6]!; // two-sided, floor 0 | 24, same ceiling
  const flat: Line = { ...middle, backsector: middle.frontsector }; // two-sided, no height change
  const ceiling: Line = {
    ...middle,
    backsector: { ...middle.frontsector, ceilingheight: middle.frontsector.ceilingheight + toFixed(8) },
  };

  it('with everything revealed: walls red, floor steps brown, ceiling steps yellow, the rest grey', () => {
    expect(wallColor(outer, true)).toBe(WALLCOLORS);
    expect(wallColor(middle, true)).toBe(FDWALLCOLORS);
    expect(wallColor(ceiling, true)).toBe(CDWALLCOLORS);
    expect(wallColor(flat, true)).toBe(TSWALLCOLORS);
  });

  it('draws teleporter lines (special 39) in a darker red', () => {
    expect(wallColor({ ...middle, special: 39 }, true)).toBe(WALLCOLORS + WALLRANGE / 2);
  });

  it('draws a secret line as a plain wall, hiding the step that gives the door away', () => {
    expect(wallColor({ ...middle, flags: middle.flags | ML_SECRET }, true)).toBe(WALLCOLORS);
    expect(wallColor({ ...middle, flags: middle.flags | ML_SECRET | ML_MAPPED }, false)).toBe(WALLCOLORS);
  });

  it('without revealing, only draws lines already seen (ML_MAPPED), never ML_DONTDRAW ones or plain two-sided lines', () => {
    expect(wallColor(outer, false)).toBeNull();
    expect(wallColor({ ...outer, flags: outer.flags | ML_MAPPED }, false)).toBe(WALLCOLORS);
    expect(wallColor({ ...outer, flags: outer.flags | ML_MAPPED | ML_DONTDRAW }, false)).toBeNull();
    expect(wallColor({ ...flat, flags: flat.flags | ML_MAPPED }, false)).toBeNull();
    // Revealing everything shows ML_DONTDRAW lines too, as the cheat does.
    expect(wallColor({ ...outer, flags: outer.flags | ML_DONTDRAW }, true)).toBe(WALLCOLORS);
  });

  it('with the computer map (pw_allmap): lines not yet seen in grey, every kind alike, but still not ML_DONTDRAW ones', () => {
    expect(ALLMAPCOLOR).toBe(TSWALLCOLORS + 3); // GRAYS + 3
    for (const line of [outer, middle, ceiling, flat]) expect(wallColor(line, false, true)).toBe(ALLMAPCOLOR);
    expect(wallColor({ ...outer, flags: outer.flags | ML_DONTDRAW }, false, true)).toBeNull();
    // Lines already seen keep their own colours.
    expect(wallColor({ ...middle, flags: middle.flags | ML_MAPPED }, false, true)).toBe(FDWALLCOLORS);
    expect(wallColor({ ...flat, flags: flat.flags | ML_MAPPED }, false, true)).toBeNull();
  });
});

describe('drawAutomap (AM_Drawer)', () => {
  // No player start: centred on the map. Zoomed right out, the 256-unit-wide
  // map exactly fills the 320-pixel frame (1.25 px per unit).
  const level = twoRoomLevel([]);
  const view = createAutomapView(level, W, H);
  zoomOutFull(view);
  const fb = new Framebuffer(W, H);
  fb.clear(123); // so the background clear shows
  drawAutomap(fb, level, view);
  const px = (x: number, y: number): number => fb.getPixel(cxmtof(view, toFixed(x)), cymtof(view, toFixed(y)));

  it('clears the frame to the background', () => {
    expect(fb.getPixel(5, 5)).toBe(BACKGROUND);
  });

  it('draws the outer walls red and the step between the rooms brown', () => {
    expect(px(64, 0)).toBe(WALLCOLORS); // bottom wall, west room
    expect(px(192, 128)).toBe(WALLCOLORS); // top wall, east room
    expect(px(128, 32)).toBe(FDWALLCOLORS); // the middle line
  });

  it('loses both side walls to fixed-point rounding: "whole map" is 1/256 unit too narrow', () => {
    // 1 / 1.25 = 0.8 truncates to 52428 / 65536, so the window is 255.996 units wide…
    expect(view.scaleFtom).toBe(52428);
    expect(view.w).toBe(toFixed(256) - 256);
    // …centred, so its left edge is 128/65536 units east of x = 0, and the west wall is at column -1, off the frame…
    expect(cxmtof(view, 0)).toBe(-1);
    expect(fb.getPixel(0, cymtof(view, toFixed(64)))).toBe(BACKGROUND);
    // The east wall would round onto the last column, but x = 256 is past the
    // window's right edge (255.998), so the map-space test rejects it first.
    expect(cxmtof(view, toFixed(256))).toBe(W - 1);
    expect(view.x + view.w).toBeLessThan(toFixed(256));
    expect(fb.getPixel(W - 1, cymtof(view, toFixed(64)))).toBe(BACKGROUND);
  });

  it('clips a wall that crosses the frame’s edge instead of skipping it', () => {
    // Pan east by 40 pixels: the bottom wall now starts off the left edge.
    const panned = { ...view };
    panAutomap(panned, 40, 0);
    const clipped = new Framebuffer(W, H);
    drawAutomap(clipped, level, panned);
    expect(cxmtof(panned, 0)).toBeLessThan(0);
    expect(clipped.getPixel(0, cymtof(panned, 0))).toBe(WALLCOLORS);
  });

  it('puts a one-pixel crosshair in the middle of the frame', () => {
    expect(fb.pixels[(W * (H + 1)) / 2]).toBe(XHAIRCOLORS);
    expect(fb.getPixel(W / 2, H / 2)).toBe(XHAIRCOLORS);
  });

  it('draws only the crosshair when no wall is inside the window', () => {
    const closeUp = createAutomapView(twoRoomLevel(), W, H); // centred on the start, (64, 64)
    for (let tic = 0; tic < 200; tic++) zoomAutomap(closeUp, M_ZOOMIN); // 32 units tall: no walls in view
    const empty = new Framebuffer(W, H);
    drawAutomap(empty, level, closeUp);
    expect([...new Set(empty.pixels)].sort()).toEqual([BACKGROUND, XHAIRCOLORS]);
  });

  it('draws nothing but the crosshair when not revealing a map nobody has seen', () => {
    const unseen = new Framebuffer(W, H);
    drawAutomap(unseen, level, view, null, false);
    expect([...new Set(unseen.pixels)].sort()).toEqual([BACKGROUND, XHAIRCOLORS]);
  });
});

describe('drawAutomap with the computer map', () => {
  it('cheating off: nothing seen draws no lines; with pw_allmap every line is drawn, in grey', () => {
    const level = twoRoomLevel();
    const count = (allmap: boolean) => {
      const fb = new Framebuffer();
      drawAutomap(fb, level, createAutomapView(level, 320, 168), null, false, allmap);
      return fb.pixels.filter((p) => p === ALLMAPCOLOR).length;
    };
    expect(count(false)).toBe(0);
    expect(count(true)).toBeGreaterThan(300);
  });
});

describe('the player arrow (AM_drawPlayers)', () => {
  const level = twoRoomLevel();
  /** A player at the start, (64, 64), facing `angle`, on a view centred there. */
  const player = (angle: number): MapPlayer => ({ x: toFixed(64), y: toFixed(64), angle });

  it('is vanilla’s seven-line arrow, R = 8/7 of the player radius long each way', () => {
    const R = Math.trunc((8 * PLAYERRADIUS) / 7);
    expect(PLAYER_ARROW).toHaveLength(7);
    expect(PLAYER_ARROW[0]).toEqual({ a: { x: -R + Math.trunc(R / 8), y: 0 }, b: { x: R, y: 0 } }); // the shaft
    expect(WHITE).toBe(256 - 47);
  });

  it('rotate turns a point counterclockwise by a BAM angle with the trig tables (AM_rotate)', () => {
    // The tables are half a step off zero: cos 0 is 65535 and sin 0 is 25. That's why
    // drawLineCharacter skips rotating when the angle is 0, as vanilla does.
    expect(rotate({ x: FRACUNIT, y: 0 }, 0)).toEqual({ x: 65535, y: 25 });
    // (1, 0) turned 90° is (0, 1), give or take the tables' half-step offset.
    expect(rotate({ x: FRACUNIT, y: 0 }, ANG90)).toEqual({ x: -25, y: 65535 });
  });

  it('is drawn in white at the player, its tip R ahead in the direction they face', () => {
    const view = createAutomapView(level, W, H);
    const fb = new Framebuffer(W, H);
    drawAutomap(fb, level, view, player(0));
    const R = Math.trunc((8 * PLAYERRADIUS) / 7);
    expect(fb.getPixel(cxmtof(view, toFixed(64) + R - 1), cymtof(view, toFixed(64)))).toBe(WHITE);
    expect(fb.getPixel(cxmtof(view, toFixed(64) - R - 10 * FRACUNIT), cymtof(view, toFixed(64)))).not.toBe(WHITE);
  });

  it('turns with the player', () => {
    const view = createAutomapView(level, W, H);
    const east = new Framebuffer(W, H);
    drawAutomap(east, level, view, player(0));
    const north = new Framebuffer(W, H);
    drawAutomap(north, level, view, player(ANG90));
    expect(north.hash()).not.toBe(east.hash());
    const R = Math.trunc((8 * PLAYERRADIUS) / 7);
    expect(north.getPixel(cxmtof(view, toFixed(64)), cymtof(view, toFixed(64) + R - FRACUNIT))).toBe(WHITE);
  });

  it('is not drawn without a player', () => {
    const fb = new Framebuffer(W, H);
    drawAutomap(fb, level, createAutomapView(level, W, H));
    expect(fb.pixels).not.toContain(WHITE);
  });
});

describe('follow mode (AM_doFollowPlayer)', () => {
  const level = twoRoomLevel();
  const at = (x: number, y: number): MapPlayer => ({ x, y, angle: 0 });

  it('is on by default, and centres the window on the player snapped to whole pixels', () => {
    const view = createAutomapView(level, W, H);
    expect(view.followPlayer).toBe(true);
    const p = at(toFixed(100) + 12345, toFixed(40));
    followPlayer(view, p);
    expect(view.x).toBe(ftom(view, mtof(view, p.x)) - ((view.w / 2) | 0));
    expect(view.y).toBe(ftom(view, mtof(view, p.y)) - ((view.h / 2) | 0));
  });

  it('only moves the window when the player has moved', () => {
    const view = createAutomapView(level, W, H);
    followPlayer(view, at(toFixed(100), toFixed(40)));
    panAutomap(view, 40, 0); // something else moved the window…
    const panned = view.x;
    followPlayer(view, at(toFixed(100), toFixed(40))); // …and the player hasn't moved: leave it
    expect(view.x).toBe(panned);
  });

  it('F toggles it, and turning it back on recentres at once', () => {
    const view = createAutomapView(level, W, H);
    const p = at(toFixed(100), toFixed(40));
    automapTicker(view, p, NO_CONTROLS);
    toggleFollow(view);
    expect(view.followPlayer).toBe(false);
    const before = view.x;
    automapTicker(view, at(toFixed(200), toFixed(40)), NO_CONTROLS);
    expect(view.x).toBe(before); // not following
    toggleFollow(view);
    panAutomap(view, -40, 0);
    automapTicker(view, p, NO_CONTROLS); // same spot as last time it followed, but it still recentres
    expect(view.x).toBe(ftom(view, mtof(view, p.x)) - ((view.w / 2) | 0));
  });
});

describe('automapTicker (AM_Ticker)', () => {
  const level = twoRoomLevel();
  const p: MapPlayer = { x: toFixed(64), y: toFixed(64), angle: 0 };

  it('zooms once per tic while a zoom key is held', () => {
    const view = createAutomapView(level, W, H);
    const expected = { ...view };
    automapTicker(view, p, { ...NO_CONTROLS, zoomMul: M_ZOOMIN });
    automapTicker(view, p, { ...NO_CONTROLS, zoomMul: M_ZOOMIN });
    zoomAutomap(expected, M_ZOOMIN);
    zoomAutomap(expected, M_ZOOMIN);
    expect(view.scaleMtof).toBe(expected.scaleMtof);
  });

  it('pans once per tic while an arrow is held, and panning turns follow off', () => {
    const view = createAutomapView(level, W, H);
    toggleFollow(view);
    const start = view.x;
    automapTicker(view, p, { ...NO_CONTROLS, panX: F_PANINC });
    automapTicker(view, p, { ...NO_CONTROLS, panX: F_PANINC });
    expect(view.x).toBe(start + 2 * ftom(view, F_PANINC));
    const following = createAutomapView(level, W, H);
    automapTicker(following, p, { ...NO_CONTROLS, panY: F_PANINC });
    expect(following.followPlayer).toBe(false);
  });
});

describe('the subsector highlight (B, a debug view; not in vanilla)', () => {
  const at = (x: number, y: number): MapPlayer => ({ x: toFixed(x), y: toFixed(y), angle: 0 });
  /** The colour drawn at a map point (whole units). */
  const colourAt = (fb: Framebuffer, view: AutomapView, x: number, y: number): number =>
    fb.getPixel(cxmtof(view, toFixed(x)), cymtof(view, toFixed(y)));

  function draw(level: ReturnType<typeof twoRoomLevel>, player: MapPlayer, highlight = true) {
    const view = createAutomapView(level, W, H);
    zoomOutFull(view); // both rooms on screen
    if (highlight) toggleSubsectorHighlight(view);
    const fb = new Framebuffer(W, H);
    drawAutomap(fb, level, view, player);
    return { fb, view };
  }

  it('is off by default, and B toggles it', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    expect(view.showSubsector).toBe(false);
    toggleSubsectorHighlight(view);
    expect(view.showSubsector).toBe(true);
    const { fb } = draw(twoRoomLevel(), at(64, 64), false);
    expect(fb.pixels).not.toContain(SUBSECTOR_HIGHLIGHT);
    expect(fb.pixels).not.toContain(SECTOR_HIGHLIGHT);
  });

  it('fills the subsector under the player, and nothing in the other room', () => {
    const level = twoRoomLevel();
    const west = draw(level, at(64, 64));
    expect(colourAt(west.fb, west.view, 32, 32)).toBe(SUBSECTOR_HIGHLIGHT);
    expect(colourAt(west.fb, west.view, 100, 100)).toBe(SUBSECTOR_HIGHLIGHT);
    expect(colourAt(west.fb, west.view, 192, 32)).toBe(BACKGROUND);

    const east = draw(level, at(192, 64));
    expect(colourAt(east.fb, east.view, 32, 32)).toBe(BACKGROUND);
    expect(colourAt(east.fb, east.view, 192, 32)).toBe(SUBSECTOR_HIGHLIGHT);
  });

  it('fills the rest of the player’s sector in a darker shade', () => {
    // The same two subsectors, but both rooms are now one sector.
    const oneSector = loadLevel(
      Wad.fromBuffer(
        buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, sidedefs: TWO_ROOM_MAP.sidedefs.map((s) => ({ ...s, sector: 0 })) })),
      ),
      'MAP01',
    );
    const { fb, view } = draw(oneSector, at(64, 64));
    expect(colourAt(fb, view, 32, 32)).toBe(SUBSECTOR_HIGHLIGHT);
    expect(colourAt(fb, view, 192, 32)).toBe(SECTOR_HIGHLIGHT);
  });

  it('draws under the walls and the player arrow', () => {
    const { fb, view } = draw(twoRoomLevel(), at(64, 64));
    expect(colourAt(fb, view, 64, 0)).toBe(WALLCOLORS); // the south wall
    expect(fb.pixels).toContain(WHITE);
  });
});

describe('the visit-order heatmap (O, a debug view; not in vanilla)', () => {
  const at = (x: number, y: number, angle: number): MapPlayer => ({ x: toFixed(x), y: toFixed(y), angle });
  const colourAt = (fb: Framebuffer, view: AutomapView, x: number, y: number): number =>
    fb.getPixel(cxmtof(view, toFixed(x)), cymtof(view, toFixed(y)));
  const whites = (fb: Framebuffer): number => fb.pixels.filter((c) => c === WHITE).length;

  function draw(player: MapPlayer, heatmap = true) {
    const level = twoRoomLevel();
    const view = createAutomapView(level, W, H);
    zoomOutFull(view);
    if (heatmap) toggleVisitOrder(view);
    const fb = new Framebuffer(W, H);
    drawAutomap(fb, level, view, player);
    return { fb, view };
  }

  it('is off by default, and O toggles it', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    expect(view.showVisitOrder).toBe(false);
    toggleVisitOrder(view);
    expect(view.showVisitOrder).toBe(true);
    const { fb, view: v } = draw(at(64, 64, 0), false);
    expect(colourAt(fb, v, 32, 32)).toBe(BACKGROUND);
  });

  it('colours by visit order: the first visit brightest, later ones darker down the ramp', () => {
    const { fb, view } = draw(at(64, 64, 0)); // west room, facing east
    expect(colourAt(fb, view, 32, 32)).toBe(VISIT_RAMP[0]); // west room: 1st of 2
    expect(colourAt(fb, view, 192, 32)).toBe(VISIT_RAMP[VISIT_RAMP.length / 2]); // east room: 2nd of 2
  });

  it('greys out the subsectors the walk culled', () => {
    const { fb, view } = draw(at(64, 64, ANG180)); // facing west, away from the east room
    expect(colourAt(fb, view, 20, 64)).toBe(VISIT_RAMP[0]); // straight ahead (not on an edge line)
    expect(colourAt(fb, view, 192, 32)).toBe(CULLED_COLOR);
  });

  it('draws the two edges of the view, and keeps the walls on top', () => {
    const on = draw(at(64, 64, 0));
    expect(whites(on.fb)).toBeGreaterThan(whites(draw(at(64, 64, 0), false).fb) + 20);
    expect(colourAt(on.fb, on.view, 64, 0)).toBe(WALLCOLORS);
  });
});

describe('the trace overlay (T, a debug view; not in vanilla)', () => {
  it('traceAhead: everything a trace straight ahead crosses, nearest first, not counting the tracer', () => {
    const level = twoRoomLevel();
    const me = thingAt(level, 60, 64); // facing east
    const imp = thingAt(level, 200, 64);
    const { trace, hits } = traceAhead(level, me);
    expect(trace).toMatchObject({ x: me.x, y: me.y });
    // Whole units times finecosine[0], which is 65535: just short of TRACE_RANGE.
    expect(trace.dx).toBe((TRACE_RANGE / FRACUNIT) * finecosine[0]!);
    expect(hits.map((ic) => ('line' in ic ? level.lines.indexOf(ic.line) : ic.thing))).toEqual([6, imp, 2]);
    // The middle line is 68 units ahead, of 2048.
    expect(hits[0]!.frac / FRACUNIT).toBeCloseTo(68 / 2048, 4);
  });

  it('is off by default, and T toggles it', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    expect(view.showTrace).toBe(false);
    toggleTraceOverlay(view);
    expect(view.showTrace).toBe(true);
  });

  it("marks the crossed lines, each thing's tested diagonal, and their order", () => {
    const draw = (on: boolean): Framebuffer => {
      const level = twoRoomLevel();
      const me = thingAt(level, 60, 64);
      thingAt(level, 200, 64);
      const view = createAutomapView(level, W, H);
      zoomOutFull(view);
      if (on) toggleTraceOverlay(view);
      const fb = new Framebuffer(W, H);
      drawAutomap(fb, level, view, me);
      return fb;
    };
    const count = (fb: Framebuffer, c: number): number => fb.pixels.filter((p) => p === c).length;
    const off = draw(false);
    const on = draw(true);
    expect(count(off, TRACE_LINE_COLOR)).toBe(0);
    expect(count(on, TRACE_LINE_COLOR)).toBeGreaterThan(50); // the middle line and the east wall
    expect(count(off, TRACE_THING_COLOR)).toBe(0);
    expect(count(on, TRACE_THING_COLOR)).toBeGreaterThan(5);
    expect(count(on, WHITE)).toBeGreaterThan(count(off, WHITE) + 100); // the trace, and the numbers 1 2 3
  });
});

describe('the sight overlay (S, a debug view; not in vanilla)', () => {
  /** The two-room fixture where REJECT says the east room (1) can never see the west room (0). */
  function blindEast() {
    return loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, reject: [[1, 0]] }))), 'MAP01');
  }
  /** A player-sized body counted as a monster (MF_COUNTKILL), so the overlay picks it out. */
  const monsterAt = (level: ReturnType<typeof blindEast>, x: number, y: number) => thingAt(level, x, y, { flags: MF_COUNTKILL });

  it('sightLines: every living monster, sector by sector, and whether it sees the player (checkSight, monster looking)', () => {
    const level = blindEast();
    const me = thingAt(level, 60, 64);
    const east = monsterAt(level, 200, 64);
    const west = monsterAt(level, 32, 100);
    const dead = monsterAt(level, 32, 32);
    dead.health = 0;
    thingAt(level, 96, 96); // not a monster
    expect(sightLines(level, me)).toEqual([
      { monster: west, sees: true },
      { monster: east, sees: false },
    ]);
  });

  it('is off by default, and S toggles it', () => {
    const view = createAutomapView(twoRoomLevel(), W, H);
    expect(view.showSight).toBe(false);
    toggleSightOverlay(view);
    expect(view.showSight).toBe(true);
  });

  it('draws a line from each monster to the player: green if it sees them, red if not', () => {
    const draw = (on: boolean, blind: boolean): Framebuffer => {
      const level = blindEast();
      const me = thingAt(level, 60, 64);
      monsterAt(level, blind ? 200 : 32, blind ? 64 : 100);
      const view = createAutomapView(level, W, H);
      zoomOutFull(view);
      if (on) toggleSightOverlay(view);
      const fb = new Framebuffer(W, H);
      drawAutomap(fb, level, view, me);
      return fb;
    };
    const count = (fb: Framebuffer, c: number): number => fb.pixels.filter((p) => p === c).length;
    expect(count(draw(false, false), SIGHT_SEES_COLOR) + count(draw(false, true), SIGHT_BLIND_COLOR)).toBe(0);
    const sees = draw(true, false);
    expect(count(sees, SIGHT_SEES_COLOR)).toBeGreaterThan(20);
    expect(count(sees, SIGHT_BLIND_COLOR)).toBe(0);
    const blind = draw(true, true);
    expect(count(blind, SIGHT_BLIND_COLOR)).toBeGreaterThan(50);
    expect(count(blind, SIGHT_SEES_COLOR)).toBe(0);
    // Not the walls' colours, so the overlay can't be mistaken for (or hidden by) them.
    expect([SIGHT_SEES_COLOR, SIGHT_BLIND_COLOR]).not.toContain(WALLCOLORS);
    expect([SIGHT_SEES_COLOR, SIGHT_BLIND_COLOR]).not.toContain(TRACE_LINE_COLOR);
  });
});
