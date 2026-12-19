// The 3D view, one frame at a time. Our R_RenderPlayerView (r_main.c) and
// R_Subsector (r_bsp.c): walk the BSP front to back, and hand each seg of
// each subsector reached to R_AddLine (segs.ts).
//
// So far a wall is a flat-coloured, full-height band across the columns it
// covers, drawn only where no nearer solid wall already is (Lesson 20).
// Still to come: heights (21), the upper and lower parts of two-sided lines
// (22), textures (24), light (25), floors and ceilings (26–28).
import type { Level } from '../map/Level';
import { renderBspNode } from './bsp';
import { ClipRanges } from './clipRanges';
import type { Framebuffer } from './Framebuffer';
import { addLine } from './segs';
import { initViewTables, type ViewSetup, type ViewTables } from './view';

/**
 * The flat colours walls are drawn in, by seg number: mid-bright red, green,
 * blue, orange, yellow, brown, purple and grey in palette 0. Neighbouring
 * segs usually get different colours, so each one shows up as its own band.
 */
export const WALL_COLORS: readonly number[] = [176, 118, 200, 216, 231, 72, 252, 96];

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

  constructor(readonly tables: ViewTables = initViewTables()) {
    this.solidsegs = new ClipRanges(tables.viewwidth);
  }

  /**
   * Draws the level as seen from `view` into the top `viewheight` rows of
   * `fb`, and leaves the rest (the status bar's) alone. Our
   * `R_RenderPlayerView` (r_main.c).
   */
  renderFrame(
    level: Pick<Level, 'nodes' | 'subsectors' | 'segs'>,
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
            // Stand-in for R_StoreWallRange: whole columns, in the seg's colour.
            const color = WALL_COLORS[i % WALL_COLORS.length]!;
            this.solidsegs.clipSolid(span.x1, span.x2, (x1, x2) => {
              fb.fillRect(x1, 0, x2 - x1 + 1, viewheight, color);
              stats.columns += x2 - x1 + 1;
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
