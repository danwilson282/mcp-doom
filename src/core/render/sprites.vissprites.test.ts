import { describe, expect, it } from '@jest/globals';
import { MF_SHADOW } from '../sim/mobjFlags';
import { patchLump } from '../../../test/helpers/patchBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { ANG45, ANG180 } from '../math/angle';
import { FixedDiv, FRACUNIT } from '../math/fixed';
import { infoForDoomednum, sprnames, stateNum } from '../sim/info';
import { Mobj } from '../sim/Mobj';
import { setMobjState } from '../sim/mobjState';
import { Wad } from '../wad/Wad';
import { IDENTITY_COLORMAP } from './drawColumn';
import { Framebuffer } from './Framebuffer';
import { initLightTables } from './lighting';
import {
  addSprites,
  drawVisSprite,
  FF_FULLBRIGHT,
  initSprites,
  MAXVISSPRITES,
  MINZ,
  projectSprite,
  sortVisSprites,
  type SpriteThing,
  type VisSprite,
  VisSprites,
} from './sprites';
import { initViewTables, setupFrame } from './view';

const tables = initViewTables(); // 320 × 168: centerx 160, projection 160
const F = FRACUNIT;

/**
 * Sprite 0 ('POST'): a 32-wide picture 50 tall, hot spot in the middle of
 * its bottom edge, the same from every side (frame A). Sprite 1 ('SIDE'):
 * frame A seen from 8 directions; the front (lump 1) is 10 wide, the
 * mirrored pair 2/8 (lump 2) is 20 wide with its hot spot 4 from the left.
 */
const wad = Wad.fromBuffer(
  buildWad([
    { name: 'S_START' },
    { name: 'POSTA0', data: patchLump({ width: 32, height: 50, leftoffset: 16, topoffset: 50, columns: [] }) },
    { name: 'SIDEA1', data: patchLump({ width: 10, height: 10, leftoffset: 5, topoffset: 10, columns: [] }) },
    { name: 'SIDEA2A8', data: patchLump({ width: 20, height: 10, leftoffset: 4, topoffset: 10, columns: [] }) },
    ...['A3A7', 'A4A6', 'A5'].map((r) => ({ name: `SIDE${r}`, data: patchLump({ width: 10, height: 10, columns: [] }) })),
    { name: 'S_END' },
  ]),
);
const sprites = initSprites(wad, ['POST', 'SIDE']);
/** A light row in which colormap = scale step, so tests can read the step back. */
const steps = Uint8Array.from({ length: 48 }, (_, i) => i);

/** The viewer at the origin, eyes 41 up, facing east. */
const east = setupFrame({ x: 0, y: 0, angle: 0 }, 41 * F);
const thing = (x: number, y: number, more: Partial<SpriteThing> = {}): SpriteThing => ({
  x: x * F,
  y: y * F,
  z: 0,
  angle: 0,
  sprite: 0,
  frame: 0,
  flags: 0,
  ...more,
});
const project = (t: SpriteThing, view = east) => projectSprite(tables, view, sprites, t, steps);

describe('projectSprite: a thing to screen columns and a scale (R_ProjectSprite)', () => {
  it('128 units straight ahead: scale 160/128 = 1.25, so 32 wide is 40 columns, centred', () => {
    const vis = project(thing(128, 0))!;
    // finecosine[0] is 65535, not 1.0 (the tables sample half a step off 0),
    // so tz is 128 − 1/512 and the scale one 65536th over 1.25.
    expect(east.viewcos).toBe(65535);
    expect(vis.scale).toBe(FixedDiv(160 * F, 128 * F - 128));
    expect(vis.scale).toBe(81921);
    // And finesine[0] is 25, so the thing sits 3200/65536 of a unit right of centre.
    expect([vis.x1, vis.x2]).toEqual([140, 179]);
    expect(vis.xiscale).toBe(FixedDiv(F, vis.scale)); // 0.8 texture columns per screen column
    expect(vis.startfrac).toBe(0);
    expect(vis.patch).toBe(0);
  });

  it('twice as far is half as big', () => {
    const vis = project(thing(256, 0))!;
    expect(vis.scale).toBe(40960); // 0.625 (the 1/256 short of 256 rounds away)
    expect([vis.x1, vis.x2]).toEqual([150, 169]); // 20 columns
  });

  it("off to the left lands left of centre: the thing's position, not its picture, is what's projected", () => {
    const vis = project(thing(128, 64))!; // 64 units left at 1.25 = 80 columns left
    expect([vis.x1, vis.x2]).toEqual([60, 99]);
  });

  it("texturemid: the picture's top (z + topoffset) relative to the eye", () => {
    expect(project(thing(128, 0))!.texturemid).toBe((50 - 41) * F);
    expect(project(thing(128, 0, { z: 24 * F }))!.texturemid).toBe((24 + 50 - 41) * F);
    expect(project(thing(128, 0, { z: 24 * F }))!.gzt).toBe((24 + 50) * F);
  });

  it(`skips anything less than MINZ (4 units) in front of the eye: behind you, or you yourself`, () => {
    expect(MINZ).toBe(4 * F);
    expect(project(thing(-128, 0))).toBeNull(); // behind
    expect(project(thing(0, 0))).toBeNull(); // where you stand: your own body
    expect(project(thing(4, 0))).toBeNull(); // 4 × 65535/65536: just under MINZ
    expect(project(thing(5, 0))).not.toBeNull();
  });

  it('skips a thing more than 4 times as far to the side as ahead (76° off), without working out its columns', () => {
    expect(project(thing(10, 41))).toBeNull();
    expect(project(thing(10, -41))).toBeNull();
  });

  it('VANILLA QUIRK: past 8192 units ahead, tz << 2 overflows and every thing is skipped', () => {
    expect(project(thing(8192, 0))).not.toBeNull(); // tz = 8192 × 65535/65536: just under 2^29
    expect(project(thing(8193, 0))).toBeNull(); // straight ahead, but tz × 4 passes 2^31 and wraps negative
  });

  it('skips a thing whose columns are all off screen, and clips one that is partly off', () => {
    expect(project(thing(64, 127))).toBeNull(); // x2 < 0: off the left
    expect(project(thing(64, -127))).toBeNull(); // x1 > viewwidth: off the right
    // 64 ahead, 75 left: scale 2.499, so the left edge is 160 − (75 + 16) × 2.499 = −67.4 → −68.
    const vis = project(thing(64, 75))!;
    expect(vis.x1).toBe(0);
    expect(vis.x2).toBe(11); // the right edge: 160 − (75 − 16) × 2.499 = 12.6 → 12, minus 1
    // The 68 columns cut off the left are skipped in the picture too.
    expect(vis.startfrac).toBe(vis.xiscale * 68);
  });

  it('picks the rotation by where the viewer stands, and a flipped picture runs right to left', () => {
    // Facing west, towards the viewer: its front, lump 1.
    expect(project(thing(128, 0, { sprite: 1, angle: ANG180 }))!.patch).toBe(1);
    // Facing south-west: the viewer is 45° round to its right, rotation 8 = lump 2 flipped.
    const vis = project(thing(128, 0, { sprite: 1, angle: (ANG180 + ANG45) >>> 0 }))!;
    expect(vis.patch).toBe(2);
    expect(vis.xiscale).toBe(-FixedDiv(F, vis.scale));
    expect(vis.startfrac).toBe(20 * F - 1); // starts at the picture's last column
    // VANILLA QUIRK: the flipped picture keeps its unflipped left offset: its
    // left edge is 4 × 1.25 = 5 columns left of centre, not (20 − 4) × 1.25 = 20.
    expect([vis.x1, vis.x2]).toEqual([155, 179]);
  });

  it('lighting: the light row indexed by scale (step = scale >> 12, at most 47); full-bright frames use colormap 0', () => {
    expect(project(thing(128, 0))!.colormap).toBe(81920 >> 12); // 20
    expect(project(thing(8, 0))!.colormap).toBe(47); // very near: the last step
    expect(project(thing(128, 0, { frame: FF_FULLBRIGHT }))!.colormap).toBe(0);
    const rows = initLightTables().scalelight;
    expect(projectSprite(tables, east, sprites, thing(128, 0), rows[0]!)!.colormap).toBe(rows[0]![20]);
  });

  it('a fixed colormap (light amplification, invulnerability) wins over the light row and full bright', () => {
    expect(projectSprite(tables, east, sprites, thing(128, 0), steps, 1)!.colormap).toBe(1);
    expect(projectSprite(tables, east, sprites, thing(128, 0, { frame: FF_FULLBRIGHT }), steps, 32)!.colormap).toBe(32);
  });

  it('MF_SHADOW wins over everything: colormap null, drawn as fuzz', () => {
    expect(project(thing(128, 0, { flags: MF_SHADOW }))!.colormap).toBeNull();
    expect(projectSprite(tables, east, sprites, thing(128, 0, { flags: MF_SHADOW, frame: FF_FULLBRIGHT }), steps, 32)!.colormap).toBeNull();
  });
});

describe("a mobj's picture comes from its state, full-bright bit and all", () => {
  // Just the two pictures a barrel needs, under the real sprite numbers.
  const barrelSprites = initSprites(
    Wad.fromBuffer(
      buildWad([
        { name: 'S_START' },
        ...['BAR1A0', 'BAR1B0', 'BEXPA0'].map((name) => ({ name, data: patchLump({ width: 16, height: 32, leftoffset: 8, topoffset: 32, columns: [] }) })),
        { name: 'S_END' },
      ]),
    ),
    sprnames,
  );

  it('a barrel is lit by its distance; once it explodes (S_BEXP, BEXP A | FF_FULLBRIGHT) it is drawn unlit', () => {
    const barrel = new Mobj(infoForDoomednum(2035)!);
    barrel.x = 128 * F;
    const colormap = () => projectSprite(tables, east, barrelSprites, barrel, steps)!.colormap;
    expect([barrel.frame & FF_FULLBRIGHT, colormap()]).toEqual([0, 20]);
    setMobjState(barrel, stateNum('S_BEXP'));
    expect([barrel.frame & FF_FULLBRIGHT, colormap()]).toEqual([FF_FULLBRIGHT, 0]);
  });
});

describe('VisSprites and addSprites: each sector\'s things, once per frame (R_AddSprites)', () => {
  const lights = initLightTables();
  const ctx = { tables, view: east, sprites, lights, extralight: 0 };
  const sector = (lightlevel: number) => ({ lightlevel });

  it("projects each of the sector's things, lit by the sector's band", () => {
    const vs = new VisSprites();
    const bright = sector(255);
    addSprites(vs, ctx, bright, [thing(128, 0), thing(256, 0), thing(-64, 0)]); // the last is behind
    expect(vs.list.map((v) => v.scale)).toEqual([81921, 40960]);
    expect(vs.list[0]!.colormap).toBe(lights.scalelight[15]![20]);
    const dim = sector(100); // band 6
    addSprites(vs, ctx, dim, [thing(128, 0)]);
    expect(vs.list[2]!.colormap).toBe(lights.scalelight[6]![20]);
  });

  it('extralight (the muzzle flash) brightens the band, clamped to 0..15', () => {
    const vs = new VisSprites();
    addSprites(vs, { ...ctx, extralight: 2 }, sector(100), [thing(128, 0)]);
    addSprites(vs, { ...ctx, extralight: 9 }, sector(200), [thing(128, 0)]);
    expect(vs.list.map((v) => v.colormap)).toEqual([lights.scalelight[8]![20], lights.scalelight[15]![20]]);
  });

  it('a sector split into several subsectors adds its things only once', () => {
    const vs = new VisSprites();
    const room = sector(160);
    addSprites(vs, ctx, room, [thing(128, 0)]);
    addSprites(vs, ctx, room, [thing(128, 0)]);
    expect(vs.list).toHaveLength(1);
    vs.clear(); // a new frame: R_ClearSprites
    addSprites(vs, ctx, room, [thing(128, 0)]);
    expect(vs.list).toHaveLength(1);
  });

  it(`VANILLA QUIRK: past MAXVISSPRITES (${128}) the rest are dropped, without a word`, () => {
    expect(MAXVISSPRITES).toBe(128);
    const vs = new VisSprites();
    addSprites(vs, ctx, sector(160), Array.from({ length: 130 }, (_, i) => thing(100 + i, 0)));
    expect(vs.list).toHaveLength(128);
    expect(vs.list.at(-1)!.scale).toBe(project(thing(227, 0))!.scale); // the 128th; the last 2 never made it
  });
});

describe('sortVisSprites: far to near (R_SortVisSprites)', () => {
  it('smallest scale (farthest) first, so nearer sprites are painted over farther ones', () => {
    const vs = new VisSprites();
    addSprites(vs, { tables, view: east, sprites, lights: initLightTables(), extralight: 0 }, { lightlevel: 160 }, [
      thing(128, 0),
      thing(512, 0),
      thing(64, 0),
      thing(256, 0),
    ]);
    expect(sortVisSprites(vs.list).map((v) => v.scale)).toEqual([20480, 40960, 81921, 163842]);
  });

  it('equal scales keep the order they were added in (a stable sort, like vanilla\'s selection sort)', () => {
    // Two things at the same spot, told apart by their pictures.
    const a = project(thing(128, 0))!;
    const b = project(thing(128, 0, { sprite: 1 }))!;
    const c = project(thing(64, 0))!;
    expect(a.scale).toBe(b.scale);
    expect(a.patch).not.toBe(b.patch);
    expect(sortVisSprites([c, a, b])).toEqual([a, b, c]);
    expect(sortVisSprites([c, b, a])).toEqual([b, a, c]);
  });
});

describe('drawVisSprite: masked columns over what is already drawn (R_DrawVisSprite, R_DrawMaskedColumn)', () => {
  /**
   * 'MASK': 2 columns. Column 0: rows 0–1 then a gap, then row 4. Column 1:
   * one pixel at row 1. Its hot spot is its top-left corner.
   */
  const masked = initSprites(
    Wad.fromBuffer(
      buildWad([
        { name: 'S_START' },
        {
          name: 'MASKA0',
          data: patchLump({
            width: 2,
            height: 5,
            columns: [
              [
                { topdelta: 0, pixels: [10, 11] },
                { topdelta: 4, pixels: [12] },
              ],
              [{ topdelta: 1, pixels: [13] }],
            ],
          }),
        },
        { name: 'S_END' },
      ]),
    ),
    ['MASK'],
  );
  const BG = 1;
  /** A vissprite of MASK with its top at screen row `top`, at whole-number `scale`, from column x1. */
  const visAt = (x1: number, top: number, scale: number, flip = false): VisSprite => ({
    x1,
    x2: x1 + 2 * scale - 1,
    gx: 0,
    gy: 0,
    gz: 0,
    gzt: 0,
    startfrac: flip ? 2 * F - 1 : 0,
    scale: scale * F,
    xiscale: ((flip ? -F : F) / scale) | 0,
    // sprtopscreen = centery − texturemid × scale: the picture's top at row `top`.
    texturemid: ((tables.centery - top) * F) / scale,
    patch: 0,
    colormap: 0,
  });
  const draw = (vis: VisSprite, colormap = IDENTITY_COLORMAP) => {
    const fb = new Framebuffer();
    fb.clear(BG);
    drawVisSprite(fb, tables, masked, vis, colormap);
    return fb;
  };
  const column = (fb: Framebuffer, x: number, y0: number, y1: number) =>
    Array.from({ length: y1 - y0 + 1 }, (_, i) => fb.getPixel(x, y0 + i));

  it('draws the posts and leaves the gaps showing the background', () => {
    const fb = draw(visAt(10, 20, 1));
    expect(column(fb, 10, 19, 25)).toEqual([BG, 10, 11, BG, BG, 12, BG]);
    expect(column(fb, 11, 19, 25)).toEqual([BG, BG, 13, BG, BG, BG, BG]);
    expect(fb.getPixel(9, 20)).toBe(BG);
    expect(fb.getPixel(12, 20)).toBe(BG);
  });

  it('scale 2: every picture pixel becomes 2 × 2 screen pixels', () => {
    const fb = draw(visAt(10, 20, 2));
    expect(column(fb, 10, 20, 30)).toEqual([10, 10, 11, 11, BG, BG, BG, BG, 12, 12, BG]);
    expect(column(fb, 11, 20, 30)).toEqual(column(fb, 10, 20, 30));
    expect(column(fb, 12, 20, 24)).toEqual([BG, BG, 13, 13, BG]);
  });

  it('a flipped vissprite reads the picture right to left', () => {
    const fb = draw(visAt(10, 20, 1, true));
    expect(column(fb, 10, 20, 24)).toEqual([BG, 13, BG, BG, BG]);
    expect(column(fb, 11, 20, 24)).toEqual([10, 11, BG, BG, 12]);
  });

  it('every pixel goes through the colormap', () => {
    const dark = Uint8Array.from({ length: 256 }, (_, i) => (i + 100) & 255);
    expect(column(draw(visAt(10, 20, 1), dark), 10, 20, 21)).toEqual([110, 111]);
  });

  it('stays inside the view: nothing above row 0 or in the status bar below it', () => {
    const fb = draw(visAt(10, -2, 1)); // rows −2..2: the first post is cut off at the top
    expect(column(fb, 10, 0, 2)).toEqual([BG, BG, 12]);
    const low = draw(visAt(10, tables.viewheight - 4, 2)); // rows 164..173
    expect(column(low, 10, 164, 167)).toEqual([10, 10, 11, 11]);
    expect(column(low, 10, tables.viewheight, 199).every((p) => p === BG)).toBe(true);
  });
});
