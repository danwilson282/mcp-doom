// Which picture to draw for a texture or flat number: vanilla's
// `texturetranslation[]` and `flattranslation[]` (r_data.c), set to "itself"
// by R_InitTextures and R_InitFlats.
//
// Sides and sectors keep the picture the map gave them. The renderer looks
// each number up here first, so animated walls and floors (p_spec.c's
// P_UpdateSpecials, our `animatePics`) change by rewriting a few entries
// per tic, not by touching the map.

/** One entry per wall texture and per flat: the number to draw instead. */
export interface PicTranslation {
  /** Texture number → the texture drawn for it. */
  readonly texturetranslation: Int32Array;
  /** Flat number → the flat drawn for it. */
  readonly flattranslation: Int32Array;
}

/** Tables for `numtextures` textures and `numflats` flats, each drawn as itself. */
export function newPicTranslation(numtextures: number, numflats: number): PicTranslation {
  return {
    texturetranslation: Int32Array.from({ length: numtextures }, (_, i) => i),
    flattranslation: Int32Array.from({ length: numflats }, (_, i) => i),
  };
}

/** The texture to draw for texture `tex`: itself with no table (or one too short). */
export function translateTexture(tr: PicTranslation | null, tex: number): number {
  return tr?.texturetranslation[tex] ?? tex;
}

/** The flat to draw for flat `flat`: itself with no table (or one too short). */
export function translateFlat(tr: PicTranslation | null, flat: number): number {
  return tr?.flattranslation[flat] ?? flat;
}
