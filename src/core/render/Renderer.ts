// The 3D view, one frame at a time. Our R_RenderPlayerView (r_main.c) and
// R_Subsector (r_bsp.c): walk the BSP front to back, and hand each seg of
// each subsector reached to R_AddLine (segs.ts).
//
// So far a wall is a textured column per screen column (Lesson 24), as tall
// as it looks from here (Lesson 21), drawn only where no nearer solid wall
// already is (Lesson 20) and only inside the window nearer openings leave
// (Lesson 22), and darkened by its sector's light and its distance (Lesson
// 25). The walls also record which rows of each column are floor and
// ceiling, as visplanes (Lesson 26), which are then drawn with their flats,
// row by row (Lesson 27), or filled with debug colours on request. Sky
// ceilings show the level's sky texture, by view angle (Lesson 28). Things
// are projected as the walk reaches their sectors (Lesson 30), and drawn
// last, far to near, each clipped to the walls in front of it, with the
// see-through middle textures of two-sided lines drawn in among them
// (Lesson 31). Every wall texture and flat is drawn as whatever the
// translation tables say it is this tic: animated walls and floors (Lesson
// 39a). Last, the player's weapon and its flash (Lesson 42a).
import type { Level } from '../map/Level';
import type { Sector } from '../map/types';
import { renderBspNode } from './bsp';
import { ClipRanges } from './clipRanges';
import type { Flats } from './flats';
import { drawVisplanes } from './debugViews';
import { DrawSegs } from './drawsegs';
import { type ColumnDraw, drawColumn, IDENTITY_COLORMAP } from './drawColumn';
import type { Framebuffer } from './Framebuffer';
import { columnColormap, initLightTables, type LightTables, wallLights } from './lighting';
import { MaskedPass } from './masked';
import type { Colormaps } from './palette';
import { drawPlayerSprites, type PlayerSpritesView } from './playerSprites';
import { drawPlanes, PlaneMapper, type SegPlanes, type Sky, Visplanes } from './planes';
import { SKYFLATNAME } from './sky';
import { addSprites, sectorThings, type SpriteFrameContext, type Sprites, VisSprites } from './sprites';
import { addLine, classifyLine } from './segs';
import { initViewTables, type ViewSetup, type ViewTables } from './view';
import type { Textures } from './textures';
import type { PicTranslation } from './translation';
import { ColumnClips, storeWallRange, UNTEXTURED } from './walls';

/**
 * The first entry of eight 16-colour ramps in PLAYPAL, each running from
 * light to dark: red, green, blue, orange, brown, grey, tan and pink.
 */
const SECTOR_RAMPS: readonly number[] = [176, 112, 192, 208, 64, 80, 128, 16];

/**
 * The flat colour a wall is drawn in when there are no textures (a WAD
 * without TEXTURE1): a hue per sector, so each room reads as one place, and
 * four shades of it by seg number, so a room's walls stand apart at its
 * corners. Our debug colouring, not vanilla's.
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
  /** Visplanes the frame used. Over `MAXVISPLANES` (128), vanilla would have crashed. */
  visplanes: number;
  /** Things drawn: at most `MAXVISSPRITES` (128); vanilla drops the rest. */
  vissprites: number;
  /** Pieces of wall drawn, as drawsegs: at most `MAXDRAWSEGS` (256); vanilla drops further walls. */
  drawsegs: number;
  /** Drawsegs with a see-through middle texture. */
  maskedsegs: number;
}

/** Debug options for one frame. */
export interface FrameOptions {
  /** Stop drawing after this many subsectors, to watch the screen fill front to back. */
  maxSubsectors?: number;
  /**
   * Light bands added to every wall: the player's muzzle flash. Vanilla's
   * `extralight`, copied from `player->extralight` in `R_SetupFrame`.
   */
  extralight?: number;
  /**
   * Draw everything (but the sky) through this one colormap instead of the
   * light tables: 1 for light amplification, 32 for invulnerability, 0 for
   * the usual lighting. Vanilla's `fixedcolormap`, from
   * `player->fixedcolormap` in `R_SetupFrame`.
   */
  fixedcolormap?: number;
  /**
   * The player whose eyes the view is from, to draw their weapon and its
   * flash over everything (`R_DrawPlayerSprites`, at the end of
   * `R_DrawMasked`). Left out, no weapon is drawn: a debug view, or a test
   * of the world alone.
   */
  player?: PlayerSpritesView;
  /**
   * Fill each visplane with its own flat colour after the walls (our debug
   * view, Lesson 26) instead of their flats.
   */
  visplanes?: boolean;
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
  /** This frame's floors and ceilings. Vanilla's `visplanes`. */
  readonly visplanes: Visplanes;
  /** Works out each floor and ceiling span. Vanilla's `R_MapPlane` and its globals. */
  readonly planeMapper: PlaneMapper;
  /** This frame's things to draw. Vanilla's `vissprites`. */
  readonly vissprites = new VisSprites();
  /** The walls this frame drew, for the masked pass. Vanilla's `drawsegs`. */
  readonly drawsegs: DrawSegs;
  /** Sprites and see-through middle textures, last. Vanilla's `R_DrawMasked`. */
  readonly masked: MaskedPass;

  /**
   * Things' pictures (`initSprites`); null draws no things. Set it again
   * when a new WAD is loaded.
   */
  sprites: Sprites | null = null;

  /** Sector → its index in the level, for wallColor. Rebuilt when the level changes. */
  private sectorNums = new Map<Sector, number>();
  private sectorsOf: readonly Sector[] | null = null;

  /** The column being drawn: vanilla's `dc_*` globals, reused for every column. */
  private readonly dc: ColumnDraw;

  /** Light band × scale → colormap number, for this view's width. */
  readonly lights: LightTables;

  /**
   * The level's sky: a texture number in `textures`, or −1 for none (sky
   * stays black). Set it when a level loads (`skyTextureName`). Vanilla's
   * `skytexture` global, set in `G_DoLoadLevel`.
   */
  skytexture = -1;

  /**
   * Which texture and flat each one draws as now: the tables the playsim's
   * animated pictures rewrite every tic (`Game#pics`), shared with it.
   * Null draws every picture as itself. Set it again when a new WAD is
   * loaded. Vanilla's `texturetranslation` and `flattranslation` globals.
   */
  translation: PicTranslation | null = null;

  /**
   * @param textures the wall textures to draw with; null draws flat debug
   *   colours instead. Set it again when a new WAD is loaded.
   * @param colormaps the WAD's COLORMAP, to light walls with; null draws
   *   them full bright. Set it again when a new WAD is loaded.
   * @param flats the floor and ceiling textures; null leaves floors and
   *   ceilings black. Set it again when a new WAD is loaded.
   */
  constructor(
    readonly tables: ViewTables = initViewTables(),
    public textures: Textures | null = null,
    public colormaps: Colormaps | null = null,
    public flats: Flats | null = null,
  ) {
    this.lights = initLightTables(tables.viewwidth);
    this.solidsegs = new ClipRanges(tables.viewwidth);
    this.clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    this.visplanes = new Visplanes(tables.viewwidth);
    this.planeMapper = new PlaneMapper(tables, this.lights);
    this.drawsegs = new DrawSegs(tables.viewwidth, tables.viewheight);
    this.masked = new MaskedPass(tables.viewwidth);
    this.dc = {
      x: 0,
      yl: 0,
      yh: 0,
      centery: tables.centery,
      iscale: 0,
      texturemid: 0,
      source: IDENTITY_COLORMAP,
      colormap: IDENTITY_COLORMAP,
    };
  }

  /**
   * A renderer for another size of view, with the same WAD's pictures and
   * the same sky. Our `R_ExecuteSetViewSize` (r_main.c), which recalculates
   * the tables in place.
   */
  resized(tables: ViewTables): Renderer {
    const renderer = new Renderer(tables, this.textures, this.colormaps, this.flats);
    renderer.sprites = this.sprites;
    renderer.translation = this.translation;
    renderer.skytexture = this.skytexture;
    return renderer;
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
   *
   * Each sector's things (`sector.thinglist`, kept by the playsim) are
   * drawn with `sprites`; no sprites draws none.
   */
  renderFrame(
    level: Pick<Level, 'nodes' | 'subsectors' | 'segs' | 'sectors'>,
    view: ViewSetup,
    fb: Framebuffer,
    options: FrameOptions = {},
  ): FrameStats {
    const { viewwidth, viewheight } = this.tables;
    const { maxSubsectors = Infinity, extralight = 0, visplanes = false, fixedcolormap = 0, player } = options;
    const stats: FrameStats = {
      subsectors: 0,
      segs: 0,
      walls: 0,
      passes: 0,
      columns: 0,
      uppers: 0,
      lowers: 0,
      full: false,
      visplanes: 0,
      vissprites: 0,
      drawsegs: 0,
      maskedsegs: 0,
    };

    // Vanilla doesn't clear: walls, floors, ceilings and the sky cover every
    // pixel. We may have no textures, flats or sky, so start from black.
    fb.fillRect(0, 0, viewwidth, viewheight, 0);
    this.solidsegs.clear(); // R_ClearClipSegs
    this.clips.clear(); // R_ClearPlanes
    this.visplanes.clear();
    this.planeMapper.startFrame(view); // R_ClearPlanes' basexscale, baseyscale
    this.vissprites.clear(); // R_ClearSprites
    this.drawsegs.clear(); // R_ClearDrawSegs
    const { sprites } = this;
    const spriteFrame: SpriteFrameContext | null =
      sprites ? { tables: this.tables, view, sprites, lights: this.lights, extralight, fixedcolormap } : null;
    // The subsector's floor and ceiling, which its walls mark into.
    const planes: SegPlanes = { visplanes: this.visplanes, floorplane: null, ceilingplane: null };

    const { textures, colormaps, dc } = this;
    // R_SetupFrame: the one colormap for everything, or null to light as usual.
    const fixed = fixedcolormap && colormaps ? colormaps[fixedcolormap]! : null;
    const viewer = { x: view.viewx, y: view.viewy, angle: view.viewangle };
    renderBspNode(
      level,
      viewer,
      (num) => {
        if (stats.subsectors >= maxSubsectors) return;
        // R_Subsector: every seg of the subsector, in order.
        const sub = level.subsectors[num]!;
        stats.subsectors++;
        // Its floor and ceiling planes, if they face the eye (the sky always
        // counts: it's drawn wherever there's room for it).
        const sector = sub.sector;
        planes.floorplane =
          sector.floorheight < view.viewz ? this.visplanes.findPlane(sector.floorheight, sector.floorpic, sector.lightlevel) : null;
        planes.ceilingplane =
          sector.ceilingheight > view.viewz || sector.ceilingpic === SKYFLATNAME
            ? this.visplanes.findPlane(sector.ceilingheight, sector.ceilingpic, sector.lightlevel)
            : null;
        // R_AddSprites: the sector's things, the first time the walk gets here.
        if (spriteFrame) addSprites(this.vissprites, spriteFrame, sector, sectorThings(sector));
        for (let i = sub.firstline; i < sub.firstline + sub.numlines; i++) {
          stats.segs++;
          const seg = level.segs[i]!;
          const span = addLine(this.tables, view, seg);
          if (!span) continue;
          const kind = classifyLine(seg);
          if (kind === 'skip') continue;

          // Without textures, every piece in the front sector's colour.
          const color = textures ? 0 : wallColor(this.sectorNum(level.sectors, seg.frontsector), i);
          // The light row for this wall, once: its sector's band, the
          // muzzle flash and fake contrast.
          const walllights = wallLights(this.lights, seg.frontsector.lightlevel, seg, extralight);
          let open = false;
          // Each open gap is one R_StoreWallRange call, as in vanilla.
          const store = (start: number, stop: number) => {
            open = true;
            // VANILLA QUIRK: out of drawsegs, R_StoreWallRange returns at
            // once. The columns still count as solid: a gap nothing fills.
            if (this.drawsegs.full) return;
            storeWallRange(this.tables, view, seg, span.angle1, start, stop, textures ?? UNTEXTURED, this.clips, (x, yl, yh, part, tex) => {
              if (textures) {
                // R_RenderSegLoop's hand-off to colfunc: dc_source is
                // R_GetColumn(texture, texturecolumn).
                dc.x = x;
                dc.yl = yl;
                dc.yh = yh;
                dc.iscale = tex.iscale;
                dc.texturemid = tex.texturemid;
                dc.source = textures.getTextureColumn(tex.texture, tex.texturecolumn);
                // Nearer is brighter: the column's scale picks from the row.
                if (fixed) dc.colormap = fixed;
                else if (colormaps) dc.colormap = colormaps[columnColormap(walllights, tex.scale)]!;
                drawColumn(fb, dc);
              } else {
                fb.fillRect(x, yl, 1, yh - yl + 1, color);
              }
              if (part === 'top') stats.uppers++;
              else if (part === 'bottom') stats.lowers++;
            }, planes, this.drawsegs, this.translation);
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
    stats.visplanes = this.visplanes.count;
    // R_DrawPlanes: the floors and ceilings, now the walls have shaped them.
    if (visplanes) drawVisplanes(fb, this.visplanes);
    else {
      const sky: Sky | null = textures && this.skytexture >= 0 ? { textures, texture: this.skytexture } : null;
      this.planeMapper.colormaps = colormaps;
      this.planeMapper.fixedcolormap = fixed;
      drawPlanes(fb, this.visplanes, this.planeMapper, this.flats, view, extralight, sky, this.translation);
    }
    // R_DrawMasked: the things, far to near, each clipped to the walls in
    // front of it, and the see-through middle textures among them.
    stats.vissprites = this.vissprites.list.length;
    stats.drawsegs = this.drawsegs.list.length;
    stats.maskedsegs = this.drawsegs.list.filter((ds) => ds.maskedtexturecol).length;
    this.masked.drawMasked(
      { fb, tables: this.tables, view, drawsegs: this.drawsegs, textures, colormaps, fixedcolormap: fixed, lights: this.lights, extralight, translation: this.translation },
      sprites,
      this.vissprites.list,
    );
    // R_DrawPlayerSprites: the weapon, over all of it.
    if (sprites && player) {
      const { lights, masked } = this;
      drawPlayerSprites({ fb, tables: this.tables, sprites, lights, colormaps, extralight, fixedcolormap: fixed, fuzz: masked.fuzz }, player);
    }
    return stats;
  }
}
