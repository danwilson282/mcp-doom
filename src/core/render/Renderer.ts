// The 3D view, one frame at a time. Our R_RenderPlayerView (r_main.c) and
// R_Subsector (r_bsp.c): walk the BSP front to back, and hand each seg of
// each subsector reached to R_AddLine (segs.ts).
//
// So far a wall is a flat-coloured, full-height band across the columns it
// covers. Still to come: occlusion (Lesson 20), heights (21), two-sided
// lines (22), textures (24), light (25), floors and ceilings (26–28).
import type { Level } from '../map/Level';
import { renderBspNode } from './bsp';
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
  /** Segs that covered at least one column and were drawn. */
  walls: number;
  /** Columns painted, counting a column again each time it's overdrawn. */
  columns: number;
}

/**
 * The software renderer. Holds what lives as long as the screen size (the
 * projection tables); everything per frame is passed in. Vanilla keeps all
 * of it in globals: an instance lets several views render side by side.
 */
export class Renderer {
  constructor(readonly tables: ViewTables = initViewTables()) {}

  /**
   * Draws the level as seen from `view` into the top `viewheight` rows of
   * `fb`, and leaves the rest (the status bar's) alone. Our
   * `R_RenderPlayerView` (r_main.c).
   */
  renderFrame(level: Pick<Level, 'nodes' | 'subsectors' | 'segs'>, view: ViewSetup, fb: Framebuffer): FrameStats {
    const { viewwidth, viewheight } = this.tables;
    const stats: FrameStats = { subsectors: 0, segs: 0, walls: 0, columns: 0 };

    // Vanilla doesn't clear: walls, floors and ceilings cover every pixel.
    // We have no floors or ceilings yet, so start from black.
    fb.fillRect(0, 0, viewwidth, viewheight, 0);

    const viewer = { x: view.viewx, y: view.viewy, angle: view.viewangle };
    renderBspNode(level, viewer, (num) => {
      // R_Subsector: every seg of the subsector, in order.
      const sub = level.subsectors[num]!;
      stats.subsectors++;
      for (let i = sub.firstline; i < sub.firstline + sub.numlines; i++) {
        stats.segs++;
        const span = addLine(this.tables, view, level.segs[i]!);
        if (!span) continue;
        // Stand-in for R_StoreWallRange: the whole column, in the seg's colour.
        fb.fillRect(span.x1, 0, span.x2 - span.x1 + 1, viewheight, WALL_COLORS[i % WALL_COLORS.length]!);
        stats.walls++;
        stats.columns += span.x2 - span.x1 + 1;
      }
    });
    return stats;
  }
}
