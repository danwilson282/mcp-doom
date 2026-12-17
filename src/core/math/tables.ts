/**
 * Trig lookup tables. Our tables.c / tables.h.
 *
 * The engine never calls Math.sin at runtime: it reads these tables, indexed
 * by a fine angle (`toFineIndex(angle)`). Every machine gets the same bits.
 * The data is id's, ported verbatim into tables.data.ts.
 */
import { FINEANGLES } from './angle';
import { FINESINE_DATA, FINETANGENT_DATA, TANTOANGLE_DATA } from './tables.data';

/**
 * sin as fixed 16.16, one entry per fine angle, for a circle and a quarter
 * (10240 entries). Entry i is sin((i + 0.5) · 2π / 8192), the middle of its
 * step, so it never reaches exactly ±FRACUNIT.
 */
export const finesine: Int32Array = Int32Array.from(FINESINE_DATA);

/**
 * cos as fixed 16.16, 8192 entries. Not a table of its own: cos θ = sin(θ + 90°),
 * so it's a view into finesine that starts a quarter turn (2048 entries) in.
 * The extra quarter at the end of finesine is what keeps the last 2048
 * cosines in bounds. Like `&finesine[FINEANGLES/4]` in C, it shares memory.
 */
export const finecosine: Int32Array = finesine.subarray(FINEANGLES / 4, FINEANGLES / 4 + FINEANGLES);

/**
 * tan as fixed 16.16 for -90°..+90°, 4096 entries. Entry i is the angle
 * (i - 2048 + 0.5) fine steps. Index it with `(angle + ANG90) >>> ANGLETOFINESHIFT`.
 */
export const finetangent: Int32Array = Int32Array.from(FINETANGENT_DATA);

/** Slopes 0..1 are scaled to 0..SLOPERANGE to index tantoangle. */
export const SLOPERANGE = 2048;

/**
 * atan as a BAM angle: entry i is the angle whose tangent is i / SLOPERANGE,
 * so it runs from 0 to ANG45. 2049 entries: the extra one handles x == y
 * (a slope of exactly 1) without a bounds check.
 */
export const tantoangle: Uint32Array = Uint32Array.from(TANTOANGLE_DATA);
