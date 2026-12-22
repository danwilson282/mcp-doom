import { describe, expect, it } from '@jest/globals';
import { newPicTranslation } from '../../render/translation';
import { type Anim, ANIMDEFS, animatePics, initPicAnimation, initPicAnims, type PicNames } from './animations';

/** Pictures numbered in this order, looked up by name as Textures and Flats do. */
function names(list: readonly string[]): PicNames {
  return {
    checkNumForName: (name) => list.indexOf(name.toUpperCase()),
    numForName: (name) => {
      const num = list.indexOf(name.toUpperCase());
      if (num < 0) throw new Error(`${name} not found`);
      return num;
    },
  };
}

const NONE = names([]);

describe('ANIMDEFS', () => {
  it('is vanilla animdefs: 9 flat runs then 13 texture runs, every one 8 tics a frame', () => {
    expect(ANIMDEFS.filter((d) => !d.istexture)).toHaveLength(9);
    expect(ANIMDEFS.filter((d) => d.istexture)).toHaveLength(13);
    expect(ANIMDEFS.every((d) => d.speed === 8)).toBe(true);
    expect(ANIMDEFS[1]).toEqual({ istexture: false, endname: 'FWATER4', startname: 'FWATER1', speed: 8 });
    expect(ANIMDEFS.at(-2)).toEqual({ istexture: true, endname: 'WFALL4', startname: 'WFALL1', speed: 8 });
  });
});

describe('initPicAnims', () => {
  it('turns each run the WAD has into a number range, in ANIMDEFS order', () => {
    const flats = names(['FLOOR0_1', 'FWATER1', 'FWATER2', 'FWATER3', 'FWATER4', 'NUKAGE1', 'NUKAGE2', 'NUKAGE3']);
    const textures = names(['-', 'WFALL1', 'WFALL2', 'WFALL3', 'WFALL4']);
    expect(initPicAnims(textures, flats)).toEqual([
      { istexture: false, picnum: 7, basepic: 5, numpics: 3, speed: 8 }, // NUKAGE1..3
      { istexture: false, picnum: 4, basepic: 1, numpics: 4, speed: 8 }, // FWATER1..4
      { istexture: true, picnum: 4, basepic: 1, numpics: 4, speed: 8 }, // WFALL1..4
    ]);
  });

  it('counts every picture between the first and last in WAD order, whatever its name', () => {
    const flats = names(['FWATER1', 'MYFLAT', 'FWATER4']);
    expect(initPicAnims(NONE, flats)).toEqual([{ istexture: false, picnum: 2, basepic: 0, numpics: 3, speed: 8 }]);
  });

  it('skips a run whose first picture the WAD lacks (another game, another episode)', () => {
    expect(initPicAnims(NONE, NONE)).toEqual([]);
    expect(initPicAnims(NONE, names(['FWATER4']))).toEqual([]);
  });

  it('quits if the first picture is there but the last is not', () => {
    expect(() => initPicAnims(NONE, names(['FWATER1']))).toThrow('FWATER4 not found');
  });

  it('quits on a run of fewer than two pictures: the last before the first', () => {
    expect(() => initPicAnims(NONE, names(['FWATER4', 'FWATER1']))).toThrow(
      'P_InitPicAnims: bad cycle from FWATER1 to FWATER4',
    );
  });
});

describe('animatePics', () => {
  // FWATER1..4 as flats 4..7, WFALL1..4 as textures 1..4.
  const water: Anim = { istexture: false, picnum: 7, basepic: 4, numpics: 4, speed: 8 };
  const fall: Anim = { istexture: true, picnum: 4, basepic: 1, numpics: 4, speed: 8 };

  it('points every picture of a run at its frame for this tic, 8 tics a frame', () => {
    const tr = newPicTranslation(6, 9);
    const rows = [0, 7, 8, 15, 16, 24, 32].map((leveltime) => {
      animatePics([water, fall], tr, leveltime);
      return {
        leveltime,
        flats: [...tr.flattranslation].join(' '),
        textures: [...tr.texturetranslation].join(' '),
      };
    });
    console.log(`animatePics: FWATER as flats 4–7, WFALL as textures 1–4\n${rows.map((r) => `tic ${String(r.leveltime).padStart(2)}  flats [${r.flats}]  textures [${r.textures}]`).join('\n')}`);
    expect(rows.map((r) => r.flats)).toEqual([
      '0 1 2 3 4 5 6 7 8', // in step: flat 4 is 4 % 4 = frame 0
      '0 1 2 3 4 5 6 7 8',
      '0 1 2 3 5 6 7 4 8',
      '0 1 2 3 5 6 7 4 8',
      '0 1 2 3 6 7 4 5 8',
      '0 1 2 3 7 4 5 6 8',
      '0 1 2 3 4 5 6 7 8', // round again after 4 × 8 tics
    ]);
    // VANILLA QUIRK: the frame counts from the picture's own number, not its
    // place in the run, so WFALL1 (texture 1) starts on WFALL2.
    expect(rows[0]!.textures).toBe('0 2 3 4 1 5');
    expect(rows[2]!.textures).toBe('0 3 4 1 2 5');
  });

  it('leaves pictures outside every run alone', () => {
    const tr = newPicTranslation(6, 9);
    animatePics([water], tr, 8);
    expect([...tr.texturetranslation]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(tr.flattranslation[8]).toBe(8);
  });
});

describe('initPicAnimation', () => {
  it('with no textures or flats (a PWAD without them) animates nothing', () => {
    const pics = initPicAnimation(null, null);
    expect(pics.anims).toEqual([]);
    expect(pics.translation.texturetranslation).toHaveLength(0);
    expect(pics.translation.flattranslation).toHaveLength(0);
  });
});
