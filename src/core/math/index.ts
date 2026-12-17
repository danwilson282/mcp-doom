/**
 * core/math: the engine's number system. Our `M_` maths modules
 * (m_fixed.c, tables.c, m_random.c, m_bbox.c).
 *
 * Will own: 16.16 fixed point (`FixedMul`, `FixedDiv`), binary angles (BAM)
 * and the `finesine`/`finetangent`/`tantoangle` tables, the 256-entry RNG
 * table (`P_Random`, `M_Random`), and bounding boxes. Everything here is
 * integer-only, so every other module can stay deterministic.
 *
 * Built in: Lessons 05–07.
 */

export { FixedDiv, FixedMul, FRACBITS, FRACUNIT, fixedToString, fromFixed, MAXINT, MININT, toFixed } from './fixed';
