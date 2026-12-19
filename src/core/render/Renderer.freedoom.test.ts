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
import { loadColormap, loadPlaypal } from './palette';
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
    expect(stats).toEqual({ subsectors: 56, segs: 205, walls: 25, passes: 61, columns: 320, uppers: 501, lowers: 138, full: true });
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
});
