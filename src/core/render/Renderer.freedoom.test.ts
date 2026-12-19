import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { loadLevel } from '../map/Level';
import { ANG45, ANG90, ANG180 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { spawnPlayer, VIEWHEIGHT } from '../sim/player';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { pointInSubsector } from './bsp';
import { Framebuffer } from './Framebuffer';
import { loadFlats } from './flats';
import { loadColormap, loadPlaypal } from './palette';
import { MAXVISPLANES, PLANE_EMPTY, SKYFLATNAME } from './planes';
import { Renderer } from './Renderer';
import { loadTextures } from './textures';
import { setupFrame } from './view';

describeIfWad('freedoom2.wad', 'Renderer occlusion on freedoom2.wad', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const renderer = new Renderer();

  it('MAP01 start: the screen fills after 56 of 698 subsectors, every column claimed once', () => {
    // Lesson 19, without occlusion: 518 subsectors, 1716 segs, 6013 columns.
    // Lesson 20: 94 subsectors, 366 segs, 34 walls, 96 passes. Now a closed
    // door in view is solid and hides what's behind it (38 subsectors fewer),
    // and the openings draw 501 columns of uppers and 138 of lowers.
    const level = loadLevel(wad, 'MAP01');
    const start = spawnPlayer(level);
    const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);
    const stats = renderer.renderFrame(level, view, new Framebuffer());
    expect(stats).toEqual({ subsectors: 56, segs: 205, walls: 25, passes: 61, columns: 320, uppers: 501, lowers: 138, full: true, visplanes: 44 });
  });

  it('on every map, from the start at 8 facings: the screen fills, with no column painted twice', () => {
    for (const map of listMaps(wad)) {
      const level = loadLevel(wad, map);
      const start = spawnPlayer(level);
      const viewz = pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT;
      for (let turn = 0; turn < 8; turn++) {
        const view = setupFrame({ ...start, angle: (turn * ANG45) >>> 0 }, viewz);
        const { columns, full } = renderer.renderFrame(level, view, new Framebuffer());
        // Inside a closed map there's always a solid wall in every direction.
        expect([map, turn, columns, full]).toEqual([map, turn, 320, true]);
      }
    }
  });

  describe('with textures (Lesson 24)', () => {
    const textures = loadTextures(wad);
    const textured = new Renderer(undefined, textures);

    it('every texture any sidedef names, on every map, exists (vanilla quits at load if not)', () => {
      const missing = new Set<string>();
      for (const map of listMaps(wad)) {
        for (const side of loadLevel(wad, map).sides) {
          for (const name of [side.toptexture, side.midtexture, side.bottomtexture]) {
            if (textures.checkNumForName(name) < 0) missing.add(`${map}:${name}`);
          }
        }
      }
      expect([...missing]).toEqual([]);
    });

    it('MAP01 start: the same walls as untextured, now textured; the frame is pinned by hash', () => {
      const level = loadLevel(wad, 'MAP01');
      const start = spawnPlayer(level);
      const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);
      const flatStats = renderer.renderFrame(level, view, new Framebuffer());
      const fb = new Framebuffer();
      expect(textured.renderFrame(level, view, fb)).toEqual(flatStats);
      expect(fb.hash()).toBe(2667222696); // docs/lessons/img/24-textured-start.png
    });
  });

  describe('with lighting (Lesson 25)', () => {
    const textures = loadTextures(wad);
    const fullBright = new Renderer(undefined, textures);
    const lit = new Renderer(undefined, textures, loadColormap(wad.getLump('COLORMAP')));
    const level = loadLevel(wad, 'MAP01');
    /** Renders from (x, y) facing `angle`, eyes 41 above the floor there. */
    function frame(renderer: Renderer, x: number, y: number, angle: number): Framebuffer {
      const view = setupFrame({ x: x * FRACUNIT, y: y * FRACUNIT, angle }, pointInSubsector(level, x * FRACUNIT, y * FRACUNIT).sector.floorheight + VIEWHEIGHT);
      const fb = new Framebuffer();
      renderer.renderFrame(level, view, fb);
      return fb;
    }
    const palette = loadPlaypal(wad.getLump('PLAYPAL'))[0]!;
    /** How bright palette index c looks (Rec. 601 luma, 0..255). */
    const luma = (c: number) => 0.299 * palette[c * 3]! + 0.587 * palette[c * 3 + 1]! + 0.114 * palette[c * 3 + 2]!;
    /** The view's brightness lit, as a share of its brightness full bright. */
    function brightnessLeft(x: number, y: number, angle: number): number {
      const [a, b] = [frame(fullBright, x, y, angle), frame(lit, x, y, angle)];
      let before = 0;
      let after = 0;
      for (let i = 0; i < 320 * lit.tables.viewheight; i++) {
        before += luma(a.pixels[i]!);
        after += luma(b.pixels[i]!);
      }
      return after / before;
    }

    it('MAP01 start (light 144): lit, the same walls are drawn; the frame is pinned by hash', () => {
      const start = spawnPlayer(level);
      const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);
      const fb = new Framebuffer();
      expect(lit.renderFrame(level, view, fb)).toEqual(fullBright.renderFrame(level, view, new Framebuffer()));
      expect(fb.hash()).toBe(3000170874); // docs/lessons/img/25-lighting-start.png
    });

    it('a light-255 room keeps most of its brightness; a light-112 room loses most of it', () => {
      const bright = brightnessLeft(1000, -192, 0); // sector 38
      const dark = brightnessLeft(16, -32, (ANG180 + ANG90) >>> 0); // sector 8
      // 0.72 and 0.23: the 255 room still looks out on dimmer rooms, and its
      // own east–west walls are a band down (fake contrast).
      expect(bright).toBeGreaterThan(0.65);
      expect(dark).toBeLessThan(0.35);
      expect(bright).toBeGreaterThan(2 * dark);
    });
  });
  describe('visplanes (Lesson 26)', () => {
    it('on every map, from the start at 8 facings: walls and planes cover every pixel, within vanilla\'s 128', () => {
      // Without textures neither wall nor plane colours are ever 0, so any
      // black pixel left is a gap. The busiest of these views uses 74.
      for (const map of listMaps(wad)) {
        const level = loadLevel(wad, map);
        const start = spawnPlayer(level);
        const viewz = pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT;
        for (let turn = 0; turn < 8; turn++) {
          const fb = new Framebuffer();
          const { visplanes } = renderer.renderFrame(level, setupFrame({ ...start, angle: (turn * ANG45) >>> 0 }, viewz), fb, { visplanes: true });
          const gaps = fb.pixels.subarray(0, 320 * renderer.tables.viewheight).filter((c) => c === 0).length;
          expect([map, turn, gaps, visplanes <= MAXVISPLANES]).toEqual([map, turn, 0, true]);
        }
      }
    });

    it('MAP01 start: 44 planes; the debug fill changes only the black, and is pinned by hash', () => {
      const level = loadLevel(wad, 'MAP01');
      const start = spawnPlayer(level);
      const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);
      const plain = new Framebuffer();
      renderer.renderFrame(level, view, plain);
      const filled = new Framebuffer();
      expect(renderer.renderFrame(level, view, filled, { visplanes: true }).visplanes).toBe(44);
      for (let i = 0; i < 320 * renderer.tables.viewheight; i++) {
        if (plain.pixels[i] !== 0) expect(filled.pixels[i]).toBe(plain.pixels[i]);
      }
      expect(filled.hash()).toBe(3738436757); // untextured; docs/lessons/img/26-visplanes-start.png is textured
    });
  });
  describe('flats (Lesson 27)', () => {
    const textures = loadTextures(wad);
    const colormaps = loadColormap(wad.getLump('COLORMAP'));
    const wallsOnly = new Renderer(undefined, textures, colormaps);
    const full = new Renderer(undefined, textures, colormaps, loadFlats(wad));
    const level = loadLevel(wad, 'MAP01');
    const start = spawnPlayer(level);
    const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);

    /** Which pixels of the view the sky plane covers (left black until Lesson 28). */
    function skyMask(renderer: Renderer): Uint8Array {
      const mask = new Uint8Array(320 * renderer.tables.viewheight);
      for (const pl of renderer.visplanes.planes()) {
        if (pl.picnum !== SKYFLATNAME) continue;
        for (let x = pl.minx; x <= pl.maxx; x++) {
          if (pl.top[x] === PLANE_EMPTY) continue;
          for (let y = pl.top[x]!; y <= pl.bottom[x]!; y++) mask[y * 320 + x] = 1;
        }
      }
      return mask;
    }

    it('MAP01 start: the walls are untouched, floors and ceilings fill the rest but the sky; pinned by hash', () => {
      const walls = new Framebuffer();
      const stats = wallsOnly.renderFrame(level, view, walls);
      const fb = new Framebuffer();
      expect(full.renderFrame(level, view, fb)).toEqual(stats);
      const sky = skyMask(full);
      let filled = 0;
      for (let i = 0; i < 320 * full.tables.viewheight; i++) {
        if (walls.pixels[i] !== 0) expect(fb.pixels[i]).toBe(walls.pixels[i]);
        else if (sky[i]) expect(fb.pixels[i]).toBe(0);
        else if (fb.pixels[i] !== 0) filled++;
      }
      expect(filled).toBeGreaterThan(15000); // about a third of the view is floor and ceiling
      expect(fb.hash()).toBe(3552251423); // docs/lessons/img/27-flats-start.png
    });

    it('on every map, from the start at 8 facings: every pixel but the sky is drawn', () => {
      // Some flats have black (index 0) texels of their own, so draw through
      // stand-in colormaps that turn 0 into 1. Untextured walls are never 0
      // either: any black left outside the sky is a gap.
      const noBlack = Array.from({ length: 34 }, () => Uint8Array.from({ length: 256 }, (_, c) => c || 1));
      const renderer = new Renderer(undefined, null, noBlack, loadFlats(wad));
      for (const map of listMaps(wad)) {
        const lvl = loadLevel(wad, map);
        const s = spawnPlayer(lvl);
        const viewz = pointInSubsector(lvl, s.x, s.y).sector.floorheight + VIEWHEIGHT;
        for (let turn = 0; turn < 8; turn++) {
          const fb = new Framebuffer();
          renderer.renderFrame(lvl, setupFrame({ ...s, angle: (turn * ANG45) >>> 0 }, viewz), fb);
          const sky = skyMask(renderer);
          let gaps = 0;
          for (let i = 0; i < 320 * renderer.tables.viewheight; i++) if (fb.pixels[i] === 0 && !sky[i]) gaps++;
          expect([map, turn, gaps]).toEqual([map, turn, 0]);
        }
      }
    });
  });
});
