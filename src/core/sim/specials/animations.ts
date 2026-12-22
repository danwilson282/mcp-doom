// Animated walls and floors: water, slime, lava, waterfalls. A run of
// pictures that sit next to each other in the WAD, shown one after another,
// a new one every few tics. Our p_spec.c animdefs, P_InitPicAnims and the
// "animate flats and textures globally" part of P_UpdateSpecials.
//
// ANIMDEFS is animdefs from linuxdoom-1.10 p_spec.c,
// Copyright (C) 1993-1996 id Software, Inc., GPL-2.0 (see LICENSE).
//
// Nothing on the map changes: sides and sectors keep their picture, and
// each tic rewrites the renderer's translation tables (render/translation.ts)
// so that every picture of a run draws as the run's current frame.
import type { Flats } from '../../render/flats';
import type { Textures } from '../../render/textures';
import { newPicTranslation, type PicTranslation } from '../../render/translation';

/** One run of animated pictures (`animdef_t`). */
export interface AnimDef {
  /** A wall texture run, or (false) a flat run. */
  istexture: boolean;
  /** The run's last picture. */
  endname: string;
  /** The run's first picture. Every picture between the two in WAD order is in the run. */
  startname: string;
  /** Tics each frame shows for. */
  speed: number;
}

/**
 * Every animated run, flats first (`animdefs`, p_spec.c), in its order: the
 * order `initPicAnims` keeps them in. Vanilla ends the table with an
 * `istexture` of −1; ours ends with the array.
 */
export const ANIMDEFS: readonly AnimDef[] = [
  { istexture: false, endname: 'NUKAGE3', startname: 'NUKAGE1', speed: 8 },
  { istexture: false, endname: 'FWATER4', startname: 'FWATER1', speed: 8 },
  { istexture: false, endname: 'SWATER4', startname: 'SWATER1', speed: 8 },
  { istexture: false, endname: 'LAVA4', startname: 'LAVA1', speed: 8 },
  { istexture: false, endname: 'BLOOD3', startname: 'BLOOD1', speed: 8 },

  // DOOM II flat animations.
  { istexture: false, endname: 'RROCK08', startname: 'RROCK05', speed: 8 },
  { istexture: false, endname: 'SLIME04', startname: 'SLIME01', speed: 8 },
  { istexture: false, endname: 'SLIME08', startname: 'SLIME05', speed: 8 },
  { istexture: false, endname: 'SLIME12', startname: 'SLIME09', speed: 8 },

  { istexture: true, endname: 'BLODGR4', startname: 'BLODGR1', speed: 8 },
  { istexture: true, endname: 'SLADRIP3', startname: 'SLADRIP1', speed: 8 },

  { istexture: true, endname: 'BLODRIP4', startname: 'BLODRIP1', speed: 8 },
  { istexture: true, endname: 'FIREWALL', startname: 'FIREWALA', speed: 8 },
  { istexture: true, endname: 'GSTFONT3', startname: 'GSTFONT1', speed: 8 },
  { istexture: true, endname: 'FIRELAVA', startname: 'FIRELAV3', speed: 8 },
  { istexture: true, endname: 'FIREMAG3', startname: 'FIREMAG1', speed: 8 },
  { istexture: true, endname: 'FIREBLU2', startname: 'FIREBLU1', speed: 8 },
  { istexture: true, endname: 'ROCKRED3', startname: 'ROCKRED1', speed: 8 },

  { istexture: true, endname: 'BFALL4', startname: 'BFALL1', speed: 8 },
  { istexture: true, endname: 'SFALL4', startname: 'SFALL1', speed: 8 },
  { istexture: true, endname: 'WFALL4', startname: 'WFALL1', speed: 8 },
  { istexture: true, endname: 'DBRAIN4', startname: 'DBRAIN1', speed: 8 },
];

/** A run, as numbers in this WAD (`anim_t`). */
export interface Anim {
  istexture: boolean;
  /** The last picture's number. */
  picnum: number;
  /** The first picture's number. */
  basepic: number;
  /** How many pictures the run has: `picnum − basepic + 1`, at least 2. */
  numpics: number;
  /** Tics each frame shows for. */
  speed: number;
}

/**
 * Looks pictures up by name: what `Textures` and `Flats` offer. `check…`
 * answers −1 for a missing one; `numForName` quits (throws).
 */
export interface PicNames {
  checkNumForName(name: string): number;
  numForName(name: string): number;
}

/**
 * The runs this WAD has, as number ranges. Our `P_InitPicAnims` (p_spec.c),
 * run once per WAD. A run whose first picture is missing is another game's
 * (Doom II's slime in a Doom 1 WAD) and is skipped; one whose first picture
 * is there but whose last isn't, or whose last comes before its first,
 * quits, as vanilla does.
 *
 * Vanilla checks a flat run's first picture with `W_CheckNumForName` (any
 * lump of that name, not just a flat); we look in the flats. The two differ
 * only for a WAD with, say, a sound called NUKAGE1, which vanilla would
 * then quit on.
 */
export function initPicAnims(textures: PicNames, flats: PicNames): Anim[] {
  const anims: Anim[] = [];
  for (const def of ANIMDEFS) {
    const pics = def.istexture ? textures : flats;
    if (pics.checkNumForName(def.startname) === -1) continue;
    const picnum = pics.numForName(def.endname);
    const basepic = pics.numForName(def.startname);
    const numpics = picnum - basepic + 1;
    if (numpics < 2) throw new Error(`P_InitPicAnims: bad cycle from ${def.startname} to ${def.endname}`);
    anims.push({ istexture: def.istexture, picnum, basepic, numpics, speed: def.speed });
  }
  return anims;
}

/**
 * Points every picture of every run at the run's frame for `leveltime`.
 * The "animate flats and textures globally" loop of `P_UpdateSpecials`
 * (p_spec.c), run once per tic after the thinkers.
 *
 * Each picture `i` of a run draws as `basepic + (leveltime / speed + i) %
 * numpics`, so the pictures of a run stay one frame apart, all moving
 * together. VANILLA QUIRK: `i` is the picture's own number, not its place
 * in the run, so a run starts on frame `basepic % numpics`: where the run
 * sits in the WAD decides which frame shows first.
 */
export function animatePics(anims: readonly Anim[], translation: PicTranslation, leveltime: number): void {
  for (const anim of anims) {
    const table = anim.istexture ? translation.texturetranslation : translation.flattranslation;
    const step = (leveltime / anim.speed) | 0;
    for (let i = anim.basepic; i < anim.basepic + anim.numpics; i++) {
      table[i] = anim.basepic + ((step + i) % anim.numpics);
    }
  }
}

/**
 * A WAD's runs and the tables they animate: what `updateSpecials` needs to
 * move the pictures. Vanilla keeps both in globals that last the whole
 * game (`anims[]`, set up by P_Init; the translation tables, by R_Init).
 */
export interface PicAnimation {
  anims: readonly Anim[];
  translation: PicTranslation;
}

/** No pictures at all: every lookup misses. */
const NO_PICS: PicNames = {
  checkNumForName: () => -1,
  numForName: (name) => {
    throw new Error(`${name} not found`);
  },
};

/**
 * A WAD's animated pictures, ready to share between the game (`Game#pics`)
 * and the renderer (`Renderer#translation`): its runs, and translation
 * tables sized for its textures and flats, each drawn as itself until the
 * first tic. Null textures or flats (a PWAD without them) have no runs.
 * Vanilla's R_InitTextures/R_InitFlats tables plus P_InitPicAnims.
 */
export function initPicAnimation(textures: Textures | null, flats: Flats | null): PicAnimation {
  return {
    anims: initPicAnims(textures ?? NO_PICS, flats ?? NO_PICS),
    translation: newPicTranslation(textures?.textures.length ?? 0, flats?.numflats ?? 0),
  };
}
