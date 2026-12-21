import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { loadLevel } from '../map/Level';
import { ANG45, ANG90, ANG180 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { placePlayer, VIEWHEIGHT } from '../sim/player';
import { playerStart, type Spot } from '../../../test/helpers/spawnThings';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { pointInSubsector } from './bsp';
import { Framebuffer } from './Framebuffer';
import { loadFlats } from './flats';
import { loadColormap, loadPlaypal } from './palette';
import { MAXVISPLANES, PLANE_EMPTY } from './planes';
import { SKYFLATNAME, skyColumn, SKYTEXTUREMID, skyTextureNum } from './sky';
import { Renderer } from './Renderer';
import { loadTextures } from './textures';
import { MAXDRAWSEGS, MAXSHORT } from './drawsegs';
import { initSprites, MAXVISSPRITES } from './sprites';
import { setupFrame } from './view';
import { sprnames } from '../sim/info';
import { sk_medium } from '../game/skill';
import type { Level } from '../map/Level';
import { MTF_EASY, MTF_HARD, MTF_NORMAL } from '../map/loadThings';
import { Random } from '../math/random';
import { newWorld, spawnMapThings, type World } from '../sim/spawn';

describeIfWad('freedoom2.wad', 'Renderer occlusion on freedoom2.wad', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const renderer = new Renderer();

  it('MAP01 start: the screen fills after 56 of 698 subsectors, every column claimed once', () => {
    // Lesson 19, without occlusion: 518 subsectors, 1716 segs, 6013 columns.
    // Lesson 20: 94 subsectors, 366 segs, 34 walls, 96 passes. Now a closed
    // door in view is solid and hides what's behind it (38 subsectors fewer),
    // and the openings draw 501 columns of uppers and 138 of lowers.
    const level = loadLevel(wad, 'MAP01');
    const start = playerStart(level);
    const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);
    const stats = renderer.renderFrame(level, view, new Framebuffer());
    expect(stats).toEqual({ subsectors: 56, segs: 205, walls: 25, passes: 61, columns: 320, uppers: 501, lowers: 138, full: true, visplanes: 44, vissprites: 0, drawsegs: 86, maskedsegs: 0 });
  });

  it('on every map, from the start at 8 facings: the screen fills, with no column painted twice', () => {
    for (const map of listMaps(wad)) {
      const level = loadLevel(wad, map);
      const start = playerStart(level);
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
      const start = playerStart(level);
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
      const start = playerStart(level);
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
        const start = playerStart(level);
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
      const start = playerStart(level);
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
    const start = playerStart(level);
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
        const s = playerStart(lvl);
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

  describe('the sky (Lesson 28)', () => {
    const textures = loadTextures(wad);
    const colormaps = loadColormap(wad.getLump('COLORMAP'));
    const flats = loadFlats(wad);
    const level = loadLevel(wad, 'MAP01');
    // The start faces no sky. A courtyard by the stairs, facing north-east: about a sixth of the view is sky.
    const spot = { x: 840 * FRACUNIT, y: -840 * FRACUNIT, angle: ANG45 };
    const viewz = pointInSubsector(level, spot.x, spot.y).sector.floorheight + VIEWHEIGHT;
    const noSky = new Renderer(undefined, textures, colormaps, flats);
    const withSky = new Renderer(undefined, textures, colormaps, flats);
    withSky.skytexture = skyTextureNum(textures, 'MAP01');

    /** Which pixels of the view the renderer's last frame gave the sky plane. */
    function skyPixels(renderer: Renderer): number[] {
      const out: number[] = [];
      for (const pl of renderer.visplanes.planes()) {
        if (pl.picnum !== SKYFLATNAME) continue;
        for (let x = pl.minx; x <= pl.maxx; x++) {
          if (pl.top[x] === PLANE_EMPTY) continue;
          for (let y = pl.top[x]!; y <= pl.bottom[x]!; y++) out.push(y * 320 + x);
        }
      }
      return out;
    }

    it('MAP01 has SKY1; the sky fills exactly the pixels Lesson 27 left black for it; pinned by hash', () => {
      expect(withSky.skytexture).toBe(textures.numForName('SKY1'));
      const view = setupFrame(spot, viewz);
      const before = new Framebuffer();
      noSky.renderFrame(level, view, before);
      const fb = new Framebuffer();
      withSky.renderFrame(level, view, fb);
      const sky = skyPixels(withSky);
      expect(sky.length).toBeGreaterThan(8000);
      const isSky = new Set(sky);
      const { centery, xtoviewangle } = withSky.tables;
      for (let i = 0; i < 320 * withSky.tables.viewheight; i++) {
        if (!isSky.has(i)) {
          expect(fb.pixels[i]).toBe(before.pixels[i]);
          continue;
        }
        // Sky column by angle, sky row 100 at eye level, colormap 0.
        const x = i % 320;
        const y = (i - x) / 320;
        const column = textures.getTextureColumn(withSky.skytexture, skyColumn(view.viewangle, xtoviewangle[x]!));
        expect(fb.pixels[i]).toBe(colormaps[0]![column[((SKYTEXTUREMID >> 16) + y - centery) & 127]!]);
      }
      expect(fb.hash()).toBe(3168007284); // docs/lessons/img/28-sky-courtyard.png
    });

    it('MAP01: the sky turns with the view, but stepping forward leaves it where it was', () => {
      const frame = (x: number, y: number, angle: number) => {
        const fb = new Framebuffer();
        withSky.renderFrame(level, setupFrame({ x, y, angle }, viewz), fb);
        return { fb, sky: new Set(skyPixels(withSky)) };
      };
      const here = frame(spot.x, spot.y, spot.angle);
      // 34 units further along the facing (north-east).
      const on = frame(spot.x + 24 * FRACUNIT, spot.y + 24 * FRACUNIT, spot.angle);
      let shared = 0;
      for (const i of here.sky) {
        if (!on.sky.has(i)) continue;
        expect(on.fb.pixels[i]).toBe(here.fb.pixels[i]);
        shared++;
      }
      expect(shared).toBeGreaterThan(5000);
      const turned = frame(spot.x, spot.y, ANG90);
      let changed = 0;
      for (const i of here.sky) if (turned.sky.has(i) && turned.fb.pixels[i] !== here.fb.pixels[i]) changed++;
      expect(changed).toBeGreaterThan(0);
    });

    it('on every map, from the start at 8 facings: every pixel of the sky plane is drawn from the map\'s sky', () => {
      // As in Lesson 27: stand-in colormaps that turn 0 into 1, so any black
      // left is a gap. (Only the sky's pixels: with real wall textures a few
      // wall pixels stay 0 where a short texture is stretched past its
      // bottom, Lesson 24's stand-in for vanilla's tutti-frutti.)
      const noBlack = Array.from({ length: 34 }, () => Uint8Array.from({ length: 256 }, (_, c) => c || 1));
      const renderer = new Renderer(undefined, textures, noBlack, flats);
      let total = 0;
      for (const map of listMaps(wad)) {
        renderer.skytexture = skyTextureNum(textures, map);
        expect([map, renderer.skytexture]).not.toEqual([map, -1]);
        const lvl = loadLevel(wad, map);
        const s = playerStart(lvl);
        const z = pointInSubsector(lvl, s.x, s.y).sector.floorheight + VIEWHEIGHT;
        for (let turn = 0; turn < 8; turn++) {
          const fb = new Framebuffer();
          renderer.renderFrame(lvl, setupFrame({ ...s, angle: (turn * ANG45) >>> 0 }, z), fb);
          const sky = skyPixels(renderer);
          total += sky.length;
          const gaps = sky.filter((i) => fb.pixels[i] === 0).length;
          expect([map, turn, gaps]).toEqual([map, turn, 0]);
        }
      }
      expect(total).toBeGreaterThan(100000); // plenty of sky seen across the 256 views
    });
  });
});

/**
 * Every map thing, whatever its skill and multiplayer bits, spawned into
 * `level`'s sector lists: what Lessons 30–31 drew (their pins were taken
 * before skill filtering). Changes `level.things`, so use a fresh level.
 */
function spawnEverything(level: Level, at?: Spot): Level {
  for (const mt of level.things) mt.options |= MTF_EASY | MTF_NORMAL | MTF_HARD;
  return spawnInto(newWorld(level, sk_medium, new Random(), true), at);
}

/** The map things for Hurt me plenty, single player: what the shell shows by default. */
function spawnSkill3(level: Level, at?: Spot): Level {
  return spawnInto(newWorld(level, sk_medium, new Random()), at);
}

/**
 * Spawns the world's things, and stands the player's body (Lesson 35b) at
 * the camera, `at`, as the game would: there the renderer drops it.
 */
function spawnInto(world: World, at?: Spot): Level {
  spawnMapThings(world);
  if (at) placePlayer(world.level, world.players[0]!, at.x, at.y, at.angle);
  return world.level;
}

describeIfWad('freedoom2.wad', 'Renderer sprites on freedoom2.wad', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const textures = loadTextures(wad);
  const colormaps = loadColormap(wad.getLump('COLORMAP'));
  const renderer = new Renderer(undefined, textures, colormaps, loadFlats(wad));
  renderer.sprites = initSprites(wad, sprnames);

  it('MAP01 start: 17 things projected; the walls in front hide 13 of them completely, the other 4 show', () => {
    const bare = loadLevel(wad, 'MAP01');
    const level = spawnEverything(loadLevel(wad, 'MAP01'));
    const start = playerStart(level);
    const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);
    const without = new Framebuffer();
    renderer.renderFrame(bare, view, without);
    const fb = new Framebuffer();
    const stats = renderer.renderFrame(level, view, fb);
    expect(stats.vissprites).toBe(17);
    // Lesson 30 drew all 17 over the scene. Most are soldiers and bonuses in
    // rooms the walk reached through an opening, behind the wall beside it.
    let shown = 0;
    for (const vis of renderer.vissprites.list) {
      let changed = 0;
      for (let x = vis.x1; x <= vis.x2; x++) for (let y = 0; y < 168; y++) if (fb.getPixel(x, y) !== without.getPixel(x, y)) changed++;
      if (changed) shown++;
    }
    expect(shown).toBe(4);
  });

  it('on every map, from the start at 8 facings: things and masked walls draw without an error, each masked column once', () => {
    let most = 0;
    let mostDrawsegs = 0;
    let masked = 0;
    for (const map of listMaps(wad)) {
      renderer.skytexture = skyTextureNum(textures, map);
      const level = spawnEverything(loadLevel(wad, map));
      const s = playerStart(level);
      const z = pointInSubsector(level, s.x, s.y).sector.floorheight + VIEWHEIGHT;
      for (let turn = 0; turn < 8; turn++) {
        const stats = renderer.renderFrame(level, setupFrame({ ...s, angle: (turn * ANG45) >>> 0 }, z), new Framebuffer());
        most = Math.max(most, stats.vissprites);
        mostDrawsegs = Math.max(mostDrawsegs, stats.drawsegs);
        masked += stats.maskedsegs;
        // Every masked column was drawn by the end of the pass, behind a sprite or in the final sweep.
        for (const ds of renderer.drawsegs.list) {
          if (ds.maskedtexturecol) for (let x = ds.x1; x <= ds.x2; x++) expect(ds.maskedtexturecol[x]).toBe(MAXSHORT);
        }
      }
    }
    // MAP30's start, turned 45°, projects 130: the cap drops 2. (With every
    // skill's things spawned, as Lesson 30 had them.)
    expect(most).toBe(MAXVISSPRITES);
    // No start view comes near vanilla's 256 drawsegs (the busiest uses
    // 164), and 87 masked drawsegs are seen across the 256 views.
    expect(mostDrawsegs).toBe(164);
    expect(mostDrawsegs).toBeLessThan(MAXDRAWSEGS);
    expect(masked).toBe(87);
  });

  /** MAP01 from (x, y) map units facing `angle`, with its things (`spawn`) and sky. */
  function map01(x: number, y: number, angle: number, spawn = spawnEverything) {
    const player = { x: x * FRACUNIT, y: y * FRACUNIT, angle };
    const level = spawn(loadLevel(wad, 'MAP01'), player);
    renderer.skytexture = skyTextureNum(textures, 'MAP01');
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    const stats = renderer.renderFrame(level, view, fb);
    return { fb, stats };
  }

  it('MAP01 by the barrels (780, 60): the soldier behind the pillar is gone, those behind the barrier cut at the waist; pinned', () => {
    const { fb, stats } = map01(780, 60, 0);
    expect([stats.vissprites, stats.drawsegs]).toEqual([29, 113]);
    expect(fb.hash()).toBe(3543659972); // docs/lessons/img/31-sprites-barrels.png
  });

  it('Lesson 35a: at Hurt me plenty, by the barrels, the things for the other skills are gone', () => {
    const everything = map01(780, 60, 0).stats.vissprites;
    const { stats } = map01(780, 60, 0, spawnSkill3);
    expect([everything, stats.vissprites]).toEqual([29, 23]);
  });

  it('MAP01 facing the railing (1088, 800, north): 3 see-through drawsegs, drawn among the sprites; pinned', () => {
    const { fb, stats } = map01(1088, 800, ANG90);
    expect([stats.vissprites, stats.maskedsegs]).toEqual([31, 3]);
    expect(fb.hash()).toBe(587582939); // docs/lessons/img/31-masked-railing.png
  });
});
