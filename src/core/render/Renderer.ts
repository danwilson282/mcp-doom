// The 3D view, one frame at a time. Our R_RenderPlayerView (r_main.c) and
// R_Subsector (r_bsp.c): walk the BSP front to back, and hand each seg of
// each subsector reached to R_AddLine (segs.ts).
//
// So far a wall is a flat-coloured column per screen column, as tall as it
// looks from here (Lesson 21), drawn only where no nearer solid wall already
// is (Lesson 20). Still to come: the upper and lower parts of two-sided
// lines (22), textures (24), light (25), floors and ceilings (26–28).
import type { Level } from '../map/Level';
import type { Sector } from '../map/types';
import { renderBspNode } from './bsp';
import { ClipRanges } from './clipRanges';
import type { Framebuffer } from './Framebuffer';
import { addLine } from './segs';
import { initViewTables, type ViewSetup, type ViewTables } from './view';
import { storeWallRange } from './walls';

/**
 * The first entry of eight 16-colour ramps in PLAYPAL, each running from
 * light to dark: red, green, blue, orange, brown, grey, tan and pink.
 */
const SECTOR_RAMPS: readonly number[] = [176, 112, 192, 208, 64, 80, 128, 16];

/**
 * The flat colour a wall is drawn in until textures (Lesson 24): a hue per
 * sector, so each room reads as one place, and four shades of it by seg
 * number, so a room's walls stand apart at its corners. Our debug colouring,
 * not vanilla's.
 */
export function wallColor(sector: number, seg: number): number {
  return SECTOR_RAMPS[sector % SECTOR_RAMPS.length]! + 2 + 2 * (seg % 4);
}

/** What one frame did: how much of the map it looked at, and how much it drew. */
export interface FrameStats {
  /** Subsectors the BSP walk reached. */
  subsectors: number;
  /** Segs handed to addLine. */
  segs: number;
  /** Solid (one-sided) segs that drew at least one column. */
  walls: number;
  /** Two-sided segs with at least one column still open behind them: windows you see through. */
  passes: number;
  /** Columns painted, counting a column again each time it's overdrawn. */
  columns: number;
  /** Whether solid walls covered every column, which stops the walk. */
  full: boolean;
}

/** Debug options for one frame. */
export interface FrameOptions {
  /** Stop drawing after this many subsectors, to watch the screen fill front to back. */
  maxSubsectors?: number;
}

/**
 * The software renderer. Holds what lives as long as the screen size (the
 * projection tables); everything per frame is passed in. Vanilla keeps all
 * of it in globals: an instance lets several views render side by side.
 */
export class Renderer {
  /** The columns solid walls have covered this frame. Vanilla's `solidsegs`. */
  readonly solidsegs: ClipRanges;

  /** Sector → its index in the level, for wallColor. Rebuilt when the level changes. */
  private sectorNums = new Map<Sector, number>();
  private sectorsOf: readonly Sector[] | null = null;

  constructor(readonly tables: ViewTables = initViewTables()) {
    this.solidsegs = new ClipRanges(tables.viewwidth);
  }

  /** The index of `sector` in `sectors` (vanilla works it out by pointer subtraction). */
  private sectorNum(sectors: readonly Sector[], sector: Sector): number {
    if (this.sectorsOf !== sectors) {
      this.sectorsOf = sectors;
      this.sectorNums = new Map(sectors.map((s, i) => [s, i]));
    }
    return this.sectorNums.get(sector) ?? 0;
  }

  /**
   * Draws the level as seen from `view` into the top `viewheight` rows of
   * `fb`, and leaves the rest (the status bar's) alone. Our
   * `R_RenderPlayerView` (r_main.c).
   */
  renderFrame(
    level: Pick<Level, 'nodes' | 'subsectors' | 'segs' | 'sectors'>,
    view: ViewSetup,
    fb: Framebuffer,
    options: FrameOptions = {},
  ): FrameStats {
    const { viewwidth, viewheight } = this.tables;
    const { maxSubsectors = Infinity } = options;
    const stats: FrameStats = { subsectors: 0, segs: 0, walls: 0, passes: 0, columns: 0, full: false };

    // Vanilla doesn't clear: walls, floors and ceilings cover every pixel.
    // We have no floors or ceilings yet, so start from black.
    fb.fillRect(0, 0, viewwidth, viewheight, 0);
    this.solidsegs.clear(); // R_ClearClipSegs

    const viewer = { x: view.viewx, y: view.viewy, angle: view.viewangle };
    renderBspNode(
      level,
      viewer,
      (num) => {
        if (stats.subsectors >= maxSubsectors) return;
        // R_Subsector: every seg of the subsector, in order.
        const sub = level.subsectors[num]!;
        stats.subsectors++;
        for (let i = sub.firstline; i < sub.firstline + sub.numlines; i++) {
          stats.segs++;
          const seg = level.segs[i]!;
          const span = addLine(this.tables, view, seg);
          if (!span) continue;
          let open = false;
          if (seg.backsector) {
            // Two-sided: a window. It hides nothing, so its columns stay
            // open for whatever is behind. (Its upper and lower wall
            // pieces are Lesson 22's.)
            this.solidsegs.clipPass(span.x1, span.x2, () => (open = true));
            if (open) stats.passes++;
          } else {
            // One-sided: draw into the open gaps, then they're closed.
            // Each gap is one R_StoreWallRange call, as in vanilla.
            const color = wallColor(this.sectorNum(level.sectors, seg.frontsector), i);
            this.solidsegs.clipSolid(span.x1, span.x2, (start, stop) => {
              storeWallRange(this.tables, view, seg, span.angle1, start, stop, (x, yl, yh) =>
                fb.fillRect(x, yl, 1, yh - yl + 1, color),
              );
              stats.columns += stop - start + 1;
              open = true;
            });
            if (open) stats.walls++;
          }
        }
      },
      { tables: this.tables, solidsegs: this.solidsegs },
    );
    stats.full = this.solidsegs.isFull();
    return stats;
  }
}
