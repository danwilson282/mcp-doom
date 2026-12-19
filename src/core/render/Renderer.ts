// The 3D view, one frame at a time. Our R_RenderPlayerView (r_main.c) and
// R_Subsector (r_bsp.c): walk the BSP front to back, and hand each seg of
// each subsector reached to R_AddLine (segs.ts).
//
// So far a wall is a flat-coloured column per screen column, as tall as it
// looks from here (Lesson 21), drawn only where no nearer solid wall already
// is (Lesson 20) and only inside the window nearer openings leave (Lesson
// 22). Still to come: textures (24), light (25), floors and ceilings (26–28).
import type { Level } from '../map/Level';
import type { Sector } from '../map/types';
import { renderBspNode } from './bsp';
import { ClipRanges } from './clipRanges';
import type { Framebuffer } from './Framebuffer';
import { addLine, classifyLine } from './segs';
import { initViewTables, type ViewSetup, type ViewTables } from './view';
import { ColumnClips, storeWallRange } from './walls';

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
  /** Solid segs (walls and closed doors) that reached at least one open column. */
  walls: number;
  /** Two-sided segs with at least one column still open behind them: windows you see through. */
  passes: number;
  /** Columns solid segs claimed. Each column is claimed once, so 320 is a full screen. */
  columns: number;
  /** Columns where an upper piece (above an opening) was drawn. */
  uppers: number;
  /** Columns where a lower piece (below an opening) was drawn. */
  lowers: number;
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
  /** Each column's open window this frame. Vanilla's `ceilingclip` / `floorclip`. */
  readonly clips: ColumnClips;

  /** Sector → its index in the level, for wallColor. Rebuilt when the level changes. */
  private sectorNums = new Map<Sector, number>();
  private sectorsOf: readonly Sector[] | null = null;

  constructor(readonly tables: ViewTables = initViewTables()) {
    this.solidsegs = new ClipRanges(tables.viewwidth);
    this.clips = new ColumnClips(tables.viewwidth, tables.viewheight);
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
    const stats: FrameStats = {
      subsectors: 0,
      segs: 0,
      walls: 0,
      passes: 0,
      columns: 0,
      uppers: 0,
      lowers: 0,
      full: false,
    };

    // Vanilla doesn't clear: walls, floors and ceilings cover every pixel.
    // We have no floors or ceilings yet, so start from black.
    fb.fillRect(0, 0, viewwidth, viewheight, 0);
    this.solidsegs.clear(); // R_ClearClipSegs
    this.clips.clear(); // R_ClearPlanes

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
          const kind = classifyLine(seg);
          if (kind === 'skip') continue;

          // Every piece in the front sector's colour.
          const color = wallColor(this.sectorNum(level.sectors, seg.frontsector), i);
          let open = false;
          // Each open gap is one R_StoreWallRange call, as in vanilla.
          const store = (start: number, stop: number) => {
            open = true;
            storeWallRange(this.tables, view, seg, span.angle1, start, stop, this.clips, (x, yl, yh, part) => {
              fb.fillRect(x, yl, 1, yh - yl + 1, color);
              if (part === 'top') stats.uppers++;
              else if (part === 'bottom') stats.lowers++;
            });
          };
          if (kind === 'solid') {
            // A wall or a shut door: draw into the open gaps, then they're
            // closed for good.
            this.solidsegs.clipSolid(span.x1, span.x2, (start, stop) => {
              store(start, stop);
              stats.columns += stop - start + 1;
            });
            if (open) stats.walls++;
          } else {
            // An opening: draw its upper and lower, which narrow the
            // window, but leave the columns open for what's behind.
            this.solidsegs.clipPass(span.x1, span.x2, store);
            if (open) stats.passes++;
          }
        }
      },
      { tables: this.tables, solidsegs: this.solidsegs },
    );
    stats.full = this.solidsegs.isFull();
    return stats;
  }
}
