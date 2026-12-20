import { describe, expect, it } from '@jest/globals';
import { patchLump, solidPatchLump } from '../../../test/helpers/patchBuilder';
import { buildWad, type LumpSpec } from '../../../test/helpers/wadBuilder';
import { ANG45, ANG90, ANG180 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { FF_FRAMEMASK, getSpriteFrame, initSprites, parseSpriteLumpName, pickRotation } from './sprites';

const wadOf = (lumps: LumpSpec[]) => Wad.fromBuffer(buildWad(lumps));

/** A sprite lump: a 1×1 patch, since these tests only look at the names. */
const lump = (name: string): LumpSpec => ({ name, data: solidPatchLump(1, 1, 0) });

/** The five lumps id used for a monster frame: 1 and 5 alone, 2–4 mirrored as 8–6. */
const mirroredFrame = (sprite: string, f: string): LumpSpec[] =>
  [`${f}1`, `${f}2${f}8`, `${f}3${f}7`, `${f}4${f}6`, `${f}5`].map((fr) => lump(sprite + fr));

/** A sprite WAD: S_START, the lumps, S_END. */
const spriteWad = (lumps: LumpSpec[]) => wadOf([{ name: 'S_START' }, ...lumps, { name: 'S_END' }]);

describe('parseSpriteLumpName: NNNNFR, optionally followed by a mirrored FR', () => {
  it('reads the sprite, the frame letter (A = 0) and the rotation digit', () => {
    expect(parseSpriteLumpName('TROOA1')).toEqual({
      sprite: 'TROO',
      installs: [{ frame: 0, rotation: 1, flipped: false }],
    });
    expect(parseSpriteLumpName('TROOC5')).toEqual({
      sprite: 'TROO',
      installs: [{ frame: 2, rotation: 5, flipped: false }],
    });
  });

  it('rotation 0 means "the same from every side"', () => {
    expect(parseSpriteLumpName('BAR1B0').installs).toEqual([{ frame: 1, rotation: 0, flipped: false }]);
  });

  it('a mirrored pair installs the same lump twice: as is, and flipped', () => {
    expect(parseSpriteLumpName('TROOA2A8').installs).toEqual([
      { frame: 0, rotation: 2, flipped: false },
      { frame: 0, rotation: 8, flipped: true },
    ]);
    // The pair may even name a different frame (vanilla allows it; nobody uses it).
    expect(parseSpriteLumpName('SARGB3C7').installs[1]).toEqual({ frame: 2, rotation: 7, flipped: true });
  });

  it('frames run A to Z then [ \\ ] (29 of them); rotations 0 to 8; anything else is an error', () => {
    expect(parseSpriteLumpName('PLAY]0').installs[0]!.frame).toBe(28);
    expect(() => parseSpriteLumpName('PLAY^0')).toThrow('bad frame characters in sprite lump "PLAY^0"');
    expect(() => parseSpriteLumpName('PLAYA9')).toThrow('bad frame characters');
    expect(() => parseSpriteLumpName('PLAYaX')).toThrow('bad frame characters');
    expect(() => parseSpriteLumpName('PLAYA')).toThrow('bad frame characters'); // too short
    expect(() => parseSpriteLumpName('PLAYA1B')).toThrow('bad frame characters'); // half a pair
  });
});

describe('initSprites: every sprite lump installed into its frames (R_InitSpriteDefs)', () => {
  const wad = wadOf([
    lump('TROOZ0'), // before S_START: not a sprite lump, ignored
    { name: 'S_START' },
    ...mirroredFrame('TROO', 'A'), // sprite lumps 0–4
    lump('BAR1A0'), // 5
    lump('TROOB0'), // 6: frame B, every direction
    lump('BAR1B0'), // 7
    lump('PISTA0'), // 8: a name not in the list, ignored
    { name: 'S_END' },
  ]);
  const sprites = initSprites(wad, ['TROO', 'BAR1', 'NONE']);

  it('knows where the sprite lumps are: numbers are counted from the lump after S_START', () => {
    expect(sprites.firstspritelump).toBe(2);
    expect(sprites.numspritelumps).toBe(9);
    expect(sprites.lumpName(5)).toBe('BAR1A0');
  });

  it('a rotating frame has 8 directions, the mirrored halves flipped', () => {
    const a = sprites.defs[0]!.frames[0]!;
    expect(a.rotate).toBe(true);
    // index r = rotation r + 1: A1, A2, A3, A4, A5, A4 flipped, A3 flipped, A2 flipped
    expect(a.lump).toEqual([0, 1, 2, 3, 4, 3, 2, 1]);
    expect(a.flip).toEqual([false, false, false, false, false, true, true, true]);
  });

  it('a rotation-0 frame uses one picture for all 8 directions, unflipped', () => {
    const b = sprites.defs[0]!.frames[1]!;
    expect(b).toEqual({ rotate: false, lump: Array(8).fill(6), flip: Array(8).fill(false) });
    expect(sprites.defs[1]!.frames.map((f) => f.lump[0])).toEqual([5, 7]);
  });

  it("decodes a sprite lump's picture on first use, offsets and all", () => {
    const wad = spriteWad([
      { name: 'BAR1A0', data: patchLump({ width: 2, height: 3, leftoffset: 1, topoffset: 3, columns: [[], [{ topdelta: 1, pixels: [7, 8] }]] }) },
    ]);
    const patch = initSprites(wad, ['BAR1']).patch(0);
    expect(patch).toMatchObject({ width: 2, height: 3, leftoffset: 1, topoffset: 3 });
    expect(patch.columns[1]![0]!.pixels).toEqual(Uint8Array.from([7, 8]));
  });

  it("knows every sprite lump's width and offsets up front, in fixed point (R_InitSpriteLumps)", () => {
    const wad = spriteWad([
      { name: 'BAR1A0', data: patchLump({ width: 23, height: 32, leftoffset: 11, topoffset: 30, columns: [] }) },
      { name: 'BAR1B0', data: patchLump({ width: 4, height: 5, leftoffset: -2, topoffset: 7, columns: [] }) },
    ]);
    const s = initSprites(wad, ['BAR1']);
    expect([...s.spritewidth]).toEqual([23 * FRACUNIT, 4 * FRACUNIT]);
    expect([...s.spriteoffset]).toEqual([11 * FRACUNIT, -2 * FRACUNIT]);
    expect([...s.spritetopoffset]).toEqual([30 * FRACUNIT, 7 * FRACUNIT]);
  });

  it('a sprite with no lumps has no frames (a Doom 1 IWAD lacks the Doom 2 monsters)', () => {
    expect(sprites.defs.map((d) => [d.name, d.frames.length])).toEqual([
      ['TROO', 2],
      ['BAR1', 2],
      ['NONE', 0],
    ]);
  });
});

describe("initSprites: vanilla's I_Errors for broken sets", () => {
  const init = (lumps: LumpSpec[]) => () => initSprites(spriteWad(lumps), ['TROO']);

  it('a frame between A and the last one found must exist', () => {
    expect(init([lump('TROOA0'), lump('TROOC0')])).toThrow('R_InitSprites: no patches found for TROO frame B');
  });

  it('a rotating frame needs all 8 directions', () => {
    expect(init(mirroredFrame('TROO', 'A').slice(0, 4))).toThrow('R_InitSprites: sprite TROO frame A is missing rotations');
  });

  it('a frame is either rotation 0 or rotations 1–8, never both', () => {
    expect(init([lump('TROOA0'), lump('TROOA1')])).toThrow('sprite TROO frame A has rotations and a rot=0 lump');
    expect(init([lump('TROOA1'), lump('TROOA0')])).toThrow('sprite TROO frame A has rotations and a rot=0 lump');
    expect(init([lump('TROOA0'), lump('TROOA0')])).toThrow('sprite TROO frame A has multiple rot=0 lumps');
  });

  it('each direction is filled once', () => {
    expect(init([...mirroredFrame('TROO', 'A'), lump('TROOA8')])).toThrow(
      'sprite TROO frame A rotation 8 has two lumps mapped to it',
    );
  });

  it('a bad name among a listed sprite\'s lumps is an error too', () => {
    expect(init([lump('TROOA9')])).toThrow('bad frame characters in sprite lump "TROOA9"');
  });
});

describe('getSpriteFrame: a thing\'s sprite and frame numbers to a frame', () => {
  const sprites = initSprites(spriteWad([...mirroredFrame('TROO', 'A'), lump('TROOB0')]), ['TROO', 'NONE']);

  it('looks up sprites[sprite].frames[frame]', () => {
    expect(getSpriteFrame(sprites, 0, 1).lump[0]).toBe(5);
  });

  it("ignores the full-bright bit (0x8000) in a state's frame number", () => {
    expect(FF_FRAMEMASK).toBe(0x7fff);
    expect(getSpriteFrame(sprites, 0, 0x8001)).toBe(getSpriteFrame(sprites, 0, 1));
  });

  it("an out-of-range sprite or frame is an error (vanilla's RANGECHECK)", () => {
    expect(() => getSpriteFrame(sprites, 2, 0)).toThrow('R_ProjectSprite: invalid sprite number 2');
    expect(() => getSpriteFrame(sprites, 0, 2)).toThrow('R_ProjectSprite: invalid sprite frame 0 : 2');
    expect(() => getSpriteFrame(sprites, 1, 0)).toThrow('invalid sprite frame 1 : 0'); // no frames at all
  });
});

describe('pickRotation: which of the 8 pictures the viewer sees', () => {
  /** The view-to-thing angle when the viewer stands in direction `d` (BAM) from the thing. */
  const from = (d: number): number => (d + ANG180) >>> 0;

  it('a thing facing the viewer shows its front (index 0 = rotation 1)', () => {
    // thing faces east (0); viewer stands east of it, looking west at it
    expect(pickRotation(from(0), 0)).toBe(0);
  });

  it('walking round the thing anticlockwise steps through rotations 1, 2, ... 8', () => {
    // viewer at 0°, 45°, 90° ... around a thing that faces east
    const seen = Array.from({ length: 8 }, (_, k) => pickRotation(from(k * ANG45), 0));
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('only the difference matters: turn the thing and the viewer together and nothing changes', () => {
    for (let k = 0; k < 8; k++) {
      expect(pickRotation(from((k * ANG45 + ANG90) >>> 0), ANG90)).toBe(k);
    }
  });

  it('each picture covers 45°, centred on its direction: the boundaries are at ±22.5°', () => {
    const half = ANG45 / 2;
    expect(pickRotation(from(half - 1), 0)).toBe(0); // just short of 22.5°: still the front
    expect(pickRotation(from(half), 0)).toBe(1); // 22.5° on: rotation 2
    expect(pickRotation(from((-half) >>> 0), 0)).toBe(0); // 22.5° the other way: still the front
    expect(pickRotation(from((-half - 1) >>> 0), 0)).toBe(7); // and one more: rotation 8
  });
});
