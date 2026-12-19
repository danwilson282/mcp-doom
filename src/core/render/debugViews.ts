// Diagnostic pictures of the colour lumps, the projection tables, the
// renderer's occlusion and the wall textures, drawn as indices like
// everything else in core. The original had no such views
// (id looked at the lumps in their own tools); they're how we check the
// tables by eye.
import { FixedMul, FRACBITS } from '../math/fixed';
import type { Vertex } from '../map/types';
import type { ClipRanges } from './clipRanges';
import { drawDebugText, GLYPH_WIDTH } from './debugText';
import { type Framebuffer, SCREENHEIGHT, SCREENWIDTH } from './Framebuffer';
import { COLORMAP_COUNT, type Colormaps, NUMCOLORMAPS } from './palette';
import { MAXVISPLANES, PLANE_EMPTY, type Visplanes } from './planes';
import type { FrameStats } from './Renderer';
import type { Textures } from './textures';
import { pointToX, type ViewSetup, type ViewTables } from './view';

/** White in palette 0 of every IWAD's PLAYPAL. Used for the colormap grid's frame. */
export const WHITE = 4;

/**
 * The swatch's layout: 16 × 16 cells, centred. Cells are 12 wide and 10 tall
 * because the screen is shown stretched 1.2× vertically (Lesson 11), so
 * 12 × 10 pixels look square.
 */
export const PALETTE_SWATCH = { x: 64, y: 20, cellWidth: 12, cellHeight: 10 } as const;

/** The hash of `drawPaletteSwatch`. It only depends on the indices, never on a WAD. */
export const PALETTE_SWATCH_HASH = 0x7504e9c5;

/**
 * Every palette index once: cell (row, col) is filled with index `row * 16 + col`,
 * so the colours read in palette order, left to right and top to bottom.
 */
export function drawPaletteSwatch(fb: Framebuffer): void {
  const { x, y, cellWidth, cellHeight } = PALETTE_SWATCH;
  fb.clear(0);
  for (let i = 0; i < 256; i++) {
    const col = i & 15;
    const row = i >> 4;
    fb.fillRect(x + col * cellWidth, y + row * cellHeight, cellWidth, cellHeight, i);
  }
}

const GRID_TOP = 14;
const ROW_HEIGHT = 5;

/**
 * The colormap grid's layout: one pixel column per palette index, one 5-pixel
 * row per colormap. Rows 32 and 33 (invulnerability and black) sit 1 pixel
 * lower, below a separator line.
 */
export const COLORMAP_GRID = {
  x: 32,
  rowHeight: ROW_HEIGHT,
  rowTop: (row: number): number => GRID_TOP + row * ROW_HEIGHT + (row >= NUMCOLORMAPS ? 1 : 0),
} as const;

/**
 * All 34 colormaps as a picture: pixel (col, row) is `colormaps[row][col]`, the
 * index the renderer would draw for colour `col` at light level `row`. Reading
 * down a column shows one colour fading to black; the bottom two rows are the
 * invulnerability greys and the all-black map.
 */
export function drawColormapGrid(fb: Framebuffer, colormaps: Colormaps): void {
  const { x, rowTop, rowHeight } = COLORMAP_GRID;
  const top = rowTop(0);
  const bottom = rowTop(COLORMAP_COUNT - 1) + rowHeight;
  fb.clear(0);
  // A white box behind the grid; the rows cover it, leaving a 1-pixel frame and
  // the separator above row 32 (so the all-black row 33 stays visible).
  fb.fillRect(x - 1, top - 1, 256 + 2, bottom - top + 2, WHITE);

  for (let row = 0; row < COLORMAP_COUNT; row++) {
    const map = colormaps[row]!;
    const y = rowTop(row);
    for (let col = 0; col < 256; col++) fb.fillRect(x + col, y, 1, rowHeight, map[col]!);
  }
}

/**
 * The projection ticks' shades, nearest first: palette 0's grey ramp from
 * near-white (80) down to near-black (111), so far ticks fade into the dark.
 */
export const PROJECTION_RAMP: readonly number[] = Array.from({ length: 32 }, (_, i) => 80 + i);

/** Map units of distance ahead per shade: 32 shades of 64 units cover 2048 units. */
const SHADE_BITS = 6;

/** How tall the ticks for vertices outside your room are, in rows from the top. */
export const TICK_HEIGHT = 6;

/** Yellow in palette 0: the full-height markers for your room's corners. */
export const ROOM_MARKER_COLOR = 231;

/** A mid grey for the rows below the 3D view, where the status bar will go. */
export const STATUS_BAR_COLOR = 6 * 16 + 8;

/** The parts of a level the projection view reads; any sector type will do. */
export interface ProjectionMap<S> {
  vertexes: readonly Vertex[];
  lines: readonly { v1: Vertex; v2: Vertex; frontsector: S; backsector: S | null }[];
}

/**
 * The projection tables at work: where each map vertex in view lands on the
 * screen (`pointToX`). The corners of `room` (the sector you're standing
 * in) get full-height yellow markers, so you can match them to the walls
 * around you. Every other vertex in view gets a short tick along the top,
 * shaded by how far ahead it is, nearer over farther; past 2048 units it's
 * left out. Only the top `viewheight` rows are the 3D view: the rest is the
 * status bar's.
 */
export function drawProjection<S>(
  fb: Framebuffer,
  tables: ViewTables,
  view: ViewSetup,
  map: ProjectionMap<S>,
  room: S | null,
): void {
  fb.clear(0);
  fb.fillRect(0, tables.viewheight, fb.width, fb.height - tables.viewheight, STATUS_BAR_COLOR);

  const corners = new Set<Vertex>();
  for (const line of map.lines) {
    if (room !== null && (line.frontsector === room || line.backsector === room)) {
      corners.add(line.v1);
      corners.add(line.v2);
    }
  }

  const ticks: { x: number; shade: number }[] = [];
  const markers: number[] = [];
  for (const v of map.vertexes) {
    const x = pointToX(tables, view, v.x, v.y);
    // viewangletox gives column *edges*, 0..viewwidth: the last edge has no column.
    if (x === null || x >= tables.viewwidth) continue;
    if (corners.has(v)) {
      markers.push(x);
      continue;
    }
    // How far ahead: the vertex's offset along the facing (a dot product).
    const depth = (FixedMul(v.x - view.viewx, view.viewcos) + FixedMul(v.y - view.viewy, view.viewsin)) | 0;
    const shade = depth >> (FRACBITS + SHADE_BITS);
    if (shade < PROJECTION_RAMP.length) ticks.push({ x, shade }); // past the last shade: too far to matter
  }

  ticks.sort((a, b) => b.shade - a.shade); // far first, so near ones end up on top
  for (const { x, shade } of ticks) fb.fillRect(x, 0, 1, TICK_HEIGHT, PROJECTION_RAMP[shade]!);
  for (const x of markers) fb.fillRect(x, 0, 1, tables.viewheight, ROOM_MARKER_COLOR);
}

/**
 * Where the occlusion overlay goes in the status-bar rows (168–199 on a
 * 320×200 screen), and its colours in palette 0: two lines of counters,
 * then a strip with one pixel column per screen column.
 */
export const CLIP_OVERLAY = {
  line1Y: 170,
  line2Y: 177,
  stripY: 185,
  stripHeight: 12,
  text: WHITE,
  /** Still open: nothing solid has been drawn in this column yet. */
  open: 112,
  /** Covered by a solid wall: the walk won't draw anything else here. */
  covered: 0,
} as const;

/**
 * Our debug view of occlusion, over the status-bar rows below the 3D view:
 * how much of the map the BSP walk looked at, what it drew, and which
 * columns are still open (green) or covered by solid walls (black).
 * `maxSubsectors` says the walk was cut short on purpose.
 */
export function drawClipOverlay(
  fb: Framebuffer,
  viewheight: number,
  stats: FrameStats,
  totals: { subsectors: number; segs: number },
  solidsegs: ClipRanges,
  maxSubsectors?: number,
): void {
  const o = CLIP_OVERLAY;
  fb.fillRect(0, viewheight, fb.width, fb.height - viewheight, STATUS_BAR_COLOR);

  const walk = `WALK ${stats.subsectors}/${totals.subsectors} SUBSECTORS  ${stats.segs}/${totals.segs} SEGS`;
  const state = stats.full ? 'SCREEN FULL' : maxSubsectors !== undefined ? `STOPPED AT ${maxSubsectors}` : 'OPEN';
  const drawn = `SOLID ${stats.walls}  WINDOWS ${stats.passes}  COLUMNS ${stats.columns}  ${state}`;
  drawDebugText(fb, 2, o.line1Y, walk, o.text);
  drawDebugText(fb, 2, o.line2Y, drawn, o.text);

  fb.fillRect(0, o.stripY, solidsegs.viewwidth, o.stripHeight, o.open);
  for (const { first, last } of solidsegs.covered()) {
    fb.fillRect(first, o.stripY, last - first + 1, o.stripHeight, o.covered);
  }
}

/**
 * The texture browser's layout: the texture centred at the top, its
 * description in lines of debug text below. The background is the status
 * bar's grey, so a texture's own black (and its uncovered pixels, which are
 * 0) still shows where it ends.
 */
export const TEXTURE_BROWSER = {
  top: 8,
  textX: 2,
  textY: 144,
  lineHeight: 7,
  background: STATUS_BAR_COLOR,
} as const;

/** Characters per line of debug text across the screen. */
const TEXT_COLUMNS = Math.floor((SCREENWIDTH - TEXTURE_BROWSER.textX) / (GLYPH_WIDTH + 1));
/** Lines of text that fit below the texture. */
const TEXT_LINES = Math.floor((SCREENHEIGHT - TEXTURE_BROWSER.textY) / TEXTURE_BROWSER.lineHeight);

/** How much a texture is shrunk to fit the screen's width: 1, 2, 4, ... */
function browserScale(width: number, screenWidth: number): number {
  let scale = 1;
  while (width / scale > screenWidth) scale *= 2;
  return scale;
}

/**
 * What the texture browser says about texture `tex`: its number and name;
 * its size, patch count and anything odd about it; then the names of the
 * patches it's built from, in drawing order, wrapped to the screen.
 */
export function describeTexture(textures: Textures, tex: number): string[] {
  const t = textures.textures[tex]!;
  const scale = browserScale(t.width, SCREENWIDTH);
  const facts = [
    `${t.width}X${t.height}`,
    `${t.patches.length} PATCH${t.patches.length === 1 ? '' : 'ES'}`,
    ...(scale > 1 ? [`SHOWN AT 1/${scale}`] : []),
    ...(t.widthmask + 1 < t.width ? [`WRAPS AT ${t.widthmask + 1}`] : []),
  ];
  const names: string[] = [];
  for (const name of t.patchNames) {
    const last = names.length - 1;
    if (last >= 0 && names[last]!.length + 2 + name.length <= TEXT_COLUMNS) names[last] += `  ${name}`;
    else names.push(name);
  }
  const room = TEXT_LINES - 2;
  if (names.length > room) names.splice(room - 1, names.length, '...');
  return [`TEXTURE ${tex} OF ${textures.textures.length}: ${t.name}`, facts.join('  '), ...names];
}

/**
 * Our texture browser: texture `tex`, composited from its patches, at its
 * true size (shrunk by 2 or 4 if it's wider than the screen), with
 * `describeTexture` below it. The whole texture is shown, even the columns
 * a wall would never reach (see `widthmask`).
 */
export function drawTextureBrowser(fb: Framebuffer, textures: Textures, tex: number): void {
  const { top, textX, textY, lineHeight, background } = TEXTURE_BROWSER;
  fb.clear(background);

  const { width, height } = textures.textures[tex]!;
  const block = textures.composite(tex);
  const scale = browserScale(width, fb.width);
  const w = Math.floor(width / scale);
  const h = Math.min(Math.floor(height / scale), textY - 4 - top); // never over the text
  const left = Math.floor((fb.width - w) / 2);
  for (let x = 0; x < w; x++) {
    const column = x * scale * height; // column-major: texture column x·scale starts here
    for (let y = 0; y < h; y++) fb.setPixel(left + x, top + y, block[column + y * scale]!);
  }

  describeTexture(textures, tex).forEach((line, i) => drawDebugText(fb, textX, textY + i * lineHeight, line, WHITE));
}

/**
 * The first entry of eight 16-colour ramps in PLAYPAL (light to dark), in an
 * order that puts different hues next to each other: red, green, blue,
 * orange, grey, tan, pink, brown.
 */
const PLANE_RAMPS: readonly number[] = [176, 112, 192, 208, 80, 128, 16, 64];

/**
 * Visplane `n`'s debug colour: one of 16, a hue per plane and, for the next
 * eight, a darker shade of it. Walls without textures use shades 2–8 of
 * these ramps; planes use 0 and 10, so they never match a wall.
 */
export function planeColor(n: number): number {
  return PLANE_RAMPS[n % PLANE_RAMPS.length]! + ((n >> 3) & 1 ? 10 : 0);
}

/**
 * Fills every visplane's rows with its debug colour: where Lesson 27 will
 * draw the floor and ceiling textures. Columns `minx..maxx` with `top[x]`
 * set, rows `top[x]..bottom[x]`.
 */
export function drawVisplanes(fb: Framebuffer, visplanes: Visplanes): void {
  visplanes.planes().forEach((plane, n) => {
    const color = planeColor(n);
    for (let x = plane.minx; x <= plane.maxx; x++) {
      const top = plane.top[x]!;
      if (top === PLANE_EMPTY) continue;
      fb.fillRect(x, top, 1, plane.bottom[x]! - top + 1, color);
    }
  });
}

/**
 * The visplane overlay's layout, in the status-bar rows: two lines of text,
 * then a gauge with one slot per visplane up to vanilla's 128, a tick at the
 * limit, and any overflow beyond it.
 */
export const PLANE_OVERLAY = {
  line1Y: 170,
  line2Y: 177,
  gaugeX: 2,
  gaugeY: 186,
  gaugeHeight: 8,
  slotWidth: 2,
  text: WHITE,
  /** A slot no plane is using. */
  empty: 0,
  /** The tick at slot 128: where vanilla's array ends. */
  limit: WHITE,
  /** Slots past the limit: planes vanilla had no room for. */
  overflow: 176,
} as const;

/**
 * Our debug view of the visplanes, over the status-bar rows: how many the
 * frame used, and a gauge of them against vanilla's limit, each slot in its
 * plane's fill colour (drawVisplanes). Past 128 vanilla quits with
 * "R_FindPlane: no more visplanes".
 */
export function drawPlaneOverlay(fb: Framebuffer, viewheight: number, stats: FrameStats): void {
  const o = PLANE_OVERLAY;
  const n = stats.visplanes;
  fb.fillRect(0, viewheight, fb.width, fb.height - viewheight, STATUS_BAR_COLOR);
  drawDebugText(fb, 2, o.line1Y, `VISPLANES ${n}/${MAXVISPLANES}  FLOORS AND CEILINGS IN VIEW`, o.text);
  const verdict = n > MAXVISPLANES ? 'OVERFLOW: VANILLA WOULD CRASH HERE' : `${MAXVISPLANES - n} TO SPARE BEFORE THE VANILLA LIMIT`;
  drawDebugText(fb, 2, o.line2Y, verdict, o.text);

  const slot = (i: number, color: number) => fb.fillRect(o.gaugeX + i * o.slotWidth, o.gaugeY, o.slotWidth, o.gaugeHeight, color);
  for (let i = 0; i < MAXVISPLANES; i++) slot(i, i < n ? planeColor(i) : o.empty);
  slot(MAXVISPLANES, o.limit);
  for (let i = MAXVISPLANES; i < n; i++) slot(i + 1, o.overflow); // fillRect clips at the screen's edge
}
